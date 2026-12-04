import { createPublicClient, createWalletClient, ENTITY_EVENTS_ABI, ExpirationTime, MAX_LIFETIME, NoEntityFoundError } from "@arkiv-network/sdk";
import { rabdi } from "@arkiv-network/sdk/chains";
import { asc, eq } from "@arkiv-network/sdk/query";
import { addr, defineSchema, i32, str, u64 } from "@arkiv-network/sdk/schema";
import {
  createPublicClient as createEvmClient, custom, http, keccak256, parseEventLogs, TransactionReceiptNotFoundError,
  type Address, type Hex,
} from "viem";
import type { WalletBank } from "./banks";
import { isBloodGroup, isComponent, unixSeconds, type Slot, type StockItem } from "./inventory";

export const StockSchema = defineSchema("bloodboard.stock", {
  bankEns: str().indexed(),
  bloodGroup: str().indexed(),
  component: str().indexed(),
  area: str().indexed(),
  units: i32().indexed(),
  collectedAt: u64().indexed(),
  expiresAt: u64().indexed(),
  confirmedAt: u64().optional(),
  operationId: str().optional(),
});

function getChain() {
  const accessKey = process.env.ARKIV_ACCESS_KEY;
  if (!accessKey) throw new Error("ARKIV_ACCESS_KEY is required");
  return rabdi({ accessKey });
}

function getTransport() {
  return http(process.env.BLOODBOARD_ARKIV_RPC_URL || undefined, { timeout: 8_000, retryCount: 0 });
}

export function getArkivPublicClient() {
  return createPublicClient({ chain: getChain(), transport: getTransport() });
}

export function getArkivEvmClient() {
  return createEvmClient({ chain: getChain(), transport: getTransport() });
}

export type StockMutation = Slot & {
  expectedKey: string | null;
  operationId: string;
} & ({ action: "publish"; units: number; collectedAt: number; expiresAt: number } | { action: "withdraw" });

export class StockConflict extends Error {}

type ChainStock = StockItem & { key: Hex; createdAtBlock: bigint; operationId?: string };

function latestBySlot(items: ChainStock[]) {
  const slots = new Map<string, ChainStock>();
  for (const item of items) {
    const slot = item.bloodGroup + ":" + item.component;
    if (!slots.has(slot)) slots.set(slot, item);
  }
  return [...slots.values()];
}

async function readBankStock(bank: WalletBank, filter?: Partial<Slot>, minimumBlock?: bigint): Promise<ChainStock[]> {
  const client = getArkivPublicClient();
  const query = client.select({
    $key: true, $owner: true, $createdAt: true, bloodGroup: true, component: true, units: true,
    collectedAt: true, confirmedAt: true, expiresAt: true, operationId: true,
  }).from(StockSchema).where(
    eq("bankEns", bank.inventoryName),
    eq("$owner", addr(bank.writer)),
    ...(filter?.bloodGroup ? [eq("bloodGroup", filter.bloodGroup)] as const : [] as const),
    ...(filter?.component ? [eq("component", filter.component)] as const : [] as const),
  ).orderBy(asc("$key")).limit(100);

  const items: ChainStock[] = [];
  for (let offset = 0; ; offset += 100) {
    const { entities, blockNumber } = await query.offset(offset).fetch();
    if (minimumBlock !== undefined && blockNumber < minimumBlock) {
      throw new StockConflict("The inventory index is catching up. Refresh and try again.");
    }
    for (const row of entities) {
      const group = row.bloodGroup.value;
      const component = row.component.value;
      if (!row.$key || row.$createdAt === undefined || row.$owner?.toLowerCase() !== bank.writer.toLowerCase() ||
          !isBloodGroup(group) || !isComponent(component)) continue;
      items.push({
        key: row.$key,
        createdAtBlock: row.$createdAt,
        bloodGroup: group,
        component,
        units: row.units.value,
        collectedAt: Number(row.collectedAt.value),
        confirmedAt: Number((row.confirmedAt ?? row.collectedAt).value),
        expiresAt: Number(row.expiresAt.value),
        operationId: row.operationId?.value,
      });
    }
    if (entities.length < 100) break;
  }
  return items.sort((a, b) => {
    if (a.createdAtBlock === b.createdAtBlock) return b.confirmedAt - a.confirmedAt;
    return a.createdAtBlock > b.createdAtBlock ? -1 : 1;
  });
}

export async function listStock(bank: WalletBank, filter?: Partial<Slot>): Promise<StockItem[]> {
  const head = await getArkivPublicClient().getBlockNumber({ cacheTime: 0 });
  return latestBySlot(await readBankStock(bank, filter, head)).map((item) => ({
    key: item.key,
    bloodGroup: item.bloodGroup,
    component: item.component,
    units: item.units,
    collectedAt: item.collectedAt,
    confirmedAt: item.confirmedAt,
    expiresAt: item.expiresAt,
  }));
}

export async function getLiveStockRecord(key: Hex) {
  const client = getArkivPublicClient();
  const row = await client.getEntity(key, StockSchema).catch((error: unknown) => {
    if (error instanceof NoEntityFoundError) return null;
    throw error;
  });
  if (!row || !row.$owner || !isBloodGroup(row.bloodGroup.value) || !isComponent(row.component.value)) return null;
  return {
    key, owner: row.$owner, bankEns: row.bankEns.value,
    bloodGroup: row.bloodGroup.value, component: row.component.value,
    units: row.units.value, collectedAt: Number(row.collectedAt.value),
    confirmedAt: Number((row.confirmedAt ?? row.collectedAt).value),
    expiresAt: Number(row.expiresAt.value), createdAtBlock: row.$createdAt,
  };
}

type UnsignedStockTransaction = {
  from: Address; to: Address; data: Hex; gas: Hex; nonce: Hex; value: "0x0";
};

export async function prepareStockChange(bank: WalletBank, change: StockMutation, draftOnly = false): Promise<
  { key: Hex | null } | { transaction: UnsignedStockTransaction }
> {
  const chain = getArkivPublicClient();
  // Anchor the revision read to a confirmed signer nonce. A competing or still-pending
  // transaction must settle before this writer takes another revision.
  const nonce = await chain.getTransactionCount({ address: bank.writer, blockTag: "latest" });
  const pendingNonce = await chain.getTransactionCount({ address: bank.writer, blockTag: "pending" });
  if (pendingNonce !== nonce) throw new StockConflict("A stock change is still processing. Refresh and try again.");
  const head = await chain.getBlockNumber({ cacheTime: 0 });
  const stock = await readBankStock(bank, change, head);
  const current = stock[0];
  if (draftOnly && change.action !== "publish") throw new StockConflict("Close the paid listing from the payment panel.");
  if (change.action === "withdraw" && !current) return { key: null };
  const prior = stock.find((record) => record.operationId === change.operationId);
  if (change.action === "publish" && prior) {
    if (prior.units !== change.units || prior.collectedAt !== change.collectedAt ||
        prior.expiresAt !== change.expiresAt) {
      throw new StockConflict("This request ID was already used for another change.");
    }
    return { key: prior.key };
  }
  if (!draftOnly && (current?.key ?? null) !== change.expectedKey) {
    throw new StockConflict("Stock changed since you opened it. Refresh the listing and try again.");
  }

  const deletes = draftOnly ? [] : stock.map(({ key }) => ({ entityKey: key }));
  const now = unixSeconds();
  if (change.action === "publish") {
    if (change.collectedAt > now || change.expiresAt <= now) {
      throw new StockConflict("Collection time must be in the past and expiry must be in the future.");
    }
    if (change.expiresAt - now > Number(MAX_LIFETIME) * 2) {
      throw new StockConflict("The expiry is beyond the inventory network’s maximum lifetime.");
    }
  }
  const creates = change.action === "publish" ? [{
      schema: StockSchema,
      values: {
        bankEns: bank.inventoryName,
        bloodGroup: change.bloodGroup,
        component: change.component,
        area: bank.area,
        units: change.units,
        collectedAt: u64(BigInt(change.collectedAt)),
        confirmedAt: u64(BigInt(now)),
        expiresAt: u64(BigInt(change.expiresAt)),
        operationId: change.operationId,
      },
      expiration: ExpirationTime.atDate(new Date(change.expiresAt * 1000)),
    }] as const : [];

  const network = getChain();
  const rpc = getTransport()({ chain: network });
  const captured: { transaction?: UnsignedStockTransaction } = {};
  const wallet = createWalletClient({
    account: bank.writer,
    chain: network,
    // Let the SDK build and estimate the batch. The server transport cannot broadcast.
    transport: custom({
      async request(args) {
        if (args.method === "eth_sendTransaction" || args.method === "wallet_sendTransaction") {
          const [request] = args.params as [Omit<UnsignedStockTransaction, "value">];
          captured.transaction = { from: request.from, to: request.to, data: request.data, gas: request.gas, nonce: request.nonce, value: "0x0" };
          throw new Error("Unsigned transaction captured");
        }
        if (!["eth_chainId", "eth_blockNumber", "eth_estimateGas"].includes(args.method)) {
          throw new Error("Unsupported preparation method");
        }
        return rpc.request(args);
      },
    }, { retryCount: 0 }),
  });
  try {
    await wallet.executeBatch({ deletes, creates }, { nonce });
  } catch (error) {
    if (!captured.transaction) throw error;
  }
  if (!captured.transaction) throw new Error("Missing prepared Arkiv transaction");
  return { transaction: captured.transaction };
}

export type StockReceiptExpectation = {
  from: Address; to: Address; inputHash: Hex; nonce: number; action: StockMutation["action"];
};

export async function confirmStockChange(hash: Hex, expectation: StockReceiptExpectation) {
  const client = getArkivPublicClient();
  const receipt = await client.getTransactionReceipt({ hash }).catch((error: unknown) => {
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt) return null;
  const transaction = await client.getTransaction({ hash });
  if (transaction.from.toLowerCase() !== expectation.from.toLowerCase() ||
      transaction.to?.toLowerCase() !== expectation.to.toLowerCase() ||
      transaction.nonce !== expectation.nonce || transaction.value !== 0n ||
      keccak256(transaction.input) !== expectation.inputHash) {
    throw new StockConflict("This transaction does not match the prepared stock change.");
  }
  if (receipt.status !== "success") throw new StockConflict("The stock transaction reverted on Rabdi.");
  if (expectation.action === "withdraw") return { key: null, transactionIndex: receipt.transactionIndex };
  const [created] = parseEventLogs({ abi: ENTITY_EVENTS_ABI, eventName: "EntityCreated", logs: receipt.logs })
    .filter((log) => log.address.toLowerCase() === expectation.to.toLowerCase() &&
      log.args.owner.toLowerCase() === expectation.from.toLowerCase());
  if (!created) throw new StockConflict("The confirmed transaction did not create a stock record.");
  return { key: created.args.entityKey, transactionIndex: receipt.transactionIndex };
}

import { NextResponse } from "next/server";
import { keccak256, type Hex } from "viem";
import { confirmStockChange, getArkivEvmClient, getLiveStockRecord, listStock, prepareStockChange, StockConflict, type StockMutation, type StockReceiptExpectation } from "@/lib/arkiv";
import { ENTITY_EVENTS_ABI } from "@arkiv-network/sdk";
import type { WalletBank } from "@/lib/banks";
import { isBloodGroup, isComponent, stockDateError } from "@/lib/inventory";
import { getPrincipal, requestFromApp } from "@/lib/staff";
import { openWalletProof, sealWalletProof } from "@/lib/wallet-proof";
import { paymentsAddress, slotHash } from "@/lib/payments";
import { findDraft, saveDraft } from "@/lib/payments-store";

type StockTicket = StockReceiptExpectation & { employee: string; bankId: string; operationId: string; until: number; draft: boolean };

async function rememberDraft(bank: WalletBank, employee: string, key: Hex, hash?: Hex, transactionIndex?: number) {
  if (await findDraft(key)) return;
  const stock = await getLiveStockRecord(key);
  if (!stock || stock.createdAtBlock === undefined || stock.bankEns !== bank.inventoryName ||
      stock.owner.toLowerCase() !== bank.writer.toLowerCase()) {
    throw new StockConflict("The draft is expired or cannot be verified.");
  }
  if (!hash) {
    const logs = await getArkivEvmClient().getContractEvents({
      address: "0x4400000000000000000000000000000000000044",
      abi: ENTITY_EVENTS_ABI, eventName: "EntityCreated", args: { entityKey: key, owner: bank.writer },
      fromBlock: stock.createdAtBlock, toBlock: stock.createdAtBlock,
    });
    hash = logs[0]?.transactionHash ?? undefined;
    if (!hash) throw new StockConflict("The draft transaction could not be recovered yet.");
    transactionIndex = logs[0].transactionIndex ?? undefined;
  }
  if (transactionIndex === undefined) throw new StockConflict("The draft transaction position could not be verified.");
  await saveDraft({ ...stock, entity: key, bankId: bank.id, employee, slot: slotHash(bank.id, stock), draftTx: hash,
    createdBlock: stock.createdAtBlock, transactionIndex });
}

function parseMutation(data: unknown): StockMutation | string {
  const invalid = "Invalid stock change.";
  if (!data || typeof data !== "object" || Array.isArray(data)) return invalid;
  const input = data as Record<string, unknown>;
  if ("bankId" in input || "bankEns" in input || "area" in input) return invalid;
  const { action, bloodGroup, component, expectedKey, operationId, units, collectedAt, expiresAt } = input;

  if (!isBloodGroup(bloodGroup) || !isComponent(component) ||
      (expectedKey !== null && (typeof expectedKey !== "string" || !/^0x[\da-f]{64}$/i.test(expectedKey))) ||
      typeof operationId !== "string" || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(operationId)) {
    return invalid;
  }

  if (action === "withdraw" && expectedKey !== null) {
    return { action, bloodGroup, component, expectedKey, operationId };
  }
  if (action === "publish") {
    if (typeof units !== "number" || !Number.isInteger(units) || units < 1 || units > 2_147_483_647) {
      return "Enter a positive whole number of units.";
    }
    if (typeof collectedAt !== "number") return "Enter a valid collection time.";
    if (typeof expiresAt !== "number") return "Enter a valid expiry time.";
    const dateError = stockDateError(collectedAt, expiresAt);
    if (dateError) return dateError;
    return { action, bloodGroup, component, expectedKey, operationId, units, collectedAt, expiresAt };
  }
  return invalid;
}

export async function GET() {
  try {
    const staff = await getPrincipal();
    if (!staff) return NextResponse.json({ error: "Employee sign-in required." }, { status: 401 });
    if (staff.role !== "employee") return NextResponse.json({ error: "Bank employee access required." }, { status: 403 });
    const items = staff.wallet ? await listStock({ ...staff.bank, writer: staff.wallet }) : [];
    return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("Staff stock read failed");
    return NextResponse.json({ error: "Stock records are currently unavailable." }, { status: 503 });
  }
}

export async function POST(req: Request) {
  if (!requestFromApp(req)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  try {
    const staff = await getPrincipal();
    if (!staff) return NextResponse.json({ error: "Employee sign-in required." }, { status: 401 });
    if (staff.role !== "employee") return NextResponse.json({ error: "Bank employee access required." }, { status: 403 });
    if (!staff.wallet) return NextResponse.json({ error: "Connect your employee wallet before changing stock." }, { status: 409 });
    const change = parseMutation(await req.json().catch(() => null));
    if (typeof change === "string") return NextResponse.json({ error: change }, { status: 400 });

    try {
      const bank = { ...staff.bank, writer: staff.wallet };
      const draft = !!paymentsAddress();
      const result = await prepareStockChange(bank, change, draft);
      if (!("transaction" in result)) {
        if (draft && result.key) await rememberDraft(bank, staff.name, result.key);
        return NextResponse.json({ status: "confirmed", ...result });
      }
      const { transaction } = result;
      const ticket = sealWalletProof("stock-transaction", {
        employee: staff.name, bankId: staff.bank.id, operationId: change.operationId,
        from: staff.wallet, to: transaction.to, inputHash: keccak256(transaction.data),
        nonce: Number(transaction.nonce), action: change.action, until: Date.now() + 20 * 60_000, draft,
      } satisfies StockTicket);
      return NextResponse.json({ status: "awaiting_signature", transaction, ticket }, {
        headers: { "Cache-Control": "no-store" },
      });
    } catch (error) {
      if (error instanceof StockConflict) {
        return NextResponse.json({ error: error.message }, { status: 409 });
      }
      console.error("Stock transaction could not be prepared", {
        staff: staff.name, bank: staff.bank.id, operationId: change.operationId,
        errorType: error instanceof Error ? error.name : "unknown",
      });
      return NextResponse.json({ error: "Could not prepare the stock transaction. Check that your linked wallet has tGLM on Arkiv Rabdi." }, { status: 503 });
    }
  } catch {
    console.error("Staff stock request failed");
    return NextResponse.json({ error: "The bank portal is currently unavailable." }, { status: 503 });
  }
}

export async function PATCH(req: Request) {
  if (!requestFromApp(req)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  try {
    const staff = await getPrincipal();
    if (!staff) return NextResponse.json({ error: "Employee sign-in required." }, { status: 401 });
    if (staff.role !== "employee") return NextResponse.json({ error: "Bank employee access required." }, { status: 403 });
    const body = await req.json().catch(() => null);
    const ticket = openWalletProof<StockTicket>("stock-transaction", body?.ticket);
    if (!ticket || ticket.until <= Date.now() || ticket.from !== staff.wallet ||
        ticket.employee !== staff.name || ticket.bankId !== staff.bank.id ||
        typeof body?.hash !== "string" || !/^0x[0-9a-f]{64}$/i.test(body.hash)) {
      return NextResponse.json({ error: "Transaction confirmation is invalid or expired." }, { status: 400 });
    }
    const result = await confirmStockChange(body.hash as Hex, ticket);
    if (!result) return NextResponse.json({ status: "pending" }, { status: 202 });
    if (ticket.draft && staff.wallet && result.key) {
      await rememberDraft({ ...staff.bank, writer: staff.wallet }, staff.name, result.key, body.hash as Hex, result.transactionIndex);
    }
    console.info("Stock transaction confirmed", {
      staff: staff.name, bank: staff.bank.id, wallet: staff.wallet,
      operationId: ticket.operationId, hash: body.hash,
    });
    return NextResponse.json({ status: "confirmed", ...result });
  } catch (error) {
    if (error instanceof StockConflict) return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("Stock transaction confirmation failed");
    return NextResponse.json({ error: "Confirmation is unavailable. Check the transaction before sending it again." }, { status: 503 });
  }
}

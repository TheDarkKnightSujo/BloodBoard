import { randomBytes } from "node:crypto";
import {
  createPublicClient, encodeAbiParameters, encodeFunctionData, formatEther, getAddress, http, keccak256, parseEventLogs,
  stringToHex, toHex, TransactionReceiptNotFoundError, zeroHash, type Address, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { getLiveStockRecord } from "./arkiv";
import { findBank } from "./bank-store";
import { getFreshnessSeconds, getTreasuryWallet, isWalletAddress, type Bank } from "./banks";
import { getActiveEmployeeWallets } from "./employee-store";
import type { Slot } from "./inventory";
import { unixSeconds } from "./inventory";
import { activationTypes, decisionTypes, paymentsAbi, quoteTypes } from "./payments-abi";
import { findDraft, findDraftsForSlot, type ListingDraft } from "./payments-store";

export class PaymentConflict extends Error {}
export const paymentChain = sepolia;
export const HOLD_PENDING = 1;
export const HOLD_ACCEPTED = 2;
export const HOLD_REFUNDED = 3;

export function paymentsAddress(): Address | null {
  const address = process.env.BLOODBOARD_PAYMENTS_CONTRACT;
  if (!address) return null;
  if (!isWalletAddress(address)) throw new Error("Invalid payment contract address");
  return getAddress(address);
}

export function paymentStartBlock() {
  const block = process.env.BLOODBOARD_PAYMENTS_START_BLOCK;
  if (!block || !/^\d+$/.test(block)) throw new Error("Set the payment contract deployment block");
  return BigInt(block);
}

export function bankHash(id: string) {
  return keccak256(stringToHex(id));
}

export function slotHash(bankId: string, slot: Slot) {
  return keccak256(encodeAbiParameters(
    [{ type: "string" }, { type: "string" }, { type: "string" }],
    [bankId, slot.bloodGroup, slot.component],
  ));
}

export function isHash(value: unknown): value is Hex {
  return typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value);
}

export function paymentRpc(url = process.env.BLOODBOARD_PAYMENTS_RPC_URL) {
  return createPublicClient({
    chain: paymentChain,
    transport: http(url || undefined, { timeout: 8_000, retryCount: 0 }),
  });
}

function configuredContract() {
  const address = paymentsAddress();
  if (!address) throw new PaymentConflict("Paid listings are not enabled.");
  return { address, abi: paymentsAbi, rpc: paymentRpc() };
}

async function signer() {
  const { address, abi, rpc } = configuredContract();
  const key = process.env.BLOODBOARD_PAYMENTS_AUTHORIZER_KEY;
  if (!key || !isHash(key)) throw new Error("Payment quote signer is missing");
  const account = privateKeyToAccount(key);
  const [authorizer, treasury, chainId] = await Promise.all([
    rpc.readContract({ address, abi, functionName: "authorizer" }),
    rpc.readContract({ address, abi, functionName: "treasury" }),
    rpc.getChainId(),
  ]);
  if (chainId !== paymentChain.id || authorizer.toLowerCase() !== account.address.toLowerCase() ||
      treasury.toLowerCase() !== getTreasuryWallet()?.toLowerCase()) {
    throw new Error("Payment contract settings do not match the app");
  }
  return { account, domain: { name: "BloodBoardPayments", version: "1", chainId, verifyingContract: address } as const };
}

export async function getListing(slot: Hex) {
  const { address, abi, rpc } = configuredContract();
  return rpc.readContract({ address, abi, functionName: "getListing", args: [slot] });
}

export async function getReservation(id: Hex) {
  const { address, abi, rpc } = configuredContract();
  return rpc.readContract({ address, abi, functionName: "getReservation", args: [id] });
}

export async function getPaymentTerms() {
  const { address, abi, rpc } = configuredContract();
  const [listingFee, [singleUnitPrice, multiUnitPrice, pricingVersion], holdDuration, paused] = await Promise.all([
    rpc.readContract({ address, abi, functionName: "listingFee" }),
    rpc.readContract({ address, abi, functionName: "getReservationPrices" }),
    rpc.readContract({ address, abi, functionName: "holdDuration" }),
    rpc.readContract({ address, abi, functionName: "paused" }),
  ]);
  return { listingFee, singleUnitPrice, multiUnitPrice, pricingVersion, holdDuration, paused };
}

async function liveDraft(draft: ListingDraft) {
  const wallets = await getActiveEmployeeWallets();
  if (!wallets.some(({ bankId, wallet }) => bankId === draft.bankId &&
      wallet.toLowerCase() === draft.owner.toLowerCase())) return null;
  const [record, bank] = await Promise.all([getLiveStockRecord(draft.entity), findBank(draft.bankId)]);
  const now = unixSeconds();
  if (!record || record.owner.toLowerCase() !== draft.owner.toLowerCase() ||
      !bank || record.bankEns !== bank.inventoryName ||
      record.units !== draft.units || record.expiresAt !== draft.expiresAt ||
      record.bloodGroup !== draft.bloodGroup || record.component !== draft.component ||
      Math.min(record.expiresAt, record.confirmedAt + getFreshnessSeconds()) <= now ||
      record.confirmedAt > now) return null;
  return record;
}

export async function reservableListing(slot: Hex) {
  const listing = await getListing(slot);
  if (listing.entity === zeroHash || listing.expiresAt <= BigInt(unixSeconds())) return null;
  const draft = await findDraft(listing.entity);
  if (!draft || draft.slot !== slot || bankHash(draft.bankId) !== listing.bank) return null;
  const stock = await liveDraft(draft);
  if (!stock) return null;
  const available = Number(listing.capacity - listing.held - listing.committed);
  return { draft, available, expiresAt: Number(listing.expiresAt) };
}

export async function prepareActivation(bank: Bank, employee: Address, entity: Hex) {
  const draft = await findDraft(entity);
  if (!draft || draft.bankId !== bank.id || draft.owner.toLowerCase() !== employee.toLowerCase()) {
    throw new PaymentConflict("Only the employee wallet that published this draft can activate it.");
  }
  if (!bank.receivingWallet) throw new PaymentConflict("Configure the bank’s receiving wallet before activating stock.");
  const { address, abi, rpc } = configuredContract();
  const [stock, current, terms, activated] = await Promise.all([
    liveDraft(draft), getListing(draft.slot), getPaymentTerms(),
    rpc.readContract({ address, abi, functionName: "activatedEntity", args: [entity] }),
  ]);
  if (activated) throw new PaymentConflict("This stock draft was already activated.");
  if (!stock || terms.paused) throw new PaymentConflict("This stock draft is unavailable or expired.");
  const latest = await findDraftsForSlot(draft.slot);
  if (latest[0]?.entity !== entity) throw new PaymentConflict("Activate the latest draft for this stock instead.");
  if (BigInt(stock.units) < current.held) throw new PaymentConflict("Keep enough units to cover existing reservations.");
  const expiresAt = BigInt(Math.min(stock.expiresAt, stock.confirmedAt + getFreshnessSeconds()));
  const a = {
    slot: draft.slot, entity, bank: bankHash(bank.id), employee, recipient: bank.receivingWallet,
    units: BigInt(stock.units), revision: current.revision, committed: current.committed,
    expiresAt, deadline: BigInt(Math.min(unixSeconds() + 90, Number(expiresAt))),
  };
  const { account, domain } = await signer();
  const sig = await account.signTypedData({ domain, types: activationTypes, primaryType: "Activation", message: a });
  return { from: employee, to: domain.verifyingContract, value: toHex(terms.listingFee),
    data: encodeFunctionData({ abi: paymentsAbi, functionName: "activate", args: [a, sig] }) };
}

export async function prepareReservation(buyer: Address, slot: Hex, entity: Hex, units: number) {
  const [listing, terms] = await Promise.all([reservableListing(slot), getPaymentTerms()]);
  if (terms.paused || !listing || listing.draft.entity !== entity || units > listing.available) {
    throw new PaymentConflict("That amount of stock is no longer available.");
  }
  const deadline = Math.min(unixSeconds() + 60, listing.expiresAt);
  const amount = units === 1 ? terms.singleUnitPrice : terms.multiUnitPrice * BigInt(units);
  const q = { id: toHex(randomBytes(32)), slot, entity, buyer, units: BigInt(units), amount,
    pricingVersion: terms.pricingVersion, deadline: BigInt(deadline) };
  const { account, domain } = await signer();
  const signature = await account.signTypedData({ domain, types: quoteTypes, primaryType: "Quote", message: q });
  return {
    id: q.id, amount: formatEther(amount), deadline, latestHoldUntil: listing.expiresAt,
    holdSeconds: Number(terms.holdDuration),
    transaction: { from: buyer, to: domain.verifyingContract, value: toHex(amount),
      data: encodeFunctionData({ abi: paymentsAbi, functionName: "reserve", args: [q, signature] }) },
  };
}

export async function prepareDecision(bank: Bank, employee: Address, id: Hex, action: 0 | 1 | 2) {
  const bankId = bankHash(bank.id);
  let entity: Hex;
  if (action === 2) {
    const listing = await getListing(id);
    if (listing.bank !== bankId || listing.entity === zeroHash) throw new PaymentConflict("Active listing not found for this bank.");
    entity = listing.entity;
  } else {
    const reservation = await getReservation(id);
    if (reservation.bank !== bankId || reservation.status !== HOLD_PENDING ||
        (action === 0 && reservation.deadline <= BigInt(unixSeconds()))) {
      throw new PaymentConflict("This reservation is no longer eligible for that action.");
    }
    entity = reservation.entity;
  }
  const d = { id, entity, bank: bankId, employee, action, deadline: BigInt(unixSeconds() + 60) };
  const { account, domain } = await signer();
  const signature = await account.signTypedData({ domain, types: decisionTypes, primaryType: "Decision", message: d });
  return { from: employee, to: domain.verifyingContract, value: "0x0",
    data: encodeFunctionData({ abi: paymentsAbi, functionName: "decide", args: [d, signature] }) };
}

export async function prepareRefund(buyer: Address, id: Hex) {
  const reservation = await getReservation(id);
  if (reservation.status !== HOLD_PENDING || reservation.buyer.toLowerCase() !== buyer.toLowerCase() ||
      reservation.deadline > BigInt(unixSeconds())) throw new PaymentConflict("This reservation is not eligible for an expired refund.");
  return { from: buyer, to: configuredContract().address, value: "0x0",
    data: encodeFunctionData({ abi: paymentsAbi, functionName: "refundExpired", args: [id] }) };
}

export async function paymentReceipt(hash: Hex) {
  const { address, rpc } = configuredContract();
  const receipt = await rpc.getTransactionReceipt({ hash }).catch((error: unknown) => {
    if (error instanceof TransactionReceiptNotFoundError) return null;
    throw error;
  });
  if (!receipt) return null;
  if (receipt.status !== "success" || receipt.to?.toLowerCase() !== address.toLowerCase()) {
    throw new PaymentConflict("The payment transaction failed or targeted a different contract.");
  }
  const logs = parseEventLogs({ abi: paymentsAbi, logs: receipt.logs.filter((log) => log.address.toLowerCase() === address.toLowerCase()) });
  if (!logs.some(({ eventName }) => ["ListingActivated", "ListingClosed", "ReservationOpened", "ReservationSettled"].includes(eventName))) {
    throw new PaymentConflict("This transaction did not change a listing or reservation.");
  }
  return logs;
}

import type { PoolClient } from "pg";
import type { Address, Hex } from "viem";
import type { Slot } from "./inventory";
import { employeeDatabase } from "./employee-store";

export type ListingDraft = Slot & {
  entity: Hex;
  bankId: string;
  employee: string;
  owner: Address;
  slot: Hex;
  units: number;
  collectedAt: number;
  confirmedAt: number;
  expiresAt: number;
  draftTx: Hex;
  activationTx: Hex | null;
};

const columns = `entity_key AS entity, bank_id AS "bankId", employee, owner_wallet AS owner,
  slot, blood_group AS "bloodGroup", component, units, collected_at AS "collectedAt",
  confirmed_at AS "confirmedAt", expires_at AS "expiresAt", draft_tx AS "draftTx", activation_tx AS "activationTx"`;

export async function saveDraft(d: Omit<ListingDraft, "activationTx"> & { createdBlock: bigint; transactionIndex: number }) {
  await employeeDatabase().query(
    `INSERT INTO bloodboard_listing_drafts
      (entity_key, bank_id, employee, owner_wallet, slot, blood_group, component, units,
       collected_at, confirmed_at, expires_at, draft_tx, created_block, transaction_index)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (entity_key) DO NOTHING`,
    [d.entity, d.bankId, d.employee, d.owner.toLowerCase(), d.slot, d.bloodGroup, d.component, d.units,
      d.collectedAt, d.confirmedAt, d.expiresAt, d.draftTx, d.createdBlock.toString(), d.transactionIndex],
  );
}

export async function findDraft(entity: Hex) {
  const { rows } = await employeeDatabase().query<ListingDraft>(
    `SELECT ${columns} FROM bloodboard_listing_drafts WHERE entity_key = $1`, [entity],
  );
  return rows[0] ?? null;
}

export async function findDraftsForSlot(slot: Hex) {
  const { rows } = await employeeDatabase().query<ListingDraft>(
    `SELECT ${columns} FROM bloodboard_listing_drafts WHERE slot = $1
      ORDER BY created_block DESC, transaction_index DESC, entity_key DESC`, [slot],
  );
  return rows;
}

export async function findBankDrafts(bankId: string) {
  const { rows } = await employeeDatabase().query<ListingDraft>(
    `SELECT ${columns} FROM bloodboard_listing_drafts WHERE bank_id = $1
      ORDER BY created_block DESC, transaction_index DESC, entity_key DESC LIMIT 100`, [bankId],
  );
  return rows;
}

export async function enrolledSlots(bankId: string) {
  const { rows } = await employeeDatabase().query<{ slot: Hex }>(
    "SELECT DISTINCT slot FROM bloodboard_listing_drafts WHERE bank_id = $1 AND expires_at > extract(epoch from now())",
    [bankId],
  );
  return rows.map(({ slot }) => slot);
}

export async function saveActivation(executor: PoolClient, entity: Hex, hash: Hex) {
  await executor.query("UPDATE bloodboard_listing_drafts SET activation_tx = $2 WHERE entity_key = $1", [entity, hash]);
}

export async function saveReservation(executor: PoolClient, contract: Address, event: {
  id: Hex; slot: Hex; bank: Hex; buyer: Address;
}, hash: Hex) {
  await executor.query(
    `INSERT INTO bloodboard_reservations (contract_address, id, slot, bank_hash, buyer, open_tx)
      VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (contract_address,id) DO NOTHING`,
    [contract.toLowerCase(), event.id, event.slot, event.bank, event.buyer.toLowerCase(), hash],
  );
}

export async function saveSettlement(executor: PoolClient, contract: Address, id: Hex, status: number, hash: Hex) {
  await executor.query(
    "UPDATE bloodboard_reservations SET status = $3, settlement_tx = $4 WHERE contract_address = $1 AND id = $2",
    [contract.toLowerCase(), id, status, hash],
  );
}

type IndexedReservation = { id: Hex; openTx: Hex; settlementTx: Hex | null };

export async function indexedReservations(contract: Address, scope: { buyer: Address } | { bank: Hex }) {
  const column = "buyer" in scope ? "buyer" : "bank_hash";
  const value = "buyer" in scope ? scope.buyer.toLowerCase() : scope.bank;
  const { rows } = await employeeDatabase().query<IndexedReservation>(
    `SELECT id, open_tx AS "openTx", settlement_tx AS "settlementTx"
       FROM bloodboard_reservations WHERE contract_address = $1 AND ${column} = $2
       ORDER BY (status = 1) DESC, id LIMIT 100`, [contract.toLowerCase(), value],
  );
  return rows;
}

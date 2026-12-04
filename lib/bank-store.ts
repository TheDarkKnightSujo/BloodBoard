import { createHash } from "node:crypto";
import type { Bank } from "./banks";
import { employeeDatabase } from "./employee-store";

type BankRow = Omit<Bank, "receivingWallet"> & { receivingWallet: NonNullable<Bank["receivingWallet"]> | null };
type BankDetails = Omit<Bank, "id" | "inventoryName">;

const columns = `id, inventory_name AS "inventoryName", name, area, contact, hours, receiving_wallet AS "receivingWallet"`;

function toBank(row: BankRow): Bank {
  return { ...row, receivingWallet: row.receivingWallet ?? undefined };
}

export async function getBanks() {
  const { rows } = await employeeDatabase().query<BankRow>(
    `SELECT ${columns} FROM bloodboard_banks ORDER BY lower(name), lower(area), id`,
  );
  return rows.map(toBank);
}

export async function findBank(id: string) {
  const { rows } = await employeeDatabase().query<BankRow>(`SELECT ${columns} FROM bloodboard_banks WHERE id = $1`, [id]);
  return rows[0] ? toBank(rows[0]) : null;
}

export async function addBank({ name, area, contact, hours, receivingWallet }: BankDetails, admin: string) {
  const identity = JSON.stringify([name.toLowerCase(), area.toLowerCase(), contact]);
  const id = "b" + createHash("sha256").update(identity).digest("hex").slice(0, 31);
  const { rows } = await employeeDatabase().query<BankRow>(
    `INSERT INTO bloodboard_banks (id, inventory_name, name, area, contact, hours, receiving_wallet, created_by)
     SELECT $1, $1, $2, $3, $4, $5, $6, $7
     WHERE NOT EXISTS (
       SELECT 1 FROM bloodboard_banks WHERE lower(name) = lower($2) AND lower(area) = lower($3) AND contact = $4
     )
     ON CONFLICT DO NOTHING RETURNING ${columns}`,
    [id, name, area, contact, hours, receivingWallet ?? null, admin],
  );
  return rows[0] ? toBank(rows[0]) : null;
}

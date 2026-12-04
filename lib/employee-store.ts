import { Pool } from "pg";
import { getAddress, type Address } from "viem";

let pool: Pool | undefined;

export const ACCOUNT_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const ACCESS_CODE = /^[a-f0-9]{64}$/;

export function employeeDatabase() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required for the employee directory");
  if (!pool) {
    pool = new Pool({ connectionString, max: 5, connectionTimeoutMillis: 5_000, statement_timeout: 5_000 });
    pool.on("error", () => console.error("Employee database idle connection failed"));
  }
  return pool;
}

type EmployeeCredential = { name: string; bankId: string; codeHash: string };

export type EmployeeSummary = {
  name: string;
  bankId: string;
  createdBy: string;
  createdAt: Date;
  disabledAt: Date | null;
  wallet: Address | null;
};

export async function findActiveEmployee(name: string) {
  const result = await employeeDatabase().query<EmployeeCredential & { wallet: Address | null }>(
    `SELECT name, bank_id AS "bankId", code_hash AS "codeHash", wallet_address AS wallet
     FROM bloodboard_employees WHERE name = $1 AND disabled_at IS NULL`,
    [name],
  );
  const employee = result.rows[0];
  return employee ? { ...employee, wallet: employee.wallet ? getAddress(employee.wallet) : null } : null;
}

export async function listEmployees() {
  const result = await employeeDatabase().query<EmployeeSummary>(
    `SELECT name, bank_id AS "bankId", created_by AS "createdBy", created_at AS "createdAt",
            disabled_at AS "disabledAt", wallet_address AS wallet
     FROM bloodboard_employees ORDER BY name`,
  );
  return result.rows;
}

export async function getActiveEmployeeWallets() {
  const { rows } = await employeeDatabase().query<{ bankId: string; wallet: Address }>(
    `SELECT bank_id AS "bankId", wallet_address AS wallet FROM bloodboard_employees
     WHERE disabled_at IS NULL AND wallet_address IS NOT NULL`,
  );
  return rows.map(({ bankId, wallet }) => ({ bankId, wallet: getAddress(wallet) }));
}

export async function linkEmployeeWallet(name: string, bankId: string, wallet: Address) {
  const result = await employeeDatabase().query(
    `UPDATE bloodboard_employees SET wallet_address = $3
     WHERE name = $1 AND bank_id = $2 AND disabled_at IS NULL
       AND (wallet_address IS NULL OR wallet_address = $3)`,
    [name, bankId, wallet.toLowerCase()],
  );
  return result.rowCount === 1;
}

export async function insertEmployee(employee: EmployeeCredential, adminName: string) {
  const result = await employeeDatabase().query(
    `INSERT INTO bloodboard_employees (name, bank_id, code_hash, created_by)
     VALUES ($1, $2, $3, $4) ON CONFLICT (name) DO NOTHING`,
    [employee.name, employee.bankId, employee.codeHash, adminName],
  );
  return result.rowCount === 1;
}

export async function disableEmployee(name: string, adminName: string) {
  const result = await employeeDatabase().query(
    `UPDATE bloodboard_employees SET disabled_at = now(), disabled_by = $2
     WHERE name = $1 AND disabled_at IS NULL`,
    [name, adminName],
  );
  return result.rowCount === 1;
}

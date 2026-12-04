import { readFile } from "node:fs/promises";
import { getAddress } from "viem";
import { configuredBanks } from "../lib/banks";
import { ACCESS_CODE, ACCOUNT_NAME, employeeDatabase } from "../lib/employee-store";

for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

async function migrate() {
  const migrations = await Promise.all([
    readFile(new URL("../db/001-employees.sql", import.meta.url), "utf8"),
    readFile(new URL("../db/002-employee-wallets.sql", import.meta.url), "utf8"),
    readFile(new URL("../db/003-payments.sql", import.meta.url), "utf8"),
    readFile(new URL("../db/004-banks.sql", import.meta.url), "utf8"),
  ]);
  const legacy: unknown = JSON.parse(process.env.BLOODBOARD_STAFF || "[]");
  if (!Array.isArray(legacy)) throw new Error("Invalid legacy BLOODBOARD_STAFF configuration");
  const banks = configuredBanks();
  const names = new Set<string>();
  const hashes = new Set<string>();
  const employees = legacy.map((value: unknown) => {
    if (typeof value !== "object" || value === null) throw new Error("Invalid legacy employee");
    const { name, bankId, codeHash } = value as Record<string, unknown>;
    if (typeof name !== "string" || !ACCOUNT_NAME.test(name) || name === process.env.BLOODBOARD_ADMIN_USERNAME ||
        typeof bankId !== "string" ||
        typeof codeHash !== "string" || !ACCESS_CODE.test(codeHash) ||
        names.has(name) || hashes.has(codeHash)) throw new Error("Invalid or duplicate legacy employee");
    names.add(name);
    hashes.add(codeHash);
    return { name, bankId, codeHash };
  });

  const pool = employeeDatabase();
  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const sql of migrations) await client.query(sql);
      let importedBanks = 0;
      for (const bank of banks) {
        const result = await client.query(
          `INSERT INTO bloodboard_banks (id, inventory_name, name, area, contact, hours, receiving_wallet, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, 'migration') ON CONFLICT (id) DO NOTHING`,
          [bank.id, bank.inventoryName, bank.name, bank.area, bank.contact, bank.hours,
            bank.receivingWallet ? getAddress(bank.receivingWallet) : null],
        );
        importedBanks += result.rowCount ?? 0;
      }
      let migrated = 0;
      for (const { name, bankId, codeHash } of employees) {
        const bank = await client.query("SELECT 1 FROM bloodboard_banks WHERE id = $1", [bankId]);
        if (!bank.rowCount) throw new Error("Unknown legacy employee bank");
        const result = await client.query(
          `INSERT INTO bloodboard_employees (name, bank_id, code_hash, created_by)
           VALUES ($1, $2, $3, 'migration') ON CONFLICT (name) DO NOTHING`,
          [name, bankId, codeHash],
        );
        migrated += result.rowCount ?? 0;
      }
      await client.query("COMMIT");
      console.info("Bank and employee directories ready. Banks imported:", importedBanks, "employees imported:", migrated);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

migrate().catch((error: unknown) => {
  console.error("Employee migration failed. Check the database connection and legacy staff configuration.", error instanceof Error ? error.name : "");
  process.exitCode = 1;
});

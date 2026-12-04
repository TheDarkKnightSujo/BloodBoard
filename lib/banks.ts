import { getAddress, isAddress, zeroAddress, type Address } from "viem";

export type Bank = {
  id: string;
  inventoryName: string;
  name: string;
  area: string;
  contact: string;
  hours: string;
  receivingWallet?: Address;
};

export type WalletBank = Bank & { writer: Address };

export function isWalletAddress(value: unknown): value is Address {
  return typeof value === "string" && isAddress(value, { strict: false }) && value.toLowerCase() !== zeroAddress;
}

export function getTreasuryWallet(): Address | null {
  const wallet = process.env.BLOODBOARD_TREASURY_WALLET;
  if (!wallet) return null;
  if (!isWalletAddress(wallet)) throw new Error("Invalid BLOODBOARD_TREASURY_WALLET");
  return getAddress(wallet);
}

function isBank(value: unknown): value is Bank {
  if (typeof value !== "object" || value === null) return false;
  const bank = value as Record<string, unknown>;
  return (
    typeof bank.id === "string" && /^[a-z][a-z0-9]{0,31}$/.test(bank.id) &&
    typeof bank.inventoryName === "string" && /^[a-z0-9][a-z0-9.-]{0,119}$/.test(bank.inventoryName) &&
    typeof bank.name === "string" && bank.name.trim().length > 0 &&
    typeof bank.area === "string" && bank.area.trim().length > 0 &&
    typeof bank.contact === "string" && /^\+[1-9]\d{7,14}$/.test(bank.contact) &&
    typeof bank.hours === "string" && bank.hours.trim().length > 0 &&
    (bank.receivingWallet === undefined || isWalletAddress(bank.receivingWallet))
  );
}

export function configuredBanks(): Bank[] {
  const value: unknown = JSON.parse(process.env.BLOODBOARD_BANKS ?? "[]");
  if (!Array.isArray(value) || !value.every(isBank)) {
    throw new Error("Invalid BLOODBOARD_BANKS configuration");
  }
  for (const field of ["id", "inventoryName"] as const) {
    const values = value.map((bank) => bank[field].toLowerCase());
    if (new Set(values).size !== values.length) {
      throw new Error("Duplicate bank " + field);
    }
  }
  return value;
}

export function getFreshnessSeconds() {
  const minutes = Number(process.env.BLOODBOARD_FRESHNESS_MINUTES ?? 120);
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440) {
    throw new Error("Invalid BLOODBOARD_FRESHNESS_MINUTES");
  }
  return minutes * 60;
}

import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import type { Address } from "viem";
import { findBank } from "./bank-store";
import type { Bank } from "./banks";
import { ACCESS_CODE, ACCOUNT_NAME, findActiveEmployee } from "./employee-store";

export const STAFF_COOKIE = "bloodboard_staff";
const SESSION_SECONDS = 8 * 60 * 60;

type Role = "admin" | "employee";
type Principal = { role: "admin"; name: string } | { role: "employee"; name: string; bank: Bank; wallet: Address | null };
type Credential = { principal: Principal; codeHash: string };

function isRole(value: unknown): value is Role {
  return value === "admin" || value === "employee";
}

async function findCredential(role: Role, name: string): Promise<Credential | null> {
  const adminName = process.env.BLOODBOARD_ADMIN_USERNAME;
  if (role === "admin") {
    const codeHash = process.env.BLOODBOARD_ADMIN_CODE_HASH;
    if (!adminName && !codeHash) return null;
    if (!adminName || !ACCOUNT_NAME.test(adminName) || !codeHash || !ACCESS_CODE.test(codeHash)) {
      throw new Error("Invalid administrator configuration");
    }
    return name === adminName ? { principal: { role, name }, codeHash } : null;
  }
  if (name === adminName) return null;
  const employee = await findActiveEmployee(name);
  if (!employee) return null;
  const bank = await findBank(employee.bankId);
  return bank ? { principal: { role, name, bank, wallet: employee.wallet }, codeHash: employee.codeHash } : null;
}

function signaturesMatch(a: string, b: string) {
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

function sign({ principal, codeHash }: Credential, expiresAt: string) {
  const secret = process.env.BLOODBOARD_SESSION_SECRET;
  if (!secret || !ACCESS_CODE.test(secret)) throw new Error("Invalid BLOODBOARD_SESSION_SECRET");
  const scope = principal.role === "employee" ? [principal.bank.id] : [];
  return createHmac("sha256", Buffer.from(secret, "hex"))
    .update(JSON.stringify([principal.role, principal.name, scope, codeHash, expiresAt]))
    .digest("hex");
}

export async function startStaffSession(role: unknown, name: unknown, code: unknown) {
  if (!isRole(role) || typeof name !== "string" || typeof code !== "string" ||
      !ACCOUNT_NAME.test(name) || !ACCESS_CODE.test(code)) return null;
  const credential = await findCredential(role, name);
  const hash = createHash("sha256").update(code).digest("hex");
  const matches = signaturesMatch(hash, credential?.codeHash ?? "0".repeat(64));
  if (!credential || !matches) return null;

  const expiresAt = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  return [role, name, expiresAt, sign(credential, expiresAt)].join(":");
}

export async function getPrincipal(): Promise<Principal | null> {
  const cookie = (await cookies()).get(STAFF_COOKIE)?.value;
  if (!cookie) return null;
  const [role, name, expiresAt, signature, extra] = cookie.split(":");
  if (extra !== undefined || !isRole(role) || !ACCOUNT_NAME.test(name ?? "") ||
      !/^\d{10}$/.test(expiresAt ?? "") || !ACCESS_CODE.test(signature ?? "") ||
      Number(expiresAt) <= Date.now() / 1000) return null;

  const credential = await findCredential(role, name);
  return credential && signaturesMatch(signature, sign(credential, expiresAt)) ? credential.principal : null;
}

export function requestFromApp(req: Request) {
  const url = new URL(req.url);
  const configured = process.env.BLOODBOARD_ORIGIN;
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const origin = configured || (local ? url.origin : undefined);
  return !!origin && req.headers.get("origin") === origin;
}

export function staffCookieOptions(maxAge = SESSION_SECONDS) {
  return {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  } as const;
}

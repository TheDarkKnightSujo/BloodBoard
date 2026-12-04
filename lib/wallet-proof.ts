import { createHmac, timingSafeEqual } from "node:crypto";

function mac(purpose: string, payload: string) {
  const secret = process.env.BLOODBOARD_SESSION_SECRET;
  if (!secret || !/^[0-9a-f]{64}$/.test(secret)) throw new Error("Invalid BLOODBOARD_SESSION_SECRET");
  return createHmac("sha256", Buffer.from(secret, "hex")).update(purpose + ":" + payload).digest();
}

export function sealWalletProof(purpose: string, data: object) {
  const payload = Buffer.from(JSON.stringify(data)).toString("base64url");
  return payload + "." + mac(purpose, payload).toString("hex");
}

export function openWalletProof<T>(purpose: string, token: unknown): T | null {
  if (typeof token !== "string" || token.length > 4096) return null;
  const [payload, signature, extra] = token.split(".");
  if (extra !== undefined || !/^[A-Za-z0-9_-]+$/.test(payload) ||
      !/^[0-9a-f]{64}$/.test(signature ?? "")) return null;
  if (!timingSafeEqual(mac(purpose, payload), Buffer.from(signature, "hex"))) return null;
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as T;
}

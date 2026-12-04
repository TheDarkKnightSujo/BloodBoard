import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { getAddress, verifyMessage, type Address, type Hex } from "viem";
import { getTreasuryWallet, isWalletAddress } from "@/lib/banks";
import { linkEmployeeWallet } from "@/lib/employee-store";
import { getPrincipal, requestFromApp } from "@/lib/staff";
import { openWalletProof, sealWalletProof } from "@/lib/wallet-proof";

type WalletChallenge = {
  employee: string;
  bankId: string;
  address: Address;
  message: string;
  until: number;
};

async function authorize(req: Request) {
  if (!requestFromApp(req)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  const employee = await getPrincipal();
  if (!employee) return NextResponse.json({ error: "Employee sign-in required." }, { status: 401 });
  if (employee.role !== "employee") return NextResponse.json({ error: "Bank employee access required." }, { status: 403 });
  return employee;
}

export async function POST(req: Request) {
  try {
    const employee = await authorize(req);
    if (employee instanceof NextResponse) return employee;
    const body = await req.json().catch(() => null);
    if (!isWalletAddress(body?.address)) {
      return NextResponse.json({ error: "Connect an Ethereum wallet in MetaMask." }, { status: 400 });
    }
    const address = getAddress(body.address);
    if (address === getTreasuryWallet()) {
      return NextResponse.json({ error: "Select your employee account. The admin treasury is a separate wallet." }, { status: 400 });
    }
    if (employee.wallet && employee.wallet !== address) {
      return NextResponse.json({ error: "This employee is already linked to another wallet." }, { status: 409 });
    }
    const until = Date.now() + 5 * 60_000;
    const message = [
      "Link an employee wallet to BloodBoard",
      "Site: " + req.headers.get("origin"),
      "Employee: " + employee.name,
      "Bank: " + employee.bank.id,
      "Wallet: " + address,
      "Chain ID: 7794095 (Arkiv Rabdi)",
      "Nonce: " + randomUUID(),
      "Expires: " + new Date(until).toISOString(),
    ].join("\n");
    const challenge = sealWalletProof("employee-wallet", {
      employee: employee.name, bankId: employee.bank.id, address, until, message,
    } satisfies WalletChallenge);
    return NextResponse.json({ message, challenge }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("Employee wallet challenge failed");
    return NextResponse.json({ error: "Could not prepare wallet verification." }, { status: 503 });
  }
}

export async function PUT(req: Request) {
  try {
    const employee = await authorize(req);
    if (employee instanceof NextResponse) return employee;
    const body = await req.json().catch(() => null);
    const challenge = openWalletProof<WalletChallenge>("employee-wallet", body?.challenge);
    if (!challenge || challenge.until <= Date.now() || challenge.employee !== employee.name ||
        challenge.bankId !== employee.bank.id || challenge.address === getTreasuryWallet() ||
        typeof body?.signature !== "string" || !/^0x[0-9a-f]{130}$/i.test(body.signature)) {
      return NextResponse.json({ error: "Wallet verification expired or is invalid. Connect again." }, { status: 400 });
    }
    const verified = await verifyMessage({
      address: challenge.address, message: challenge.message, signature: body.signature as Hex,
    }).catch(() => false);
    if (!verified) return NextResponse.json({ error: "The signed wallet does not match the connected address." }, { status: 403 });
    if (!await linkEmployeeWallet(employee.name, employee.bank.id, challenge.address)) {
      return NextResponse.json({ error: "This employee is already linked to another wallet." }, { status: 409 });
    }
    return NextResponse.json({ wallet: challenge.address });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return NextResponse.json({ error: "This wallet is already linked to another employee." }, { status: 409 });
    }
    console.error("Employee wallet verification failed");
    return NextResponse.json({ error: "Could not verify the employee wallet." }, { status: 503 });
  }
}

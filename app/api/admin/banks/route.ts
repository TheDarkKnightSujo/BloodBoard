import { NextResponse } from "next/server";
import { getAddress } from "viem";
import { addBank } from "@/lib/bank-store";
import { getTreasuryWallet, isWalletAddress } from "@/lib/banks";
import { paymentsAddress } from "@/lib/payments";
import { authorizeAdmin } from "../authorize";

function field(body: Record<string, unknown> | null, key: string) {
  const value = body?.[key];
  return typeof value === "string" ? value.trim() : "";
}

export async function POST(req: Request) {
  try {
    const admin = await authorizeAdmin(req);
    if (admin instanceof NextResponse) return admin;
    const body = await req.json().catch(() => null);
    const name = field(body, "name");
    const area = field(body, "area");
    const contact = field(body, "contact");
    const hours = field(body, "hours");
    const walletInput = field(body, "receivingWallet");

    if (!name || name.length > 120 || !area || area.length > 100 ||
        !hours || hours.length > 160 || !/^\+[1-9]\d{7,14}$/.test(contact)) {
      return NextResponse.json({ error: "Enter a bank name, area, opening hours, and phone number with country code." }, { status: 400 });
    }
    if ((walletInput || paymentsAddress()) && !isWalletAddress(walletInput)) {
      return NextResponse.json({ error: "Enter the blood bank’s public wallet address for reservation payouts." }, { status: 400 });
    }
    const receivingWallet = walletInput ? getAddress(walletInput) : undefined;
    if (receivingWallet && receivingWallet === getTreasuryWallet()) {
      return NextResponse.json({ error: "Use the blood bank’s wallet for payouts. The BloodBoard treasury receives listing fees." }, { status: 400 });
    }
    const bank = await addBank({ name, area, contact, hours, receivingWallet }, admin.name);
    if (!bank) {
      return NextResponse.json({ error: "A blood bank with that name, area, and phone number already exists." }, { status: 409 });
    }
    return NextResponse.json({ bank }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Blood bank creation failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ error: "The blood bank directory is unavailable." }, { status: 503 });
  }
}

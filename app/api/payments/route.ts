import { NextResponse } from "next/server";
import { formatEther, getAddress } from "viem";
import { isWalletAddress } from "@/lib/banks";
import {
  bankHash, getListing, getPaymentTerms, isHash, PaymentConflict, paymentReceipt, paymentsAddress,
  prepareActivation, prepareDecision, prepareRefund, prepareReservation,
} from "@/lib/payments";
import { recordPaymentLogs, refreshPaymentHistory, reservationHistory } from "@/lib/payments-index";
import { findBankDrafts } from "@/lib/payments-store";
import { getPrincipal, requestFromApp } from "@/lib/staff";
import { unixSeconds } from "@/lib/inventory";

const headers = { "Cache-Control": "no-store" };

function failure(error: unknown) {
  if (error instanceof PaymentConflict) return NextResponse.json({ error: error.message }, { status: 409, headers });
  console.error("BloodBoard payment request failed", error instanceof Error ? error.name : "unknown");
  return NextResponse.json({ error: "Payments are temporarily unavailable." }, { status: 503, headers });
}

export async function GET(req: Request) {
  try {
    const address = paymentsAddress();
    if (!address) return NextResponse.json({ enabled: false }, { headers });
    const params = new URL(req.url).searchParams;
    const buyer = params.get("buyer");
    if (buyer) {
      if (!isWalletAddress(buyer)) return NextResponse.json({ error: "Invalid buyer wallet." }, { status: 400, headers });
      const complete = await refreshPaymentHistory(address);
      return NextResponse.json({
        enabled: true, historyDelayed: !complete, reservations: await reservationHistory({ buyer: getAddress(buyer) }),
      }, { headers });
    }
    const staff = await getPrincipal();
    if (!staff || staff.role !== "employee") return NextResponse.json({ error: "Employee sign-in required." }, { status: 403, headers });
    const complete = await refreshPaymentHistory(address);
    const [drafts, terms, reservations] = await Promise.all([
      findBankDrafts(staff.bank.id), getPaymentTerms(), reservationHistory({ bank: bankHash(staff.bank.id) }),
    ]);
    const slots = [...new Set(drafts.map((draft) => draft.slot))];
    const listings = new Map(await Promise.all(slots.map(async (slot) => [slot, await getListing(slot)] as const)));
    const newest = new Map([...drafts].reverse().map((draft) => [draft.slot, draft.entity]));
    const now = unixSeconds();
    return NextResponse.json({
      enabled: true, listingFee: formatEther(terms.listingFee), paused: terms.paused, historyDelayed: !complete, reservations,
      drafts: drafts.map((draft) => {
        const active = listings.get(draft.slot);
        const visible = !!active && active.entity === draft.entity && active.expiresAt > BigInt(now);
        return {
          ...draft, visible,
          canActivate: !draft.activationTx && newest.get(draft.slot) === draft.entity &&
            draft.expiresAt > now && draft.owner.toLowerCase() === staff.wallet?.toLowerCase(),
        };
      }),
    }, { headers });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(req: Request) {
  if (!requestFromApp(req)) return NextResponse.json({ error: "Invalid origin." }, { status: 403, headers });
  try {
    const body = await req.json().catch(() => null);
    if (body?.action === "reserve" && isWalletAddress(body.buyer) && isHash(body.slot) &&
        isHash(body.entity) && Number.isInteger(body.units) && body.units > 0 && body.units <= 2_147_483_647) {
      return NextResponse.json(await prepareReservation(getAddress(body.buyer), body.slot, body.entity, body.units), { headers });
    }
    if (body?.action === "refund" && isWalletAddress(body.buyer) && isHash(body.id)) {
      return NextResponse.json({ transaction: await prepareRefund(getAddress(body.buyer), body.id) }, { headers });
    }
    const staff = await getPrincipal();
    if (!staff || staff.role !== "employee" || !staff.wallet) {
      return NextResponse.json({ error: "Sign in and connect your employee wallet." }, { status: 403, headers });
    }
    if (body?.action === "activate" && isHash(body.entity)) {
      return NextResponse.json({ transaction: await prepareActivation(staff.bank, staff.wallet, body.entity) }, { headers });
    }
    if ((body?.action === "accept" || body?.action === "decline" || body?.action === "close") && isHash(body.id)) {
      const action = body.action === "accept" ? 0 : body.action === "decline" ? 1 : 2;
      return NextResponse.json({ transaction: await prepareDecision(staff.bank, staff.wallet, body.id, action) }, { headers });
    }
    return NextResponse.json({ error: "Invalid payment request." }, { status: 400, headers });
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(req: Request) {
  if (!requestFromApp(req)) return NextResponse.json({ error: "Invalid origin." }, { status: 403, headers });
  try {
    const body = await req.json().catch(() => null);
    const address = paymentsAddress();
    if (!address || !isHash(body?.hash)) return NextResponse.json({ error: "Invalid payment transaction." }, { status: 400, headers });
    const logs = await paymentReceipt(body.hash);
    if (!logs) return NextResponse.json({ status: "pending" }, { status: 202, headers });
    await recordPaymentLogs(address, logs);
    return NextResponse.json({ status: "confirmed", events: logs.map(({ eventName }) => eventName) }, { headers });
  } catch (error) {
    return failure(error);
  }
}

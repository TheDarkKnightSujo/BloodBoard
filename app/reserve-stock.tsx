"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { formatDate, type PublicStockItem } from "@/lib/inventory";
import { connectMetaMask, walletError } from "./bank/metamask";
import { confirmPayment, paymentRequest, sendPayment, type UnsignedPayment } from "./payments-client";

type Quote = {
  id: string; amount: string; deadline: number; latestHoldUntil: number;
  holdSeconds: number; transaction: UnsignedPayment;
};
const button = "rounded-lg border border-rose-200 px-3 py-1.5 text-sm font-semibold text-rose-800 disabled:opacity-50";

export function ReserveStock({ item, changed }: { item: PublicStockItem; changed: () => void }) {
  const [open, setOpen] = useState(false);
  const [units, setUnits] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [hash, setHash] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!item.reservation) return;
    setBusy(true);
    setError("");
    setQuote(null);
    try {
      const { address } = await connectMetaMask(undefined, "sepolia");
      const data = await paymentRequest<Quote>("POST", {
        action: "reserve", buyer: address, slot: item.reservation.slot, entity: item.key, units,
      });
      setQuote(data);
    } catch (error) {
      setError(walletError(error, "Could not prepare a reservation."));
    } finally {
      setBusy(false);
    }
  }

  async function pay() {
    if (!quote) return;
    setBusy(true);
    setError("");
    try {
      const txHash = hash ?? await sendPayment(quote.transaction);
      setHash(txHash);
      window.localStorage.setItem("bloodboard-reservation-buyer", quote.transaction.from);
      window.localStorage.setItem("bloodboard-reservation-pending", txHash);
      if (await confirmPayment(txHash)) {
        setConfirmed(true);
        window.localStorage.removeItem("bloodboard-reservation-pending");
        changed();
      }
    } catch (error) {
      setError(walletError(error, "Could not confirm the reservation."));
    } finally {
      setBusy(false);
    }
  }

  if (!item.reservation) return null;
  return (
    <div className="space-y-2">
      {!open && <button className={button} onClick={() => setOpen(true)}>Reserve</button>}
      {open && !quote && (
        <form onSubmit={review} className="space-y-2">
          <p className="text-sm text-slate-600">1 unit costs {item.reservation.singleUnitPrice} Sepolia ETH. Orders of 2 or more cost {item.reservation.multiUnitPrice} Sepolia ETH per unit.</p>
          <label className="block text-sm">Units
            <input className="ml-2 w-24 rounded-lg border border-slate-300 px-2 py-1" type="number" min={1} max={item.units} required
              value={units} onChange={(event) => setUnits(Number(event.target.value))} />
          </label>
          <button className={button} disabled={busy}>Review reservation</button>
        </form>
      )}
      {quote && <div className="space-y-2 rounded-lg bg-slate-50 p-3 text-sm">
        <p className="font-semibold">{item.bank.name} · {units} {item.bloodGroup} {item.component.replace("_", " ")} · {quote.amount} Sepolia ETH</p>
        <p>The hold lasts up to {quote.holdSeconds} seconds after payment, through {formatDate(quote.latestHoldUntil)} at the latest. If the bank declines or the hold expires, the amount is refundable.</p>
        {!hash && <p>Approve by {formatDate(quote.deadline)}.</p>}
        {!confirmed && <button className={button} disabled={busy} onClick={() => void pay()}>{hash ? "Check confirmation" : "Pay into escrow"}</button>}
        {!hash && <button className={button} disabled={busy} onClick={() => setQuote(null)}>Back</button>}
      </div>}
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      {hash && <p role="status" className="text-sm">
        {confirmed ? "Pending bank confirmation." : "Transaction submitted."}{" "}<Link href="/reservations" className="underline">My reservations</Link>
      </p>}
    </div>
  );
}

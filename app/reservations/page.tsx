"use client";

import { useState } from "react";
import { formatDate, unixSeconds } from "@/lib/inventory";
import { connectMetaMask, walletError } from "../bank/metamask";
import {
  confirmPayment, paymentRequest, reservationStatus, sendPayment,
  type ReservationRow, type UnsignedPayment,
} from "../payments-client";

const button = "rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold disabled:opacity-50";
const explorer = "https://sepolia.etherscan.io/tx/";

export default function ReservationsPage() {
  const [rows, setRows] = useState<ReservationRow[] | null>(null);
  const [buyer, setBuyer] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [historyDelayed, setHistoryDelayed] = useState(false);

  async function load(address: string) {
    const result = await paymentRequest<{ enabled: boolean; historyDelayed?: boolean; reservations?: ReservationRow[] }>(
      "GET", undefined, "?buyer=" + encodeURIComponent(address),
    );
    setRows(result.reservations ?? []);
    setHistoryDelayed(!!result.historyDelayed);
    setNow(unixSeconds());
    if (!result.enabled) setNotice("Paid reservations are not enabled.");
  }

  async function openWallet() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { address } = await connectMetaMask(undefined, "sepolia");
      setBuyer(address);
      const saved = window.localStorage.getItem("bloodboard-reservation-buyer");
      setPending(saved?.toLowerCase() === address.toLowerCase() ? window.localStorage.getItem("bloodboard-reservation-pending") : null);
      await load(address);
    } catch (error) {
      setError(walletError(error, "Could not load wallet reservations."));
    } finally {
      setBusy(false);
    }
  }

  async function check(hash: string) {
    if (await confirmPayment(hash)) {
      setPending(null);
      window.localStorage.removeItem("bloodboard-reservation-pending");
      setNotice("Transaction confirmed.");
      await load(buyer);
    } else {
      setNotice("Transaction submitted. Check confirmation again shortly.");
    }
  }

  async function refund(id?: string) {
    if (!buyer) return;
    setBusy(true);
    setError("");
    try {
      if (pending) {
        await check(pending);
        return;
      }
      if (!id) return;
      const result = await paymentRequest<{ transaction: UnsignedPayment }>("POST", { action: "refund", buyer, id });
      const hash = await sendPayment(result.transaction);
      window.localStorage.setItem("bloodboard-reservation-buyer", buyer);
      window.localStorage.setItem("bloodboard-reservation-pending", hash);
      setPending(hash);
      await check(hash);
    } catch (error) {
      setError(walletError(error, "Could not confirm this transaction."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <header className="space-y-2">
        <h1 className="text-xl font-bold">My reservations</h1>
        <p className="text-sm text-slate-600">Connect the MetaMask account used to pay for your reservation.</p>
        <button className={button} disabled={busy} onClick={() => void openWallet()}>{buyer ? "Refresh wallet reservations" : "Connect MetaMask"}</button>
      </header>
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {pending && <div className="flex flex-wrap gap-2">
        <a href={explorer + pending} className="text-sm underline" target="_blank" rel="noreferrer">View submitted transaction</a>
        <button className={button} disabled={busy} onClick={() => void refund()}>Check confirmation</button>
      </div>}
      {historyDelayed && <p role="status" className="text-sm text-slate-600">Reservation history is catching up. Refresh to check for recent reservations.</p>}
      {!historyDelayed && rows?.length === 0 && <p className="text-sm text-slate-600">No confirmed reservations for this wallet.</p>}
      {rows?.map((row) => (
        <article key={row.id} className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4">
          <h2 className="font-bold">{row.bank} · {row.bloodGroup} {row.component?.replace("_", " ")}</h2>
          <p className="text-sm">{row.units} units · {row.amount} Sepolia ETH</p>
          <p className="text-sm font-semibold">{reservationStatus(row.status, row.deadline, now)}</p>
          <p className="text-sm text-slate-600">Hold deadline {formatDate(row.deadline)}</p>
          <div className="flex flex-wrap items-center gap-2">
            <a href={explorer + row.openTx} className="text-sm underline" target="_blank" rel="noreferrer">Escrow payment</a>
            {row.settlementTx && <a href={explorer + row.settlementTx} className="text-sm underline" target="_blank" rel="noreferrer">Settlement</a>}
            {row.status === 1 && row.deadline <= now && <button className={button} disabled={busy || !!pending} onClick={() => void refund(row.id)}>Claim refund</button>}
          </div>
        </article>
      ))}
    </div>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import { formatDate, unixSeconds } from "@/lib/inventory";
import { walletError } from "./metamask";
import {
  confirmPayment, paymentRequest, reservationStatus, sendPayment,
  type ReservationRow, type UnsignedPayment,
} from "../payments-client";

type Draft = {
  entity: string; slot: string; owner: string; bloodGroup: string; component: string;
  units: number; draftTx: string; activationTx: string | null; visible: boolean; canActivate: boolean;
};
type Panel = { enabled: boolean; listingFee: string; paused: boolean; historyDelayed: boolean; drafts: Draft[]; reservations: ReservationRow[] };
const button = "rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-semibold disabled:opacity-50";

export function BankPayments({ refreshKey, wallet }: { refreshKey: number; wallet: string | null }) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [now, setNow] = useState(0);
  const storageKey = "bloodboard-bank-payment-" + wallet?.toLowerCase();

  const load = useCallback(async () => {
    const data = await paymentRequest<Panel>("GET");
    setPanel(data);
    setNow(unixSeconds());
    setLoadError("");
  }, []);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try { await load(); } catch (error) {
        if (active) setLoadError(walletError(error, "Could not load listing and reservation payments."));
      } finally {
        if (active) timer = setTimeout(refresh, 15_000);
      }
    }
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [load, refreshKey]);

  useEffect(() => {
    const saved = window.sessionStorage.getItem(storageKey);
    if (saved) {
      const timer = setTimeout(() => setPending(saved), 0);
      return () => clearTimeout(timer);
    }
  }, [storageKey]);

  async function confirm(hash: string) {
    setStatus("Waiting for Sepolia confirmation…");
    if (!await confirmPayment(hash)) {
      setStatus("Transaction submitted. Check confirmation before making another payment.");
      return;
    }
    setPending(null);
    window.sessionStorage.removeItem(storageKey);
    setStatus("Transaction confirmed.");
    await load();
  }

  async function run(body?: object) {
    setBusy(true);
    setError("");
    try {
      if (pending) {
        await confirm(pending);
        return;
      }
      const { transaction } = await paymentRequest<{ transaction: UnsignedPayment }>("POST", body);
      const hash = await sendPayment(transaction);
      window.sessionStorage.setItem(storageKey, hash);
      setPending(hash);
      await confirm(hash);
    } catch (error) {
      setStatus("");
      setError(walletError(error, "Could not confirm the transaction."));
    } finally {
      setBusy(false);
    }
  }

  function clearPending() {
    window.sessionStorage.removeItem(storageKey);
    setPending(null);
    setStatus("");
    void load().catch((error) => setError(walletError(error, "Could not refresh payments.")));
  }

  if (!panel?.enabled && !error && !loadError) return null;
  const canWrite = !!wallet && !busy && !pending;
  const tx = (hash: string, label: string, arkiv = false) => <a className="text-sm underline" href={(arkiv ? "https://rabdi.explorer.arkiv.network/tx/" : "https://sepolia.etherscan.io/tx/") + hash} target="_blank" rel="noreferrer">{label}</a>;

  return (
    <div className="space-y-4">
      <section className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5">
        <h2 className="font-bold">Listing activation</h2>
        {panel?.enabled && <p className="text-sm text-slate-600">Listing fee {panel.listingFee} Sepolia ETH per activation.{panel.paused ? " Checkout is paused." : ""}</p>}
        {loadError && <p role="alert" className="text-sm text-rose-800">{loadError}</p>}
        {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
        {status && <p role="status" className="text-sm text-slate-700">{status}</p>}
        {pending && <div className="flex flex-wrap gap-2">
          {tx(pending, "View submitted transaction")}
          <button className={button} disabled={busy} onClick={() => void run()}>Check confirmation</button>
          <button className={button} disabled={busy} onClick={clearPending}>Clear after checking explorer</button>
        </div>}
        {panel?.drafts.length === 0 && <p className="text-sm text-slate-600">Publish stock to create a listing draft.</p>}
        {panel?.drafts.map((draft) => (
          <div key={draft.entity} className="space-y-2 border-t border-slate-200 pt-3">
            <p className="font-medium">{draft.bloodGroup} · {draft.component.replace("_", " ")} · {draft.units} units</p>
            <p className="text-sm text-slate-600">{draft.visible ? "Active" : draft.activationTx ? "Closed, expired, or replaced" : draft.canActivate ? "Awaiting listing fee" : "Draft"}</p>
            <div className="flex flex-wrap items-center gap-2">
              {tx(draft.draftTx, "Arkiv draft", true)}
              {draft.activationTx && tx(draft.activationTx, "Activation")}
              {draft.canActivate && !panel.paused && <button className={button} disabled={!canWrite} onClick={() => void run({ action: "activate", entity: draft.entity })}>Pay {panel.listingFee} Sepolia ETH and activate</button>}
              {draft.visible && <button className={button} disabled={!canWrite} onClick={() => void run({ action: "close", id: draft.slot })}>Close listing</button>}
            </div>
          </div>
        ))}
      </section>

      {panel?.enabled && <section className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5">
        <h2 className="font-bold">Bank reservations</h2>
        {panel.historyDelayed && <p role="status" className="text-sm text-slate-600">Reservation history is catching up. Recent reservations may appear on the next refresh.</p>}
        {!panel.historyDelayed && panel.reservations.length === 0 && <p className="text-sm text-slate-600">No reservations for this bank.</p>}
        {panel.reservations.map((record) => (
          <div key={record.id} className="space-y-2 border-t border-slate-200 pt-3">
            <p className="font-medium">{record.bloodGroup} {record.component?.replace("_", " ")} · {record.units} units · {record.amount} Sepolia ETH</p>
            <p className="text-sm">{reservationStatus(record.status, record.deadline, now)}</p>
            <p className="text-sm text-slate-600">Hold deadline {formatDate(record.deadline)}</p>
            <div className="flex flex-wrap items-center gap-2">
              {tx(record.openTx, "Escrow payment")}
              {record.settlementTx && tx(record.settlementTx, "Settlement")}
              {record.status === 1 && record.deadline > now && <button className={button} disabled={!canWrite} onClick={() => void run({ action: "accept", id: record.id })}>Accept and pay bank</button>}
              {record.status === 1 && <button className={button} disabled={!canWrite} onClick={() => void run({ action: "decline", id: record.id })}>Decline and refund</button>}
            </div>
          </div>
        ))}
      </section>}
    </div>
  );
}

"use client";

import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { stringToHex } from "viem";
import {
  BLOOD_GROUPS, COMPONENTS, COMPONENT_LABELS, formatDate, stockDateError,
  type BloodGroup, type Component, type StockItem,
} from "@/lib/inventory";
import { assertSelectedWallet, connectMetaMask, walletError } from "./metamask";
import { BankPayments } from "./payment-panel";

const inputStyle = "mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2";
const primaryButton = "rounded-xl bg-rose-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50";
const secondaryButton = "rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold disabled:opacity-50";

type ChangeFields = { action: "publish" | "withdraw"; bloodGroup: BloodGroup; component: Component; expectedKey: string | null; units?: number; collectedAt?: number; expiresAt?: number };
type PendingStock = { ticket: string; hash: string; fields: ChangeFields };

function localDateInput(seconds: number) {
  const date = new Date(seconds * 1000);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 19);
}

export function BankPortal({ bankName, items, wallet, paid }: {
  bankName: string; items: StockItem[] | null; wallet: string | null; paid: boolean;
}) {
  const router = useRouter();
  const [refreshing, startTransition] = useTransition();
  const [posting, setPosting] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState<PendingStock | null>(null);
  const [paymentRefresh, setPaymentRefresh] = useState(0);
  const [bloodGroup, setBloodGroup] = useState<BloodGroup>("B-");
  const [component, setComponent] = useState<Component>("platelets");
  const [units, setUnits] = useState("");
  const [collection, setCollection] = useState("");
  const [expiry, setExpiry] = useState("");
  const [expectedKey, setExpectedKey] = useState<string | null>(
    () => items?.find((item) => item.bloodGroup === "B-" && item.component === "platelets")?.key ?? null,
  );
  const lastRequest = useRef<{ fields: string; id: string } | null>(null);
  const current = items?.find((item) => item.bloodGroup === bloodGroup && item.component === component);
  const staleDraft = (current?.key ?? null) !== expectedKey;
  const busy = posting || refreshing;
  const storageKey = "bloodboard-pending-stock-" + wallet?.toLowerCase();

  useEffect(() => {
    const saved = window.sessionStorage.getItem(storageKey);
    if (saved) {
      const timer = setTimeout(() => {
        try { setPending(JSON.parse(saved)); } catch { window.sessionStorage.removeItem(storageKey); }
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [storageKey]);

  function refresh() {
    startTransition(() => router.refresh());
  }

  function loadSlot(group: BloodGroup, part: Component) {
    setBloodGroup(group);
    setComponent(part);
    const item = items?.find((stock) => stock.bloodGroup === group && stock.component === part);
    setExpectedKey(item?.key ?? null);
    setUnits(item ? String(item.units) : "");
    setCollection(item ? localDateInput(item.collectedAt) : "");
    setExpiry(item ? localDateInput(item.expiresAt) : "");
  }

  async function linkWallet() {
    setPosting(true);
    setError("");
    try {
      const { provider, address } = await connectMetaMask();
      const challenge = await fetch("/api/staff/wallet", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address }),
      });
      const data = await challenge.json();
      if (!challenge.ok) throw new Error(data.error ?? "Could not prepare wallet verification.");
      await assertSelectedWallet(provider, address);
      const signature = await provider.request({ method: "personal_sign", params: [stringToHex(data.message), address] });
      const verified = await fetch("/api/staff/wallet", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ challenge: data.challenge, signature }),
      });
      if (!verified.ok) throw new Error((await verified.json()).error ?? "Could not link the wallet.");
      setStatus("Employee wallet linked.");
      refresh();
    } catch (error) {
      setError(walletError(error, "Could not connect MetaMask."));
    } finally {
      setPosting(false);
    }
  }

  function completed(fields: ChangeFields, key: string | null) {
    setPending(null);
    window.sessionStorage.removeItem(storageKey);
    setStatus(fields.action === "withdraw" ? "Stock withdrawn." : paid ? "Stock draft recorded. Pay the listing fee below to activate it." : "Stock published.");
    setPaymentRefresh((value) => value + 1);
    if (fields.bloodGroup === bloodGroup && fields.component === component) {
      setExpectedKey(key);
      if (fields.action === "withdraw") {
        setUnits("");
        setCollection("");
        setExpiry("");
      }
    }
    lastRequest.current = null;
    refresh();
  }

  async function checkConfirmation(submitted: PendingStock) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const response = await fetch("/api/post-stock", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hash: submitted.hash, ticket: submitted.ticket }),
      });
      const data = await response.json();
      if (response.status === 202) {
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        continue;
      }
      if (!response.ok) {
        if (response.status === 409 || response.status === 400) {
          setPending(null);
          window.sessionStorage.removeItem(storageKey);
          refresh();
        }
        throw new Error(data.error ?? "Could not confirm the transaction.");
      }
      completed(submitted.fields, data.key);
      return;
    }
    setStatus("Transaction sent. Check its confirmation before changing stock again.");
  }

  async function submit(fields: ChangeFields) {
    if (!wallet || pending) return;
    const fingerprint = JSON.stringify(fields);
    if (lastRequest.current?.fields !== fingerprint) {
      lastRequest.current = { fields: fingerprint, id: crypto.randomUUID() };
    }
    setPosting(true);
    setStatus("");
    setError("");
    try {
      const { provider } = await connectMetaMask(wallet);
      const response = await fetch("/api/post-stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fields, operationId: lastRequest.current.id }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409 || response.status === 401) refresh();
        throw new Error(result.error ?? "The stock change could not be prepared.");
      }
      if (result.status === "confirmed") {
        completed(fields, result.key);
        return;
      }
      await assertSelectedWallet(provider, wallet);
      setStatus("Approve this stock transaction in MetaMask.");
      const hash = await provider.request({ method: "eth_sendTransaction", params: [result.transaction] });
      if (typeof hash !== "string" || !/^0x[0-9a-f]{64}$/i.test(hash)) throw new Error("MetaMask did not return a transaction hash.");
      const submitted = { hash, ticket: result.ticket, fields };
      setPending(submitted);
      window.sessionStorage.setItem(storageKey, JSON.stringify(submitted));
      setStatus("Waiting for Rabdi confirmation…");
      await checkConfirmation(submitted);
    } catch (error) {
      setStatus("");
      setError(walletError(error, "Could not confirm the change."));
    } finally {
      setPosting(false);
    }
  }

  async function retryConfirmation() {
    if (!pending) return;
    setPosting(true);
    setError("");
    try {
      await checkConfirmation(pending);
    } catch (error) {
      setError(walletError(error, "Could not confirm the transaction."));
    } finally {
      setPosting(false);
    }
  }

  function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const collectedAt = Math.floor(new Date(collection).getTime() / 1000);
    const expiresAt = Math.floor(new Date(expiry).getTime() / 1000);
    setStatus("");
    const dateError = stockDateError(collectedAt, expiresAt);
    if (dateError) {
      setError(dateError);
      return;
    }
    void submit({ action: "publish", bloodGroup, component, expectedKey, units: Number(units), collectedAt, expiresAt });
  }

  async function signOut() {
    setPosting(true);
    setError("");
    try {
      const response = await fetch("/api/staff/session", { method: "DELETE" });
      if (!response.ok) throw new Error("Sign-out failed");
      refresh();
    } catch {
      setError("Could not sign out. Try again.");
    } finally {
      setPosting(false);
    }
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">{bankName}</h1>
          <p className="text-sm text-slate-600">Bank staff portal</p>
        </div>
        <button disabled={busy} onClick={signOut} className={secondaryButton}>Sign out</button>
      </header>

      <section className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="font-semibold">Employee wallet · Arkiv Rabdi</h2>
        {wallet ? (
          <p className="break-all font-mono text-sm">{wallet}</p>
        ) : (
          <>
            <p className="text-sm text-slate-600">Select your employee account in MetaMask, then connect and sign the linking message.</p>
            <button type="button" onClick={linkWallet} disabled={busy} className={primaryButton}>Connect MetaMask</button>
          </>
        )}
        {pending && (
          <div className="flex flex-wrap items-center gap-3">
            <a className="text-sm underline" href={"https://rabdi.explorer.arkiv.network/tx/" + pending.hash} target="_blank" rel="noreferrer">View transaction</a>
            <button type="button" onClick={retryConfirmation} disabled={busy} className={secondaryButton}>Check confirmation</button>
          </div>
        )}
        {status && <p role="status" className="text-sm text-emerald-800">{status}</p>}
        {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      </section>

      <form onSubmit={publish} className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5">
        <h2 className="font-bold">{paid ? "Publish a stock draft" : "Publish or update stock"}</h2>
        {paid && <p className="text-sm text-slate-600">Enter units currently on hand, including held units and excluding stock already committed by accepted reservations.</p>}
        <fieldset disabled={busy || !wallet || !items || pending !== null} className="space-y-4 disabled:opacity-60">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm font-medium">
              Blood group
              <select value={bloodGroup} onChange={(event) => loadSlot(event.target.value as BloodGroup, component)} className={inputStyle}>
                {BLOOD_GROUPS.map((group) => <option key={group}>{group}</option>)}
              </select>
            </label>
            <label className="text-sm font-medium">
              Component
              <select value={component} onChange={(event) => loadSlot(bloodGroup, event.target.value as Component)} className={inputStyle}>
                {COMPONENTS.map((part) => <option key={part} value={part}>{COMPONENT_LABELS[part]}</option>)}
              </select>
            </label>
          </div>
          <label className="block text-sm font-medium">
            Units available
            <input type="number" min="1" max="2147483647" step="1" required value={units} onChange={(event) => setUnits(event.target.value)} className={inputStyle} />
          </label>
          <label className="block text-sm font-medium">
            Collection time (local device time)
            <input type="datetime-local" step="1" required value={collection} aria-describedby="stock-collection-time"
              onChange={(event) => { setCollection(event.target.value); setError(""); }} className={inputStyle} />
            <span id="stock-collection-time" className="mt-1 block text-xs text-slate-600">Enter when the stock was actually collected. Future collection times are invalid.</span>
          </label>
          <label className="block text-sm font-medium">
            Expiry from bank records (local device time)
            <input type="datetime-local" step="1" required value={expiry}
              onChange={(event) => { setExpiry(event.target.value); setError(""); }} className={inputStyle} />
          </label>
          <button className={primaryButton} type="submit" disabled={!paid && staleDraft}>
            {posting ? "Submitting…" : paid ? "Publish stock draft" : current ? "Update and confirm stock" : "Publish stock"}
          </button>
          {!paid && staleDraft && (
            <button type="button" onClick={() => loadSlot(bloodGroup, component)} className={secondaryButton}>
              Load latest listing before editing
            </button>
          )}
        </fieldset>
      </form>

      {paid ? <BankPayments refreshKey={paymentRefresh} wallet={wallet} /> : <section className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-bold">Your stock listings</h2>
          <button onClick={refresh} disabled={busy} className={secondaryButton}>{refreshing ? "Refreshing…" : "Refresh"}</button>
        </div>
        {!items && <p role="alert" className="text-sm text-rose-800">Stock records are unavailable. Refresh to try again.</p>}
        {items?.length === 0 && <p className="text-sm text-slate-600">No current stock listings.</p>}
        {items?.map((item) => (
          <div key={item.key} className="space-y-2 border-t border-slate-200 pt-3">
            <p className="font-semibold">{item.bloodGroup} · {COMPONENT_LABELS[item.component]} · {item.units} units</p>
            <p className="text-sm text-slate-600">Last confirmed {formatDate(item.confirmedAt)}</p>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => loadSlot(item.bloodGroup, item.component)} disabled={busy} className={secondaryButton}>Edit stock</button>
              <button
                onClick={() => submit({ action: "withdraw", bloodGroup: item.bloodGroup, component: item.component, expectedKey: item.key })}
                disabled={busy || pending !== null}
                className={secondaryButton}
              >
                Mark depleted or withdraw
              </button>
            </div>
          </div>
        ))}
      </section>}
    </div>
  );
}

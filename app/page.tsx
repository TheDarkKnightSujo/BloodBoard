"use client";

import { useEffect, useState } from "react";
import { ReserveStock } from "./reserve-stock";
import {
  BLOOD_GROUPS, COMPONENTS, COMPONENT_LABELS, formatDate, unixSeconds,
  type PublicStockItem,
} from "@/lib/inventory";

type StockResponse = { items: PublicStockItem[]; areas: string[] };
const filterStyle = "mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm";

export default function SearchPage() {
  const [group, setGroup] = useState("All");
  const [area, setArea] = useState("All");
  const [component, setComponent] = useState("All");
  const [areas, setAreas] = useState<string[]>([]);
  const [snapshot, setSnapshot] = useState<{ query: string; items: PublicStockItem[] } | null>(null);
  const [failedQuery, setFailedQuery] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [now, setNow] = useState<number | null>(null);
  const query = new URLSearchParams({ group, area, component }).toString();

  useEffect(() => {
    let active = true;
    let request: AbortController | undefined;

    async function load() {
      request?.abort();
      const current = new AbortController();
      request = current;
      try {
        const response = await fetch("/api/stock?" + query, { signal: current.signal, cache: "no-store" });
        if (!response.ok) throw new Error("Stock unavailable");
        const data: StockResponse = await response.json();
        if (!active || current.signal.aborted) return;
        setAreas(data.areas);
        setSnapshot({ query, items: data.items });
        setFailedQuery(null);
        setNow(unixSeconds());
      } catch {
        if (!active || current.signal.aborted) return;
        setFailedQuery(query);
        setSnapshot(null);
      }
    }

    void load();
    const interval = setInterval(load, 10_000);
    return () => {
      active = false;
      request?.abort();
      clearInterval(interval);
    };
  }, [query, refresh]);

  useEffect(() => {
    const timer = setInterval(() => setNow(unixSeconds()), 1000);
    return () => clearInterval(timer);
  }, []);

  const error = failedQuery === query;
  const items = snapshot?.query === query && now !== null
    ? snapshot.items.filter((item) => item.availableUntil > now)
    : null;

  return (
    <div className="space-y-5">
      <header className="rounded-3xl border border-rose-200 bg-rose-50 p-5">
        <h1 className="text-lg font-bold">Find blood and platelet stock</h1>
        <p className="mt-1 text-sm text-slate-700">Call the blood bank to confirm availability before travelling.</p>
      </header>

      <section aria-label="Stock filters" className="grid gap-3 rounded-3xl border border-slate-200 bg-white p-4 sm:grid-cols-3">
        <label className="text-sm font-medium">
          Blood group
          <select value={group} onChange={(event) => setGroup(event.target.value)} className={filterStyle}>
            <option value="All">All groups</option>
            {BLOOD_GROUPS.map((value) => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">
          Component
          <select value={component} onChange={(event) => setComponent(event.target.value)} className={filterStyle}>
            <option value="All">All components</option>
            {COMPONENTS.map((part) => <option key={part} value={part}>{COMPONENT_LABELS[part]}</option>)}
          </select>
        </label>
        <label className="text-sm font-medium">
          Area
          <select value={area} onChange={(event) => setArea(event.target.value)} className={filterStyle}>
            <option value="All">All areas</option>
            {areas.map((value) => <option key={value}>{value}</option>)}
          </select>
        </label>
      </section>

      <section aria-label="Stock results" className="space-y-3">
        {error && (
          <div role="alert" className="rounded-2xl border border-rose-200 bg-white p-4">
            <p className="text-sm text-rose-800">Live stock is currently unavailable.</p>
            <button className="mt-2 text-sm font-semibold text-rose-800 underline" onClick={() => setRefresh((value) => value + 1)}>Try again</button>
          </div>
        )}
        {!error && items === null && <p role="status" className="text-sm text-slate-600">Checking live stock…</p>}
        {items?.length === 0 && (
          <p role="status" className="text-sm text-slate-600">
            {areas.length === 0 ? "No blood banks are enrolled yet." : "No recently confirmed stock matches these filters."}
          </p>
        )}
        {items?.map((item) => (
          <article key={item.key} className="space-y-2 rounded-3xl border border-slate-200 bg-white p-5">
            <h2 className="font-bold">{item.bloodGroup} · {COMPONENT_LABELS[item.component]} · {item.units} units</h2>
            <p className="text-sm">{item.bank.name} · {item.bank.area}</p>
            <p className="text-sm text-slate-600">{item.bank.hours}</p>
            <p className="text-sm text-slate-600">Last confirmed {formatDate(item.confirmedAt)}</p>
            <a className="inline-block rounded-xl bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800" href={"tel:" + item.bank.contact}>
              Call {item.bank.contact}
            </a>
            {item.reservation && <ReserveStock item={item} changed={() => setRefresh((value) => value + 1)} />}
          </article>
        ))}
      </section>
    </div>
  );
}

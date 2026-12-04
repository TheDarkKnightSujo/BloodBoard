"use client";

import { useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { Bank } from "@/lib/banks";
import type { EmployeeSummary } from "@/lib/employee-store";

const inputStyle = "mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2";
const secondaryButton = "rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold disabled:opacity-50";
const primaryButton = "rounded-xl bg-rose-700 px-4 py-2.5 text-sm font-semibold text-white";

export function EmployeeAdmin({ banks, employees, treasury, requiresPayout }: {
  banks: Bank[] | null; employees: EmployeeSummary[] | null; treasury: string | null; requiresPayout: boolean;
}) {
  const router = useRouter();
  const [working, setWorking] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [bankId, setBankId] = useState("");
  const [issuedCode, setIssuedCode] = useState<{ name: string; code: string } | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const codeField = useRef<HTMLTextAreaElement>(null);
  const busy = working || refreshing;
  const activeEmployees = employees?.filter((employee) => !employee.disabledAt) ?? [];
  const removedEmployees = employees?.filter((employee) => employee.disabledAt) ?? [];

  async function createBank(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setWorking(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/banks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Could not add the blood bank.");
        return;
      }
      setBankId(data.bank.id);
      setNotice(data.bank.name + " was added and selected for employee assignment.");
      form.reset();
      startTransition(() => router.refresh());
    } catch {
      setError("Could not confirm the bank was added. Refresh the list before trying again.");
    } finally {
      setWorking(false);
    }
  }

  async function createEmployee(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setWorking(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/employees", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: fields.get("name"), bankId: fields.get("bankId") }),
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? "Could not create the employee.");
        return;
      }
      setCopyStatus("");
      setIssuedCode({ name: data.name, code: data.code });
      setBankId("");
      form.reset();
      startTransition(() => router.refresh());
    } catch {
      setError("Could not confirm account creation. Refresh the employee list before trying again.");
    } finally {
      setWorking(false);
    }
  }

  async function copyCode() {
    if (!issuedCode) return;
    try {
      await navigator.clipboard.writeText(issuedCode.code);
      setCopyStatus("Code copied.");
    } catch {
      codeField.current?.focus();
      codeField.current?.select();
      setCopyStatus("Clipboard access is unavailable. Copy the selected code manually.");
    }
  }

  async function removeEmployee(name: string) {
    if (!window.confirm("Remove " + name + "? This revokes their access to the bank portal.")) return;
    setWorking(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/employees", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        const data = await response.json();
        setError(data.error ?? "Could not remove the employee.");
      } else {
        setIssuedCode((current) => current?.name === name ? null : current);
        setNotice(name + " was removed and their access was revoked.");
      }
      startTransition(() => router.refresh());
    } catch {
      setError("Could not confirm the removal. Refresh the employee list.");
    } finally {
      setWorking(false);
    }
  }

  async function signOut() {
    setWorking(true);
    setError("");
    try {
      const response = await fetch("/api/staff/session", { method: "DELETE" });
      if (!response.ok) throw new Error("Sign-out failed");
      setIssuedCode(null);
      startTransition(() => router.refresh());
    } catch {
      setError("Could not sign out. Try again.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Blood bank administration</h1>
        <button onClick={signOut} disabled={busy} className={secondaryButton}>Sign out</button>
      </header>
      {treasury && (
        <section className="rounded-2xl border border-slate-200 bg-white p-4 text-sm">
          <h2 className="font-semibold">Admin treasury wallet</h2>
          <p className="break-all font-mono">{treasury}</p>
        </section>
      )}
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
      {issuedCode && (
        <section aria-label="New employee credentials" className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
          <p className="font-semibold">Access code for {issuedCode.name}</p>
          <p className="text-sm">Copy this code and share it privately. It appears here once.</p>
          <textarea ref={codeField} readOnly value={issuedCode.code} aria-label="New employee access code" rows={2} className="w-full rounded-lg bg-white p-2 font-mono text-sm" />
          <div className="flex flex-wrap items-center gap-2">
            <button className={secondaryButton} onClick={copyCode}>Copy code</button>
            <button className={secondaryButton} onClick={() => setIssuedCode(null)}>Hide code</button>
            <span role="status" className="text-sm text-emerald-900">{copyStatus}</span>
          </div>
        </section>
      )}
      <section className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5">
        <h2 className="font-bold">Add blood bank</h2>
        {!banks && <p role="alert" className="text-sm text-rose-800">The blood bank directory is unavailable.</p>}
        {banks && (
          <form onSubmit={createBank}>
            <fieldset disabled={busy} className="space-y-3 disabled:opacity-60">
              <label className="block text-sm font-medium">
                Bank name
                <input name="name" required maxLength={120} className={inputStyle} />
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm font-medium">
                  City or area
                  <input name="area" required maxLength={100} className={inputStyle} />
                </label>
                <label className="block text-sm font-medium">
                  Phone with country code
                  <input name="contact" type="tel" required pattern="\+[1-9][0-9]{7,14}" placeholder="+919876543210" className={inputStyle} />
                </label>
              </div>
              <label className="block text-sm font-medium">
                Opening hours
                <input name="hours" required maxLength={160} placeholder="Open 24 hours" className={inputStyle} />
              </label>
              <label className="block text-sm font-medium">
                Public payout wallet{requiresPayout ? "" : " (optional)"}
                <input name="receivingWallet" required={requiresPayout} pattern="0x[0-9a-fA-F]{40}" maxLength={42} autoComplete="off" aria-describedby="payout-help" className={inputStyle} />
              </label>
              <p id="payout-help" className="text-xs text-slate-600">Accepted reservations pay the blood bank’s wallet on Sepolia.</p>
              <button type="submit" className={primaryButton}>Save blood bank</button>
            </fieldset>
          </form>
        )}
      </section>
      <form onSubmit={createEmployee} className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5">
        <h2 className="font-bold">Add blood bank employee</h2>
        {banks?.length === 0 && <p className="text-sm text-slate-600">Add a blood bank above before creating an employee.</p>}
        {!employees && <p role="alert" className="text-sm text-rose-800">The employee directory is unavailable.</p>}
        <fieldset disabled={busy || !employees || !banks?.length || issuedCode !== null} className="space-y-3 disabled:opacity-60">
          <label className="block text-sm font-medium">
            Username
            <input name="name" required minLength={1} maxLength={64} pattern="[a-z0-9][a-z0-9._\-]*" aria-describedby="username-help" className={inputStyle} />
          </label>
          <p id="username-help" className="text-xs text-slate-600">Use lowercase letters, numbers, dots, hyphens, or underscores.</p>
          <label className="block text-sm font-medium">
            Assigned blood bank
            <select name="bankId" required value={bankId} onChange={(event) => setBankId(event.target.value)} className={inputStyle}>
              <option value="" disabled>Select a bank</option>
              {banks?.map((bank) => <option value={bank.id} key={bank.id}>{`${bank.name} · ${bank.area}`}</option>)}
            </select>
          </label>
          <button type="submit" className={primaryButton}>Create employee</button>
        </fieldset>
      </form>

      {banks && (
        <section className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5">
          <h2 className="font-bold">Enrolled blood banks</h2>
          {banks.length === 0 ? <p className="text-sm text-slate-600">No blood banks added yet.</p> : (
            <ul className="divide-y divide-slate-200 border-t border-slate-200">
              {banks.map((bank) => (
                <li key={bank.id} className="py-2 text-sm">
                  <p><span className="font-semibold">{bank.name}</span> · {bank.area}</p>
                  {bank.receivingWallet && <p className="break-all font-mono text-xs text-slate-600">{bank.receivingWallet}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className="space-y-3 rounded-3xl border border-slate-200 bg-white p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-bold">Employees</h2>
          <button disabled={busy} onClick={() => startTransition(() => router.refresh())} className={secondaryButton}>Refresh</button>
        </div>
        {employees && activeEmployees.length === 0 && <p className="text-sm text-slate-600">No active employees.</p>}
        {activeEmployees.map((employee) => (
          <div key={employee.name} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
            <div>
              <p className="font-semibold">{employee.name}</p>
              <p className="text-sm text-slate-600">{banks?.find(({ id }) => id === employee.bankId)?.name ?? employee.bankId}</p>
              <p className="break-all text-xs text-slate-600">{employee.wallet ?? "Wallet setup pending"}</p>
            </div>
            <button disabled={busy} aria-label={"Remove employee " + employee.name} onClick={() => removeEmployee(employee.name)} className={secondaryButton + " text-rose-800"}>
              Remove employee
            </button>
          </div>
        ))}
        {removedEmployees.length > 0 && (
          <details className="border-t border-slate-200 pt-3 text-sm">
            <summary className="cursor-pointer font-semibold">Removed employees</summary>
            <ul className="mt-2 space-y-2 text-slate-600">
              {removedEmployees.map((employee) => (
                <li key={employee.name}>{employee.name} · {banks?.find(({ id }) => id === employee.bankId)?.name ?? employee.bankId}</li>
              ))}
            </ul>
          </details>
        )}
      </section>
    </div>
  );
}

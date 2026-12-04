"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export function StaffSignIn({ role }: { role: "admin" | "employee" }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/staff/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, name: data.get("name"), code: data.get("code") }),
      });
      if (!response.ok) {
        const result = await response.json();
        setError(result.error ?? "Sign-in failed.");
        setBusy(false);
      } else {
        router.refresh();
      }
    } catch {
      setError("Could not reach the sign-in service.");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={signIn} className="space-y-4 rounded-3xl border border-slate-200 bg-white p-5">
      <h1 className="text-lg font-bold">{role === "admin" ? "Admin sign-in" : "Blood bank employee sign-in"}</h1>
      <label className="block text-sm font-medium">
        Username
        <input name="name" autoComplete="username" required maxLength={64} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2" />
      </label>
      <label className="block text-sm font-medium">
        Access code
        <input name="code" type="password" autoComplete="current-password" required minLength={64} maxLength={64} className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2" />
      </label>
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      <button type="submit" disabled={busy} className="rounded-xl bg-rose-700 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
        {busy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}

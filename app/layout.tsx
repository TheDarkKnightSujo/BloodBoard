import type { Metadata } from "next";
import { Geist } from "next/font/google";
import Link from "next/link";
import "./globals.css";

const geist = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "BloodBoard | Testnet Demo",
  description: "A testnet demo of blood bank inventory search and reservation payments using sample data.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={geist.variable}>
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-xl items-center justify-between gap-4 px-4 py-4">
            <Link href="/" className="text-lg font-extrabold">Blood<span className="text-rose-700">Board</span></Link>
            <nav aria-label="Main navigation" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-semibold">
              <Link href="/">Search</Link>
              <Link href="/reservations">My reservations</Link>
              <Link href="/bank">Bank portal</Link>
              <Link href="/admin">Admin</Link>
            </nav>
          </div>
        </header>
        <aside aria-label="Demo notice" className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-sm font-medium text-amber-950">
          Testnet demo · Sample inventory only
        </aside>
        <main className="mx-auto max-w-xl px-4 py-6">{children}</main>
      </body>
    </html>
  );
}

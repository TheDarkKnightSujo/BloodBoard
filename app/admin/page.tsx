import Link from "next/link";
import { getPrincipal } from "@/lib/staff";
import { listEmployees } from "@/lib/employee-store";
import { getBanks } from "@/lib/bank-store";
import { getTreasuryWallet } from "@/lib/banks";
import { paymentsAddress } from "@/lib/payments";
import { StaffSignIn } from "@/app/sign-in";
import { EmployeeAdmin } from "./employees";

export default async function AdminPage() {
  const principal = await getPrincipal();
  if (!principal) return <StaffSignIn role="admin" />;
  if (principal.role !== "admin") {
    return <div className="space-y-2"><h1 className="text-lg font-bold">Admin access required</h1><Link className="underline" href="/bank">Go to the bank portal</Link></div>;
  }

  const [banks, employees] = await Promise.all([
    getBanks().catch(() => null),
    listEmployees().catch(() => null),
  ]);
  return <EmployeeAdmin banks={banks} employees={employees} treasury={getTreasuryWallet()} requiresPayout={!!paymentsAddress()} />;
}

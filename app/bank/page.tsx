import Link from "next/link";
import { listStock } from "@/lib/arkiv";
import { getPrincipal } from "@/lib/staff";
import { StaffSignIn } from "@/app/sign-in";
import { BankPortal } from "./portal";
import { paymentsAddress } from "@/lib/payments";

export default async function BankPage() {
  const staff = await getPrincipal();
  if (!staff) return <StaffSignIn role="employee" />;
  if (staff.role !== "employee") {
    return <div className="space-y-2"><h1 className="text-lg font-bold">Bank employee access required</h1><Link className="underline" href="/admin">Go to the admin portal</Link></div>;
  }

  const items = staff.wallet ? await listStock({ ...staff.bank, writer: staff.wallet }).catch(() => null) : [];
  return <BankPortal bankName={staff.bank.name} wallet={staff.wallet} items={items} paid={!!paymentsAddress()} />;
}

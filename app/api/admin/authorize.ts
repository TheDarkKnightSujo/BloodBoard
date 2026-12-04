import { NextResponse } from "next/server";
import { getPrincipal, requestFromApp } from "@/lib/staff";

export async function authorizeAdmin(req: Request) {
  if (!requestFromApp(req)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  const principal = await getPrincipal();
  if (!principal) return NextResponse.json({ error: "Admin sign-in required." }, { status: 401 });
  if (principal.role !== "admin") return NextResponse.json({ error: "Admin access required." }, { status: 403 });
  return principal;
}

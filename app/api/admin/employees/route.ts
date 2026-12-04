import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { findBank } from "@/lib/bank-store";
import { ACCOUNT_NAME, disableEmployee, insertEmployee } from "@/lib/employee-store";
import { authorizeAdmin } from "../authorize";

export async function POST(req: Request) {
  try {
    const admin = await authorizeAdmin(req);
    if (admin instanceof NextResponse) return admin;
    const body = await req.json().catch(() => null);
    const { name, bankId } = body ?? {};
    if (typeof name !== "string" || !ACCOUNT_NAME.test(name) || name === admin.name ||
        typeof bankId !== "string" || !await findBank(bankId)) {
      return NextResponse.json({ error: "Choose a valid username and an enrolled bank." }, { status: 400 });
    }

    const code = randomBytes(32).toString("hex");
    const codeHash = createHash("sha256").update(code).digest("hex");
    const created = await insertEmployee({ name, bankId, codeHash }, admin.name);
    if (!created) return NextResponse.json({ error: "That username is already in use." }, { status: 409 });
    return NextResponse.json({ name, code }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch {
    console.error("Employee creation failed");
    return NextResponse.json({ error: "The employee directory is unavailable." }, { status: 503 });
  }
}

export async function DELETE(req: Request) {
  try {
    const admin = await authorizeAdmin(req);
    if (admin instanceof NextResponse) return admin;
    const body = await req.json().catch(() => null);
    const name = body?.name;
    if (typeof name !== "string" || !ACCOUNT_NAME.test(name)) {
      return NextResponse.json({ error: "Choose a valid employee." }, { status: 400 });
    }
    if (!await disableEmployee(name, admin.name)) {
      return NextResponse.json({ error: "Active employee not found." }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch {
    console.error("Employee disablement failed");
    return NextResponse.json({ error: "The employee directory is unavailable." }, { status: 503 });
  }
}

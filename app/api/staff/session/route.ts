import { NextResponse } from "next/server";
import { requestFromApp, STAFF_COOKIE, staffCookieOptions, startStaffSession } from "@/lib/staff";

export async function POST(req: Request) {
  if (!requestFromApp(req)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  const body = await req.json().catch(() => null);
  try {
    const token = await startStaffSession(body?.role ?? "employee", body?.name, body?.code);
    if (!token) return NextResponse.json({ error: "Invalid staff sign-in." }, { status: 401 });
    const response = NextResponse.json({ success: true });
    response.cookies.set(STAFF_COOKIE, token, staffCookieOptions());
    return response;
  } catch {
    console.error("Staff sign-in configuration failed");
    return NextResponse.json({ error: "Staff sign-in is unavailable." }, { status: 503 });
  }
}

export async function DELETE(req: Request) {
  if (!requestFromApp(req)) return NextResponse.json({ error: "Invalid origin." }, { status: 403 });
  const response = NextResponse.json({ success: true });
  response.cookies.set(STAFF_COOKIE, "", staffCookieOptions(0));
  return response;
}

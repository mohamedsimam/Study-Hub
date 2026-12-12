import { NextResponse } from "next/server";
import {
  ACCESS_COOKIE_NAME,
  createAccessCookieValue,
  isAuthorizedRequest,
  isPinProtectionEnabled,
  verifyAccessPin,
} from "@/lib/auth/single-user";

export async function GET() {
  const pinEnabled = isPinProtectionEnabled();
  const authorized = await isAuthorizedRequest();
  return NextResponse.json({ pinEnabled, authorized });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { pin?: string };
  if (!isPinProtectionEnabled()) {
    return NextResponse.json({ pinEnabled: false, authorized: true });
  }
  if (!body.pin || !verifyAccessPin(body.pin)) {
    return NextResponse.json(
      { error: "Incorrect access passcode." },
      { status: 401 }
    );
  }

  const res = NextResponse.json({ pinEnabled: true, authorized: true });
  res.cookies.set(ACCESS_COOKIE_NAME, createAccessCookieValue(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ authorized: false });
  res.cookies.delete(ACCESS_COOKIE_NAME);
  return res;
}


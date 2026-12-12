import { NextResponse } from "next/server";
import {
  getSessionFromCookies,
  SESSION_COOKIE_NAME,
  shouldUseSecureCookie,
} from "@/lib/auth/session";
import {
  ACCESS_COOKIE_NAME,
  createAccessCookieValue,
  isAuthorizedRequest,
  isPinProtectionEnabled,
  verifyAccessPin,
} from "@/lib/auth/single-user";
import { getRepository } from "@/lib/db";
import {
  getMissingDatabaseMessage,
  isReadOnlyServerlessRuntime,
  isSupabaseConfigured,
} from "@/lib/supabase/server";

export async function GET() {
  const pinEnabled = isPinProtectionEnabled();
  const authorized = await isAuthorizedRequest();
  const supabaseConfigured = isSupabaseConfigured();
  const databaseReady = supabaseConfigured || !isReadOnlyServerlessRuntime();
  let profile = null;

  if (authorized && databaseReady) {
    try {
      const session = await getSessionFromCookies();
      if (session) {
        profile = await getRepository().getProfileById(session.profileId);
      }
    } catch {
      profile = null;
    }
  }

  return NextResponse.json({
    pinEnabled,
    authorized,
    authenticated: Boolean(profile),
    profile,
    databaseReady,
    databaseMode: supabaseConfigured
      ? "supabase"
      : databaseReady
        ? "local"
        : "unconfigured",
    databaseHint: databaseReady ? null : getMissingDatabaseMessage(),
  });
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
    secure: shouldUseSecureCookie(req),
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ authorized: false, authenticated: false });
  res.cookies.delete(ACCESS_COOKIE_NAME);
  res.cookies.delete(SESSION_COOKIE_NAME);
  return res;
}

import { NextResponse } from "next/server";
import { handleApiError, requireAuthorized } from "@/lib/api/route-helpers";
import {
  createSessionToken,
  SESSION_COOKIE_NAME,
  SESSION_COOKIE_OPTIONS,
  shouldUseSecureCookie,
} from "@/lib/auth/session";
import { getRepository } from "@/lib/db";

export async function POST(req: Request) {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;

  try {
    const body = (await req.json()) as {
      email?: string;
      password?: string;
    };

    const email = (body.email ?? "").trim().toLowerCase();
    const password = body.password ?? "";
    if (!email || !password) {
      return NextResponse.json(
        { error: "Email and password are required." },
        { status: 400 }
      );
    }

    const profile = await getRepository().authenticateProfile(email, password);
    if (!profile) {
      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    const token = createSessionToken(profile.id, profile.email);
    const res = NextResponse.json({ profile });
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      ...SESSION_COOKIE_OPTIONS,
      secure: shouldUseSecureCookie(req),
    });
    return res;
  } catch (err) {
    return handleApiError(err);
  }
}

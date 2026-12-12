import { NextResponse } from "next/server";
import { getSessionFromCookies } from "@/lib/auth/session";
import { isAuthorizedRequest } from "@/lib/auth/single-user";
import { getRepository } from "@/lib/db";
import type { UserProfile } from "@/types";

export async function requireAuthorized() {
  const ok = await isAuthorizedRequest();
  if (!ok) {
    return NextResponse.json(
      { error: "Owner passcode unlock required." },
      { status: 401 }
    );
  }
  return null;
}

export async function requireAuthenticatedProfile(): Promise<
  { profile: UserProfile } | { response: NextResponse }
> {
  const unauth = await requireAuthorized();
  if (unauth) return { response: unauth };

  const session = await getSessionFromCookies();
  if (!session) {
    return {
      response: NextResponse.json(
        { error: "Please sign in to access your Study Hub profile." },
        { status: 401 }
      ),
    };
  }

  try {
    const profile = await getRepository().getProfileById(session.profileId);
    if (!profile) {
      return {
        response: NextResponse.json(
          { error: "Your profile session has expired. Please sign in again." },
          { status: 401 }
        ),
      };
    }
    return { profile };
  } catch (err) {
    return { response: handleApiError(err) };
  }
}

export function handleApiError(err: unknown) {
  const message =
    err instanceof Error ? err.message : "Unexpected server error.";
  return NextResponse.json({ error: message }, { status: 400 });
}

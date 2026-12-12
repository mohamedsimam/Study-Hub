import { NextResponse } from "next/server";
import { isAuthorizedRequest } from "@/lib/auth/single-user";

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

export function handleApiError(err: unknown) {
  const message =
    err instanceof Error ? err.message : "Unexpected server error.";
  return NextResponse.json({ error: message }, { status: 400 });
}


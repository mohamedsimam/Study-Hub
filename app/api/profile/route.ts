import { NextResponse } from "next/server";
import {
  handleApiError,
  requireAuthenticatedProfile,
} from "@/lib/api/route-helpers";
import { getRepository } from "@/lib/db";

export async function GET() {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  return NextResponse.json({ profile: auth.profile });
}

export async function PATCH(req: Request) {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const body = await req.json();
    const updated = await getRepository().updateProfile(auth.profile.id, body);
    return NextResponse.json({ profile: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

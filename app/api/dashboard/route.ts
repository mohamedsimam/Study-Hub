import { NextResponse } from "next/server";
import {
  handleApiError,
  requireAuthenticatedProfile,
} from "@/lib/api/route-helpers";
import { getRepository } from "@/lib/db";

export async function GET() {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const snapshot = await getRepository().getDashboardSnapshot(auth.profile.id);
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}

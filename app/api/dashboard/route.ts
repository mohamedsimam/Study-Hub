import { NextResponse } from "next/server";
import { handleApiError, requireAuthorized } from "@/lib/api/route-helpers";
import { getRepository } from "@/lib/db";

export async function GET() {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const snapshot = await getRepository().getDashboardSnapshot();
    return NextResponse.json(snapshot);
  } catch (err) {
    return handleApiError(err);
  }
}


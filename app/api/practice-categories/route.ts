import { NextResponse } from "next/server";
import {
  handleApiError,
  requireAuthenticatedProfile,
} from "@/lib/api/route-helpers";
import { getRepository } from "@/lib/db";

export async function POST(req: Request) {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const body = await req.json();
    const created = await getRepository().createPracticeCategory(
      auth.profile.id,
      body
    );
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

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
    const workspace = await getRepository().getAcademicWorkspace(auth.profile.id);
    return NextResponse.json(workspace);
  } catch (err) {
    return handleApiError(err);
  }
}

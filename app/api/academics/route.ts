import { NextResponse } from "next/server";
import { handleApiError, requireAuthorized } from "@/lib/api/route-helpers";
import { getRepository } from "@/lib/db";

export async function GET() {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const workspace = await getRepository().getAcademicWorkspace();
    return NextResponse.json(workspace);
  } catch (err) {
    return handleApiError(err);
  }
}


import { NextResponse } from "next/server";
import { handleApiError, requireAuthorized } from "@/lib/api/route-helpers";
import { getRepository } from "@/lib/db";

export async function POST(req: Request) {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const body = await req.json();
    const created = await getRepository().createPracticeCategory(body);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}


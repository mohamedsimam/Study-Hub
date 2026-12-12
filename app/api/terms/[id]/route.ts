import { NextResponse } from "next/server";
import { handleApiError, requireAuthorized } from "@/lib/api/route-helpers";
import { getRepository } from "@/lib/db";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const { id } = await context.params;
    const body = await req.json();
    const updated = await getRepository().updateTerm(id, body);
    return NextResponse.json(updated);
  } catch (err) {
    return handleApiError(err);
  }
}


import { NextResponse } from "next/server";
import { handleApiError, requireAuthorized } from "@/lib/api/route-helpers";
import { getRepository } from "@/lib/db";

export async function POST(req: Request) {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const body = await req.json();
    const created = await getRepository().createChapter(body);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: Request) {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const body = (await req.json()) as { orderedIds?: string[] };
    await getRepository().reorderChapters(body.orderedIds ?? []);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}


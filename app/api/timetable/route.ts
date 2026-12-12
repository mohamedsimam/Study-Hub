import { NextResponse } from "next/server";
import { handleApiError, requireAuthorized } from "@/lib/api/route-helpers";
import { getRepository } from "@/lib/db";

export async function GET() {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const repo = getRepository();
    const [slots, workspace] = await Promise.all([
      repo.listTimetable(),
      repo.getAcademicWorkspace(),
    ]);
    return NextResponse.json({
      slots,
      terms: workspace.terms,
      subjects: workspace.subjects,
      termSubjects: workspace.termSubjects,
      chapters: workspace.chapters,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const body = await req.json();
    const created = await getRepository().createTimetableSlot(body);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT() {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const slots = await getRepository().resetTimetableToDefaults();
    return NextResponse.json({ slots });
  } catch (err) {
    return handleApiError(err);
  }
}


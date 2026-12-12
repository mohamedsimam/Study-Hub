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
    const profileId = auth.profile.id;
    const repo = getRepository();
    const [slots, workspace] = await Promise.all([
      repo.listTimetable(profileId),
      repo.getAcademicWorkspace(profileId),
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
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const body = await req.json();
    const created = await getRepository().createTimetableSlot(
      auth.profile.id,
      body
    );
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT() {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const slots = await getRepository().resetTimetableToDefaults(
      auth.profile.id
    );
    return NextResponse.json({ slots });
  } catch (err) {
    return handleApiError(err);
  }
}

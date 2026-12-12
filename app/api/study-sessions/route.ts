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
    const [sessions, workspace] = await Promise.all([
      repo.listStudySessions(profileId),
      repo.getAcademicWorkspace(profileId),
    ]);
    return NextResponse.json({
      sessions,
      terms: workspace.terms,
      subjects: workspace.subjects,
      termSubjects: workspace.termSubjects,
      chapters: workspace.chapters,
      tasks: workspace.tasks,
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
    const created = await getRepository().createStudySession(
      auth.profile.id,
      body
    );
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

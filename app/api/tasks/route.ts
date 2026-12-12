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
    const [tasks, workspace] = await Promise.all([
      repo.listTasks(profileId),
      repo.getAcademicWorkspace(profileId),
    ]);
    return NextResponse.json({
      tasks,
      terms: workspace.terms,
      subjects: workspace.subjects,
      termSubjects: workspace.termSubjects,
      chapters: workspace.chapters,
      practiceCategories: workspace.practiceCategories,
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
    const created = await getRepository().createTask(auth.profile.id, body);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

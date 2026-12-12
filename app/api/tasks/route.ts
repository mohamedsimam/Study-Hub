import { NextResponse } from "next/server";
import { handleApiError, requireAuthorized } from "@/lib/api/route-helpers";
import { getRepository } from "@/lib/db";

export async function GET() {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const repo = getRepository();
    const [tasks, workspace] = await Promise.all([
      repo.listTasks(),
      repo.getAcademicWorkspace(),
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
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const body = await req.json();
    const created = await getRepository().createTask(body);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}


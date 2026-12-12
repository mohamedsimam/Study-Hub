import { NextResponse } from "next/server";
import { computeExamAnalytics } from "@/lib/analytics/calculations";
import { handleApiError, requireAuthorized } from "@/lib/api/route-helpers";
import { getRepository } from "@/lib/db";

export async function GET() {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const repo = getRepository();
    const [exams, workspace] = await Promise.all([
      repo.listExams(),
      repo.getAcademicWorkspace(),
    ]);
    const subjectStats = computeExamAnalytics(exams, workspace.subjects);
    return NextResponse.json({
      exams,
      terms: workspace.terms,
      subjects: workspace.subjects,
      subjectStats,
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
    const created = await getRepository().createExam(body);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}


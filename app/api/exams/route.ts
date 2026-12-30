import { NextResponse } from "next/server";
import { computeExamAnalytics } from "@/lib/analytics/calculations";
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
    const [exams, workspace, examSubjects] = await Promise.all([
      repo.listExams(profileId),
      repo.getAcademicWorkspace(profileId),
      repo.listExamSubjects(),
    ]);
    const subjectStats = computeExamAnalytics(exams, examSubjects);
    return NextResponse.json({
      exams,
      terms: workspace.terms,
      subjects: examSubjects,
      subjectStats,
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
    const created = await getRepository().createExam(auth.profile.id, body);
    return NextResponse.json(created, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

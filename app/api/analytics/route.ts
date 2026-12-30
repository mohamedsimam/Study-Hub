import { NextResponse } from "next/server";
import {
  aggregateStudyByDate,
  buildTermSummaries,
  computeDateRangeAnalytics,
  computeDetailedStudyAnalytics,
} from "@/lib/analytics/calculations";
import {
  handleApiError,
  requireAuthenticatedProfile,
} from "@/lib/api/route-helpers";
import {
  addDaysToDateString,
  getWeekDatesMondayFirst,
  toColomboDateString,
} from "@/lib/date/colombo";
import { getRepository } from "@/lib/db";

export async function GET(req: Request) {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const profileId = auth.profile.id;
    const url = new URL(req.url);
    const today = toColomboDateString();
    const mode = url.searchParams.get("mode") || "weekly";
    const anchor = url.searchParams.get("anchor") || today;
    const customStart = url.searchParams.get("start") || addDaysToDateString(today, -6);
    const customEnd = url.searchParams.get("end") || today;

    const repo = getRepository();
    const [workspace, settings] = await Promise.all([
      repo.getAcademicWorkspace(profileId),
      repo.getUserSettings(profileId),
    ]);

    // Determine date window and fetch manual daily records across that window
    let startDate = today;
    let endDate = today;
    let prevStart = addDaysToDateString(today, -1);
    let prevEnd = prevStart;

    if (mode === "daily") {
      startDate = anchor;
      endDate = anchor;
      prevStart = addDaysToDateString(anchor, -1);
      prevEnd = prevStart;
    } else if (mode === "weekly") {
      const weekDates = getWeekDatesMondayFirst(anchor);
      startDate = weekDates[0];
      endDate = weekDates[6];
      prevStart = addDaysToDateString(startDate, -7);
      prevEnd = addDaysToDateString(endDate, -7);
    } else if (mode === "monthly") {
      const [y, m] = anchor.split("-").map(Number);
      startDate = `${y}-${String(m).padStart(2, "0")}-01`;
      const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
      endDate = `${y}-${String(m).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;
      const prevMonthDate = new Date(Date.UTC(y, m - 2, 1));
      const py = prevMonthDate.getUTCFullYear();
      const pm = prevMonthDate.getUTCMonth() + 1;
      const prevDays = new Date(Date.UTC(py, pm, 0)).getUTCDate();
      prevStart = `${py}-${String(pm).padStart(2, "0")}-01`;
      prevEnd = `${py}-${String(pm).padStart(2, "0")}-${String(prevDays).padStart(2, "0")}`;
    } else if (mode === "yearly") {
      const [y] = anchor.split("-").map(Number);
      startDate = `${y}-01-01`;
      endDate = `${y}-12-31`;
      prevStart = `${y - 1}-01-01`;
      prevEnd = `${y - 1}-12-31`;
    } else {
      startDate = customStart <= customEnd ? customStart : customEnd;
      endDate = customEnd >= customStart ? customEnd : customStart;
      prevStart = addDaysToDateString(startDate, -7);
      prevEnd = addDaysToDateString(startDate, -1);
    }

    // Gather manual entries from exported daily records (scoped to profileId)
    const exported = await repo.exportAllData(profileId);
    const dailyRecords = (exported.dailyRecords as Array<{ id: string; recordDate: string }> | undefined) ?? [];
    const dailyStudyEntries = (exported.dailyStudyEntries as Array<{
      dailyRecordId: string;
      subjectId: string;
      category: "mcq" | "structure" | "essay" | "theory";
      durationMinutes: number;
    }> | undefined) ?? [];

    const recordDateById = new Map(dailyRecords.map((r) => [r.id, r.recordDate]));
    const manualEntries = dailyStudyEntries
      .map((e) => ({
        date: recordDateById.get(e.dailyRecordId) ?? "",
        subjectId: e.subjectId,
        category: e.category,
        durationMinutes: e.durationMinutes,
      }))
      .filter((e) => Boolean(e.date));

    const studyByDate = aggregateStudyByDate({
      sessions: workspace.studySessions,
      manualDailyEntries: manualEntries,
      subjects: workspace.subjects,
    });

    const current = computeDateRangeAnalytics({
      startDate,
      endDate,
      studyByDate,
    });

    const previous = computeDateRangeAnalytics({
      startDate: prevStart,
      endDate: prevEnd,
      studyByDate,
    });

    // Monthly breakdown for yearly view
    const monthlySeries: Array<{
      month: string;
      totalHours: number;
      physics: number;
      chemistry: number;
      pureMaths: number;
      appliedMaths: number;
      combinedMaths: number;
    }> = [];
    if (mode === "yearly") {
      const [y] = anchor.split("-").map(Number);
      const monthNames = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun",
        "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
      ];
      for (let m = 1; m <= 12; m += 1) {
        const ms = `${y}-${String(m).padStart(2, "0")}-01`;
        const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
        const me = `${y}-${String(m).padStart(2, "0")}-${String(days).padStart(2, "0")}`;
        const mRes = computeDateRangeAnalytics({
          startDate: ms,
          endDate: me,
          studyByDate,
        });
        monthlySeries.push({
          month: monthNames[m - 1],
          totalHours: mRes.totalHours,
          physics: mRes.bySubject.physics,
          chemistry: mRes.bySubject.chemistry,
          pureMaths: mRes.bySubject["pure-mathematics"],
          appliedMaths: mRes.bySubject["applied-mathematics"],
          combinedMaths: mRes.bySubject["combined-mathematics"],
        });
      }
    }

    const dailyTargetHours = Number(
      (settings.dailyStudyTargetMinutes / 60).toFixed(2)
    );

    const details = computeDetailedStudyAnalytics({
      startDate,
      endDate,
      todayDate: today,
      dailyTargetHours,
      sessions: workspace.studySessions,
      manualDailyEntries: manualEntries,
      subjects: workspace.subjects,
      terms: workspace.terms,
      chapters: workspace.chapters,
      studyByDate,
    });

    const terms = buildTermSummaries({
      terms: workspace.terms,
      subjects: workspace.subjects,
      termSubjects: workspace.termSubjects,
      chapterUnits: workspace.chapterUnits,
      unitPaperEntries: workspace.unitPaperEntries,
      chapters: workspace.chapters,
      categories: workspace.practiceCategories,
      tasks: workspace.tasks,
      sessions: workspace.studySessions,
      todayDate: today,
    });

    return NextResponse.json({
      mode,
      today,
      dailyTargetHours,
      current,
      previous,
      monthlySeries,
      terms,
      details,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

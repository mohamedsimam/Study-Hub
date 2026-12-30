import { NextResponse } from "next/server";
import {
  aggregateStudyByDate,
  computeWeeklyTrackerMetrics,
} from "@/lib/analytics/calculations";
import {
  handleApiError,
  requireAuthenticatedProfile,
} from "@/lib/api/route-helpers";
import { getWeekDatesMondayFirst, toColomboDateString } from "@/lib/date/colombo";
import { getRepository } from "@/lib/db";
import type { StudyCategory } from "@/types";

export async function GET(req: Request) {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const profileId = auth.profile.id;
    const url = new URL(req.url);
    const date = url.searchParams.get("date") || toColomboDateString();
    const weekAnchor = url.searchParams.get("weekAnchor") || date;
    const weekDates = getWeekDatesMondayFirst(weekAnchor);

    const repo = getRepository();
    const datesToFetch = weekDates.includes(date)
      ? weekDates
      : [date, ...weekDates];
    const [bundles, subjects, sessions] = await Promise.all([
      repo.getWeeklyRecords(profileId, datesToFetch),
      repo.listSubjects(),
      repo.listStudySessions(profileId),
    ]);

    const daily =
      bundles.find((b) => b.recordDate === date) ??
      (await repo.getDailyRecord(profileId, date));
    const weekly = weekDates
      .map((d) => bundles.find((b) => b.recordDate === d))
      .filter((b): b is NonNullable<typeof b> => Boolean(b));

    const manualEntries = weekly.flatMap((bundle) =>
      bundle.manualStudyEntries.map((m) => ({
        date: bundle.recordDate,
        subjectId: m.subjectId,
        category: m.category,
        durationMinutes: m.durationMinutes,
      }))
    );

    const studyByDate = aggregateStudyByDate({
      sessions,
      manualDailyEntries: manualEntries,
      subjects,
    });

    const weeklyMetrics = computeWeeklyTrackerMetrics({
      anchorDate: weekAnchor,
      dailyBundles: weekly,
      studyByDate,
    });

    return NextResponse.json({
      date,
      weekAnchor,
      subjects,
      daily,
      weekly,
      weeklyMetrics,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const profileId = auth.profile.id;
    const body = (await req.json()) as {
      type: "activity" | "manual_study" | "sleep" | "notes" | "batch";
      date: string;
      activityKey?: string;
      completed?: boolean;
      actualTime?: string;
      durationMinutes?: number | null;
      notes?: string;
      subjectId?: string;
      category?: StudyCategory;
      eveningSleepMinutes?: number;
      nightSleepMinutes?: number;
      sleepingTime?: string;
      eveningSleepStart?: string;
      eveningSleepEnd?: string;
      nightSleepManualOverride?: boolean;
      isSaved?: boolean;
      activities?: Array<{
        activityKey: string;
        completed?: boolean;
        actualTime?: string;
      }>;
      manualStudy?: Array<{
        subjectId: string;
        category: StudyCategory;
        durationMinutes: number;
      }>;
      sleep?: {
        eveningSleepMinutes?: number;
        nightSleepMinutes?: number;
        sleepingTime?: string;
        eveningSleepStart?: string;
        eveningSleepEnd?: string;
        nightSleepManualOverride?: boolean;
      };
    };

    const repo = getRepository();
    const date = body.date || toColomboDateString();

    let updated;
    if (body.type === "batch") {
      updated = await repo.saveDailyRecordBatch(profileId, {
        date,
        activities: body.activities,
        manualStudy: body.manualStudy,
        sleep: body.sleep,
        isSaved: body.isSaved ?? true,
        notes: body.notes,
      });
    } else if (body.type === "activity") {
      if (!body.activityKey) throw new Error("activityKey is required.");
      updated = await repo.updateDailyActivity(profileId, {
        date,
        activityKey: body.activityKey,
        completed: body.completed,
        actualTime: body.actualTime,
        durationMinutes: body.durationMinutes,
        notes: body.notes,
      });
    } else if (body.type === "manual_study") {
      if (!body.subjectId || !body.category) {
        throw new Error("subjectId and category are required.");
      }
      updated = await repo.upsertDailyManualStudy(profileId, {
        date,
        subjectId: body.subjectId,
        category: body.category,
        durationMinutes: body.durationMinutes ?? 0,
        notes: body.notes,
      });
    } else if (body.type === "sleep") {
      updated = await repo.updateDailySleep(profileId, {
        date,
        eveningSleepMinutes: body.eveningSleepMinutes,
        nightSleepMinutes: body.nightSleepMinutes,
        sleepingTime: body.sleepingTime,
        eveningSleepStart: body.eveningSleepStart,
        eveningSleepEnd: body.eveningSleepEnd,
        nightSleepManualOverride: body.nightSleepManualOverride,
        notes: body.notes,
      });
    } else if (body.type === "notes") {
      updated = await repo.updateDailyNotes(profileId, date, body.notes ?? "");
    } else {
      throw new Error("Unsupported daily tracker update type.");
    }

    return NextResponse.json({ daily: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

import {
  aggregateStudyByDate,
  buildTermSummaries,
  calculateExamPercentage,
  emptySubjectNumbers,
  getCurrentAndNextTimetableSlots,
  getRevisionStageTitleAndDescription,
  isTaskOverdue,
} from "@/lib/analytics/calculations";
import { hashPassword, verifyPassword } from "@/lib/auth/session";
import {
  DEFAULT_DAILY_STUDY_TARGET_MINUTES,
  DEFAULT_ROUTINE_ACTIVITIES,
  DEFAULT_SUBJECTS,
  getDefaultPracticeCategoriesForSubject,
  PRELOADED_TIMETABLE,
} from "@/lib/constants/defaults";
import { EXAM_SUBJECT_SLUGS } from "@/lib/constants/subjects";
import {
  addDaysToDateString,
  DEFAULT_TIMEZONE,
  toColomboDateString,
} from "@/lib/date/colombo";
import type {
  AcademicWorkspaceData,
  DailyBatchUpdateInput,
  StudyHubRepository,
} from "@/lib/db/repository";
import {
  calculateEveningSleepMinutes,
  calculateNightSleepMinutes,
  decodeSleepNotesWithMeta,
  encodeSleepNotesWithMeta,
  type SleepAnalyticsDayInput,
} from "@/lib/sleep/calculations";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import type {
  ChapterLearningStatus,
  ChapterRecord,
  ChapterUnitRecord,
  CreateProfileInput,
  DailyActivityEntryRecord,
  DailyRecordBundle,
  DailyStudyEntryRecord,
  DashboardSnapshot,
  EnrichedTask,
  ExamRecord,
  Gender,
  NotificationPreferencesRecord,
  PracticeCategoryRecord,
  PushSubscriptionRecord,
  RevisionStage,
  RoutineActivityTemplate,
  SectionKey,
  SleepRecord,
  StudyCategory,
  StudySessionRecord,
  SubjectRecord,
  TaskPriority,
  TaskRecord,
  TaskStatus,
  TermRecord,
  TermStatus,
  TermSubjectRecord,
  TimetableActivityType,
  TimetableSessionRecord,
  UnitPaperEntryRecord,
  UnitPaperType,
  UpdateProfileInput,
  UserProfile,
  UserSettingsRecord,
} from "@/types";

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || `cat-${Date.now()}`
  );
}

function wrapSupabaseError(err: { code?: string; message: string }, context: string): Error {
  if (err.code === "PGRST205" || /schema cache/i.test(err.message)) {
    return new Error(
      "Supabase tables or columns are missing/outdated. Open your Supabase SQL Editor and run data/supabase-setup.sql, then retry."
    );
  }
  if (err.code === "42501" || /row-level security/i.test(err.message)) {
    return new Error(
      `Supabase RLS blocked ${context}. Run the updated data/supabase-setup.sql in your Supabase SQL Editor (or set SUPABASE_SERVICE_ROLE_KEY in .env.local).`
    );
  }
  if (
    /subjects_slug_check|column .*(profile_id|unit_id|parent_chapter_id|revision_chapter_id|completed_date).* does not exist/i.test(
      err.message
    )
  ) {
    return new Error(
      "Your Supabase database needs Migration 003 (Units, Subchapters, 3-4-7 Revisions, and Pure/Applied Maths). Open Supabase SQL Editor and run data/supabase-setup.sql."
    );
  }
  return new Error(err.message);
}

async function ensureSubjectsSeeded(options?: {
  includeCombinedMaths?: boolean;
}): Promise<SubjectRecord[]> {
  const includeCombinedMaths = Boolean(options?.includeCombinedMaths);
  const db = getSupabaseAdminClient();
  const { data: existingSubjects, error: subjErr } = await db
    .from("subjects")
    .select("*")
    .order("sort_order", { ascending: true });

  if (subjErr) {
    throw wrapSupabaseError(subjErr, "subjects");
  }

  const requiredDefs = includeCombinedMaths
    ? [
        ...DEFAULT_SUBJECTS,
        {
          slug: "combined-mathematics" as const,
          name: "Combined Mathematics",
          colorHex: "#6366f1",
          sortOrder: 5,
        },
      ]
    : DEFAULT_SUBJECTS;

  const existingSlugs = new Set((existingSubjects ?? []).map((s) => s.slug as string));
  const missingDefaults = requiredDefs.filter((s) => !existingSlugs.has(s.slug));

  let rows = existingSubjects ?? [];
  if (missingDefaults.length > 0) {
    const { error: insErr } = await db.from("subjects").upsert(
      missingDefaults.map((s) => ({
        slug: s.slug,
        name: s.name,
        color_hex: s.colorHex,
        sort_order: s.sortOrder,
      })),
      { onConflict: "slug", ignoreDuplicates: true }
    );
    if (insErr) throw wrapSupabaseError(insErr, "subjects insert");

    const { data: refetched, error: refetchErr } = await db
      .from("subjects")
      .select("*")
      .order("sort_order", { ascending: true });
    if (refetchErr) throw wrapSupabaseError(refetchErr, "subjects refetch");
    rows = refetched ?? [];
  }

  const mapped = rows.map(mapSubject);
  if (!includeCombinedMaths) {
    return mapped.filter((s) => s.slug !== "combined-mathematics");
  }
  return mapped.sort(
    (a, b) =>
      EXAM_SUBJECT_SLUGS.indexOf(a.slug) - EXAM_SUBJECT_SLUGS.indexOf(b.slug)
  );
}

const profileSeedPromises = new Map<string, Promise<void>>();

async function ensureProfileWorkspaceSeeded(profileId: string): Promise<void> {
  let pending = profileSeedPromises.get(profileId);
  if (!pending) {
    pending = (async () => {
      const db = getSupabaseAdminClient();
      const subjects = await ensureSubjectsSeeded();

      // 1. Academic Year for profile
      const { data: existingYears, error: yearErr } = await db
        .from("academic_years")
        .select("id")
        .eq("profile_id", profileId)
        .limit(1);
      if (yearErr) throw wrapSupabaseError(yearErr, "academic_years");

      let academicYearId = existingYears?.[0]?.id as string | undefined;
      if (!academicYearId) {
        const { data: insertedYear, error: insYearErr } = await db
          .from("academic_years")
          .insert({
            profile_id: profileId,
            name: "GCE A/L 2028 Academic Cycle",
            target_exam_at: "2028-08-01T00:00:00+05:30",
            is_active: true,
          })
          .select("id")
          .single();
        if (insYearErr) throw wrapSupabaseError(insYearErr, "academic_years");
        academicYearId = insertedYear.id;
      }

      // 2. Terms (1..6) for profile
      const { data: existingTerms, error: tErr } = await db
        .from("terms")
        .select("id, term_number")
        .eq("profile_id", profileId);
      if (tErr) throw wrapSupabaseError(tErr, "terms");

      if (!existingTerms || existingTerms.length === 0) {
        const { error } = await db.from("terms").upsert(
          Array.from({ length: 6 }, (_, i) => ({
            profile_id: profileId,
            academic_year_id: academicYearId,
            term_number: i + 1,
            name: `Term ${i + 1}`,
            status: "not_started",
          })),
          { onConflict: "profile_id,term_number", ignoreDuplicates: true }
        );
        if (error) throw wrapSupabaseError(error, "terms insert");
      }

      const { data: terms } = await db
        .from("terms")
        .select("id, term_number")
        .eq("profile_id", profileId)
        .order("term_number", { ascending: true });

      // 3. Term Subjects + Default Practice Categories for profile
      if (terms && subjects.length > 0) {
        const toInsert: Array<{
          profile_id: string;
          term_id: string;
          subject_id: string;
        }> = [];
        for (const t of terms) {
          for (const s of subjects) {
            toInsert.push({
              profile_id: profileId,
              term_id: t.id,
              subject_id: s.id,
            });
          }
        }
        const { error: tsErr } = await db
          .from("term_subjects")
          .upsert(toInsert, {
            onConflict: "term_id,subject_id",
            ignoreDuplicates: true,
          });
        if (tsErr) throw wrapSupabaseError(tsErr, "term_subjects");

        const { data: allTs, error: fetchTsErr } = await db
          .from("term_subjects")
          .select("id, subject_id")
          .eq("profile_id", profileId);
        if (fetchTsErr) throw wrapSupabaseError(fetchTsErr, "term_subjects fetch");

        const subjectSlugById = new Map(subjects.map((s) => [s.id, s.slug]));
        const catInserts: Array<{
          profile_id: string;
          term_subject_id: string;
          section_key: SectionKey;
          name: string;
          slug: string;
          sort_order: number;
        }> = [];

        for (const ts of allTs ?? []) {
          const slug = subjectSlugById.get(ts.subject_id);
          if (!slug) continue;
          const cats = getDefaultPracticeCategoriesForSubject(slug);
          for (const cat of cats) {
            catInserts.push({
              profile_id: profileId,
              term_subject_id: ts.id,
              section_key: "main",
              name: cat.name,
              slug: cat.slug,
              sort_order: cat.sortOrder,
            });
          }
        }
        if (catInserts.length > 0) {
          const { error: catErr } = await db
            .from("chapter_practice_categories")
            .upsert(catInserts, {
              onConflict: "term_subject_id,section_key,slug",
              ignoreDuplicates: true,
            });
          if (catErr) throw wrapSupabaseError(catErr, "practice categories");
        }
      }

      // 4. Preloaded Timetable for profile
      const { data: existingTt } = await db
        .from("timetable_sessions")
        .select("id")
        .eq("profile_id", profileId)
        .limit(1);
      if (!existingTt || existingTt.length === 0) {
        const { error } = await db.from("timetable_sessions").insert(
          PRELOADED_TIMETABLE.map((slot) => ({
            profile_id: profileId,
            day_of_week: slot.dayOfWeek,
            title: slot.title,
            activity_type: slot.activityType,
            is_study_slot: slot.isStudySlot,
            is_recurring: true,
            start_time: slot.startTime,
            end_time: slot.endTime,
            notes: "",
          }))
        );
        if (error) throw wrapSupabaseError(error, "timetable_sessions");
      }

      // 5. User Settings for profile
      const { data: existingSettings } = await db
        .from("user_settings")
        .select("id")
        .eq("profile_id", profileId)
        .limit(1);
      if (!existingSettings || existingSettings.length === 0) {
        const { error } = await db.from("user_settings").upsert(
          {
            profile_id: profileId,
            theme: "dark",
            timezone: DEFAULT_TIMEZONE,
            daily_study_target_minutes: DEFAULT_DAILY_STUDY_TARGET_MINUTES,
            routine_activities: DEFAULT_ROUTINE_ACTIVITIES,
          },
          { onConflict: "profile_id", ignoreDuplicates: true }
        );
        if (error) throw wrapSupabaseError(error, "user_settings");
      }

      // 6. Notification Preferences for profile
      const { data: existingNotif } = await db
        .from("notification_preferences")
        .select("id")
        .eq("profile_id", profileId)
        .limit(1);
      if (!existingNotif || existingNotif.length === 0) {
        const { error } = await db.from("notification_preferences").upsert(
          {
            profile_id: profileId,
            timetable_reminders: true,
            study_session_reminders: true,
            pending_task_reminders: true,
            overdue_task_notifications: true,
            exam_reminders: true,
            reminder_lead_minutes: 15,
          },
          { onConflict: "profile_id", ignoreDuplicates: true }
        );
        if (error) throw wrapSupabaseError(error, "notification_preferences");
      }
    })().catch((err) => {
      profileSeedPromises.delete(profileId);
      throw err;
    });
    profileSeedPromises.set(profileId, pending);
  }
  return pending;
}

function mapProfile(row: Record<string, unknown>): UserProfile {
  return {
    id: row.id as string,
    email: row.email as string,
    fullName: row.full_name as string,
    address: (row.address as string) ?? "",
    phoneNo: (row.phone_no as string) ?? "",
    zipCode: (row.zip_code as string) ?? "",
    school: (row.school as string) ?? "",
    gender: (row.gender === "Female" ? "Female" : "Male") as Gender,
    dateOfBirth: (row.date_of_birth as string | null) ?? null,
    nic: (row.nic as string) ?? "",
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

function mapSubject(row: Record<string, unknown>): SubjectRecord {
  return {
    id: row.id as string,
    slug: row.slug as SubjectRecord["slug"],
    name: row.name as string,
    colorHex: row.color_hex as string,
    sortOrder: row.sort_order as number,
  };
}

function mapTerm(row: Record<string, unknown>): TermRecord {
  return {
    id: row.id as string,
    academicYearId: row.academic_year_id as string,
    termNumber: row.term_number as number,
    name: row.name as string,
    status: row.status as TermStatus,
    startDate: (row.start_date as string | null) ?? null,
    completionDate: (row.completion_date as string | null) ?? null,
    targetStartDate: (row.target_start_date as string | null) ?? null,
    targetEndDate: (row.target_end_date as string | null) ?? null,
    activatedAt: (row.activated_at as string | null) ?? null,
  };
}

function mapChapterUnit(row: Record<string, unknown>): ChapterUnitRecord {
  return {
    id: row.id as string,
    termSubjectId: row.term_subject_id as string,
    sectionKey: row.section_key as SectionKey,
    name: row.name as string,
    notes: (row.notes as string) ?? "",
    sortOrder: row.sort_order as number,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

function mapUnitPaperEntry(row: Record<string, unknown>): UnitPaperEntryRecord {
  return {
    id: row.id as string,
    unitId: row.unit_id as string,
    paperType: row.paper_type as UnitPaperType,
    rowIndex: Number(row.row_index),
    paperYear: (row.paper_year as string) ?? "",
    mcqDone: Boolean(row.mcq_done),
    mcqNumber: (row.mcq_number as string) ?? "",
    mcqNote: (row.mcq_note as string) ?? "",
    structureDone: Boolean(row.structure_done),
    essayDone: Boolean(row.essay_done),
    notes: (row.notes as string) ?? "",
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

function isMissingUnitPaperTableError(err: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!err) return false;
  return (
    err.code === "PGRST205" ||
    err.code === "42P01" ||
    /unit_paper_entries/i.test(err.message ?? "")
  );
}

function mapChapter(row: Record<string, unknown>): ChapterRecord {
  return {
    id: row.id as string,
    termSubjectId: row.term_subject_id as string,
    sectionKey: row.section_key as SectionKey,
    unitId: (row.unit_id as string | null) ?? null,
    parentChapterId: (row.parent_chapter_id as string | null) ?? null,
    name: row.name as string,
    learningStatus: row.learning_status as ChapterLearningStatus,
    completedDate: (row.completed_date as string | null) ?? null,
    notes: (row.notes as string) ?? "",
    targetDate: (row.target_date as string | null) ?? null,
    sortOrder: row.sort_order as number,
    categoryCompletions:
      (row.category_completions as Record<string, boolean>) ?? {},
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

function mapTask(row: Record<string, unknown>): TaskRecord {
  const stageRaw = row.revision_stage as number | null | undefined;
  return {
    id: row.id as string,
    termId: row.term_id as string,
    subjectId: row.subject_id as string,
    chapterId: (row.chapter_id as string | null) ?? null,
    practiceCategoryId: (row.practice_category_id as string | null) ?? null,
    revisionChapterId: (row.revision_chapter_id as string | null) ?? null,
    revisionStage:
      stageRaw === 1 || stageRaw === 2 || stageRaw === 3 ? stageRaw : null,
    title: row.title as string,
    description: (row.description as string) ?? "",
    priority: row.priority as TaskPriority,
    startDate: (row.start_date as string | null) ?? null,
    dueDate: (row.due_date as string | null) ?? null,
    status: row.status as TaskStatus,
    completedAt: (row.completed_at as string | null) ?? null,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

function mapTimetable(row: Record<string, unknown>): TimetableSessionRecord {
  return {
    id: row.id as string,
    dayOfWeek: row.day_of_week as number,
    title: row.title as string,
    activityType: row.activity_type as TimetableActivityType,
    isStudySlot: Boolean(row.is_study_slot),
    isRecurring: Boolean(row.is_recurring),
    startTime: String(row.start_time).slice(0, 5),
    endTime: String(row.end_time).slice(0, 5),
    termId: (row.term_id as string | null) ?? null,
    subjectId: (row.subject_id as string | null) ?? null,
    chapterId: (row.chapter_id as string | null) ?? null,
    notes: (row.notes as string) ?? "",
  };
}

function mapStudySession(row: Record<string, unknown>): StudySessionRecord {
  return {
    id: row.id as string,
    clientSessionId: (row.client_session_id as string | null) ?? null,
    termId: row.term_id as string,
    subjectId: row.subject_id as string,
    chapterId: (row.chapter_id as string | null) ?? null,
    taskId: (row.task_id as string | null) ?? null,
    category: row.category as StudyCategory,
    source: row.source as "timer" | "manual",
    startedAt: row.started_at as string,
    endedAt: row.ended_at as string,
    activeDurationSeconds: row.active_duration_seconds as number,
    pausedDurationSeconds: (row.paused_duration_seconds as number) ?? 0,
    notes: (row.notes as string) ?? "",
    createdAt: row.created_at as string,
  };
}

async function activateTermIfNotStarted(
  profileId: string,
  termId: string
): Promise<void> {
  const db = getSupabaseAdminClient();
  const { data: term } = await db
    .from("terms")
    .select("id, status, activated_at, start_date")
    .eq("id", termId)
    .eq("profile_id", profileId)
    .single();
  if (!term || term.status !== "not_started") return;

  await db
    .from("terms")
    .update({
      status: "active",
      activated_at: term.activated_at ?? new Date().toISOString(),
      start_date: term.start_date ?? toColomboDateString(),
    })
    .eq("id", termId)
    .eq("profile_id", profileId)
    .eq("status", "not_started");
}

// Lazily activates tasks whose planned start date has arrived (status ->
// in_progress) and activates their terms. Best-effort: skipped silently if the
// database has not run migration 004 yet (missing start_date column).
async function activateDueStartTasksForProfile(
  profileId: string
): Promise<void> {
  try {
    const db = getSupabaseAdminClient();
    const today = toColomboDateString();
    const { data: dueRows, error: fetchErr } = await db
      .from("tasks")
      .select("id, term_id")
      .eq("profile_id", profileId)
      .eq("status", "not_started")
      .not("start_date", "is", null)
      .lte("start_date", today);
    if (fetchErr || !dueRows || dueRows.length === 0) return;

    const { error: updErr } = await db
      .from("tasks")
      .update({
        status: "in_progress",
        updated_at: new Date().toISOString(),
      })
      .eq("profile_id", profileId)
      .eq("status", "not_started")
      .not("start_date", "is", null)
      .lte("start_date", today);
    if (updErr) return;

    const termIds = [
      ...new Set(dueRows.map((r) => r.term_id as string).filter(Boolean)),
    ];
    for (const termId of termIds) {
      await activateTermIfNotStarted(profileId, termId);
    }
  } catch {
    // Best-effort: never block task reads on auto-activation.
  }
}

function isMissingOptionalSleepColError(err: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!err) return false;
  const msg = err.message ?? "";
  return (
    err.code === "PGRST204" ||
    err.code === "42703" ||
    /evening_sleep_start|evening_sleep_end|night_sleep_manual_override|is_saved/i.test(
      msg
    )
  );
}

async function markDailyRecordSavedInDb(
  profileId: string,
  dailyRecordId: string
): Promise<void> {
  const db = getSupabaseAdminClient();
  const { error } = await db
    .from("daily_records")
    .update({ is_saved: true })
    .eq("id", dailyRecordId)
    .eq("profile_id", profileId);
  if (error && !isMissingOptionalSleepColError(error)) {
    throw wrapSupabaseError(error, "daily record saved flag");
  }
}

async function ensureDailyRecordsBatchInDb(
  profileId: string,
  dates: string[]
): Promise<
  Array<{
    id: string;
    record_date: string;
    notes: string;
    is_saved?: boolean;
  }>
> {
  if (dates.length === 0) return [];
  const uniqueDates = Array.from(new Set(dates));
  const db = getSupabaseAdminClient();

  const { data: existingRows, error: fetchErr } = await db
    .from("daily_records")
    .select("*")
    .eq("profile_id", profileId)
    .in("record_date", uniqueDates);
  if (fetchErr) throw wrapSupabaseError(fetchErr, "daily_records batch fetch");

  const byDate = new Map(
    (existingRows ?? []).map((r) => [String(r.record_date), r])
  );
  const missingDates = uniqueDates.filter((d) => !byDate.has(d));

  if (missingDates.length > 0) {
    const { data: insertedRows, error: insErr } = await db
      .from("daily_records")
      .upsert(
        missingDates.map((d) => ({
          profile_id: profileId,
          record_date: d,
          notes: "",
        })),
        { onConflict: "profile_id,record_date" }
      )
      .select("*");
    if (insErr) throw wrapSupabaseError(insErr, "daily_records batch upsert");

    const { data: settingsRow } = await db
      .from("user_settings")
      .select("routine_activities")
      .eq("profile_id", profileId)
      .limit(1)
      .maybeSingle();

    const templates =
      (settingsRow?.routine_activities as RoutineActivityTemplate[] | undefined) ??
      DEFAULT_ROUTINE_ACTIVITIES;

    const createdList = insertedRows ?? [];
    for (const r of createdList) {
      byDate.set(String(r.record_date), r);
    }

    const actInserts = createdList.flatMap((created) =>
      templates.map((tpl) => ({
        profile_id: profileId,
        daily_record_id: created.id,
        activity_key: tpl.key,
        activity_label: tpl.label,
        sort_order: tpl.sortOrder,
        is_time_entry: tpl.isTimeEntry,
        completed: false,
        actual_time: "",
        duration_minutes: null,
        notes: "",
      }))
    );

    const sleepInserts = createdList.map((created) => ({
      profile_id: profileId,
      daily_record_id: created.id,
      evening_sleep_minutes: 0,
      night_sleep_minutes: 0,
      sleeping_time: "",
      notes: "",
    }));

    await Promise.all([
      actInserts.length > 0
        ? db.from("daily_activity_entries").upsert(actInserts, {
            onConflict: "daily_record_id,activity_key",
            ignoreDuplicates: true,
          })
        : Promise.resolve(),
      sleepInserts.length > 0
        ? db.from("sleep_records").upsert(sleepInserts, {
            onConflict: "daily_record_id",
            ignoreDuplicates: true,
          })
        : Promise.resolve(),
    ]);
  }

  return dates
    .map((d) => byDate.get(d))
    .filter(
      (
        r
      ): r is {
        id: string;
        record_date: string;
        notes: string;
        is_saved?: boolean;
      } => Boolean(r)
    );
}

async function ensureDailyRecordInDb(
  profileId: string,
  date: string
): Promise<{
  id: string;
  record_date: string;
  notes: string;
  is_saved?: boolean;
}> {
  const rows = await ensureDailyRecordsBatchInDb(profileId, [date]);
  if (!rows[0]) {
    throw new Error(`Could not load daily record for ${date}.`);
  }
  return rows[0];
}

function parseSleepRowToDomain(
  dailyRecordId: string,
  sleepRow: Record<string, unknown> | null | undefined
): { sleep: SleepRecord; metaSaved: boolean } {
  if (!sleepRow) {
    return {
      sleep: {
        id: "",
        dailyRecordId,
        eveningSleepMinutes: 0,
        nightSleepMinutes: 0,
        sleepingTime: "",
        eveningSleepStart: "",
        eveningSleepEnd: "",
        nightSleepManualOverride: false,
        notes: "",
      },
      metaSaved: false,
    };
  }
  const { plainNotes, meta } = decodeSleepNotesWithMeta(
    sleepRow.notes as string | undefined
  );
  const eveningSleepStart =
    typeof sleepRow.evening_sleep_start === "string"
      ? sleepRow.evening_sleep_start
      : (meta.eveningSleepStart ?? "");
  const eveningSleepEnd =
    typeof sleepRow.evening_sleep_end === "string"
      ? sleepRow.evening_sleep_end
      : (meta.eveningSleepEnd ?? "");
  const nightSleepManualOverride =
    typeof sleepRow.night_sleep_manual_override === "boolean"
      ? sleepRow.night_sleep_manual_override
      : Boolean(meta.nightSleepManualOverride);

  return {
    sleep: {
      id: String(sleepRow.id ?? ""),
      dailyRecordId: String(sleepRow.daily_record_id ?? dailyRecordId),
      eveningSleepMinutes: Number(sleepRow.evening_sleep_minutes ?? 0),
      nightSleepMinutes: Number(sleepRow.night_sleep_minutes ?? 0),
      sleepingTime: String(sleepRow.sleeping_time ?? ""),
      eveningSleepStart,
      eveningSleepEnd,
      nightSleepManualOverride,
      notes: plainNotes,
    },
    metaSaved: Boolean(meta.isSaved),
  };
}

async function upsertSleepRecordRowInDb(
  profileId: string,
  dailyRecordId: string,
  patch: {
    eveningSleepMinutes?: number;
    nightSleepMinutes?: number;
    sleepingTime?: string;
    eveningSleepStart?: string;
    eveningSleepEnd?: string;
    nightSleepManualOverride?: boolean;
    notes?: string;
    markSaved?: boolean;
  }
): Promise<void> {
  const db = getSupabaseAdminClient();
  const { data: existingRow } = await db
    .from("sleep_records")
    .select("*")
    .eq("daily_record_id", dailyRecordId)
    .eq("profile_id", profileId)
    .maybeSingle();

  const existingDomain = parseSleepRowToDomain(
    dailyRecordId,
    (existingRow as Record<string, unknown> | null) ?? null
  );

  const nextStart =
    patch.eveningSleepStart !== undefined
      ? patch.eveningSleepStart
      : (existingDomain.sleep.eveningSleepStart ?? "");
  const nextEnd =
    patch.eveningSleepEnd !== undefined
      ? patch.eveningSleepEnd
      : (existingDomain.sleep.eveningSleepEnd ?? "");
  const nextManualOverride =
    patch.nightSleepManualOverride !== undefined
      ? patch.nightSleepManualOverride
      : Boolean(existingDomain.sleep.nightSleepManualOverride);
  const nextPlainNotes =
    patch.notes !== undefined ? patch.notes : existingDomain.sleep.notes;
  const nextMetaSaved = Boolean(patch.markSaved || existingDomain.metaSaved);

  const autoEvening = calculateEveningSleepMinutes(nextStart, nextEnd);
  let nextEveningMinutes = existingDomain.sleep.eveningSleepMinutes;
  if (patch.eveningSleepMinutes !== undefined) {
    nextEveningMinutes = Math.max(0, Math.round(patch.eveningSleepMinutes));
  } else if (autoEvening !== null) {
    nextEveningMinutes = autoEvening;
  }

  const basePayload: Record<string, unknown> = {
    profile_id: profileId,
    daily_record_id: dailyRecordId,
    evening_sleep_minutes: nextEveningMinutes,
    night_sleep_minutes:
      patch.nightSleepMinutes !== undefined
        ? Math.max(0, Math.round(patch.nightSleepMinutes))
        : existingDomain.sleep.nightSleepMinutes,
    sleeping_time:
      patch.sleepingTime !== undefined
        ? patch.sleepingTime
        : existingDomain.sleep.sleepingTime,
    notes: nextPlainNotes,
  };

  const extendedPayload: Record<string, unknown> = {
    ...basePayload,
    evening_sleep_start: nextStart,
    evening_sleep_end: nextEnd,
    night_sleep_manual_override: nextManualOverride,
  };

  const { error } = await db
    .from("sleep_records")
    .upsert(extendedPayload, { onConflict: "daily_record_id" });

  if (!error) return;
  if (!isMissingOptionalSleepColError(error)) {
    throw wrapSupabaseError(error, "sleep record upsert");
  }

  // Fallback for schemas that haven't applied 005_sleep_tracking.sql yet
  const fallbackPayload = {
    ...basePayload,
    notes: encodeSleepNotesWithMeta(nextPlainNotes, {
      eveningSleepStart: nextStart,
      eveningSleepEnd: nextEnd,
      nightSleepManualOverride: nextManualOverride,
      isSaved: nextMetaSaved,
    }),
  };
  const { error: fbErr } = await db
    .from("sleep_records")
    .upsert(fallbackPayload, { onConflict: "daily_record_id" });
  if (fbErr) throw wrapSupabaseError(fbErr, "sleep record fallback upsert");
}

async function syncOvernightSleepInDb(
  profileId: string,
  date: string
): Promise<void> {
  const db = getSupabaseAdminClient();
  const prevDate = addDaysToDateString(date, -1);
  const nextDate = addDaysToDateString(date, 1);

  const { data: drRows } = await db
    .from("daily_records")
    .select("id, record_date")
    .eq("profile_id", profileId)
    .in("record_date", [prevDate, date, nextDate]);

  if (!drRows || drRows.length === 0) return;
  const byDate = new Map(drRows.map((r) => [String(r.record_date), r.id as string]));
  const ids = drRows.map((r) => r.id as string);

  const [{ data: sleepRows }, { data: wakeRows }] = await Promise.all([
    db
      .from("sleep_records")
      .select("*")
      .eq("profile_id", profileId)
      .in("daily_record_id", ids),
    db
      .from("daily_activity_entries")
      .select("daily_record_id, actual_time")
      .eq("profile_id", profileId)
      .eq("activity_key", "wake_up_time")
      .in("daily_record_id", ids),
  ]);

  const sleepByRecordId = new Map(
    (sleepRows ?? []).map((s) => [
      String(s.daily_record_id),
      parseSleepRowToDomain(
        String(s.daily_record_id),
        s as Record<string, unknown>
      ).sleep,
    ])
  );
  const wakeByRecordId = new Map(
    (wakeRows ?? []).map((w) => [
      String(w.daily_record_id),
      String(w.actual_time ?? ""),
    ])
  );

  const syncPair = async (bedDate: string, wakeDate: string) => {
    const bedId = byDate.get(bedDate);
    const wakeId = byDate.get(wakeDate);
    if (!bedId || !wakeId) return;
    const bedSleep = sleepByRecordId.get(bedId);
    const wakeSleep = sleepByRecordId.get(wakeId);
    if (wakeSleep?.nightSleepManualOverride) return;

    const wakeTime = wakeByRecordId.get(wakeId) ?? "";
    const computed = calculateNightSleepMinutes(
      bedSleep?.sleepingTime ?? "",
      wakeTime
    );
    if (computed !== null && computed !== (wakeSleep?.nightSleepMinutes ?? 0)) {
      await upsertSleepRecordRowInDb(profileId, wakeId, {
        nightSleepMinutes: computed,
        nightSleepManualOverride: false,
      });
    }
  };

  await Promise.all([syncPair(prevDate, date), syncPair(date, nextDate)]);
}

async function buildDailyBundlesBatchFromDb(
  profileId: string,
  rows: Array<{
    id: string;
    record_date: string;
    notes: string;
    is_saved?: boolean;
  }>,
  subjects: SubjectRecord[],
  timerSessions: StudySessionRecord[]
): Promise<DailyRecordBundle[]> {
  if (rows.length === 0) return [];
  const db = getSupabaseAdminClient();
  const recordIds = rows.map((r) => r.id);
  const prevDates = Array.from(
    new Set(rows.map((r) => addDaysToDateString(r.record_date, -1)))
  );

  const [
    { data: acts, error: actsErr },
    { data: manual, error: manualErr },
    { data: sleepRows, error: sleepErr },
    { data: prevRecs },
  ] = await Promise.all([
    db
      .from("daily_activity_entries")
      .select("*")
      .eq("profile_id", profileId)
      .in("daily_record_id", recordIds)
      .order("sort_order", { ascending: true }),
    db
      .from("daily_study_entries")
      .select("*")
      .eq("profile_id", profileId)
      .in("daily_record_id", recordIds),
    db
      .from("sleep_records")
      .select("*")
      .eq("profile_id", profileId)
      .in("daily_record_id", recordIds),
    db
      .from("daily_records")
      .select("id, record_date")
      .eq("profile_id", profileId)
      .in("record_date", prevDates),
  ]);

  if (actsErr) throw wrapSupabaseError(actsErr, "daily_activity_entries fetch");
  if (manualErr) throw wrapSupabaseError(manualErr, "daily_study_entries fetch");
  if (sleepErr) throw wrapSupabaseError(sleepErr, "sleep_records fetch");

  // Fetch sleeping_time for previous dates (some might not be in current batch)
  const prevIdToDate = new Map(
    (prevRecs ?? []).map((p) => [String(p.id), String(p.record_date)])
  );
  const missingPrevSleepIds = (prevRecs ?? [])
    .map((p) => String(p.id))
    .filter((id) => !recordIds.includes(id));

  const prevSleepingByDate = new Map<string, string>();
  if (missingPrevSleepIds.length > 0) {
    const { data: extraPrevSleeps } = await db
      .from("sleep_records")
      .select("daily_record_id, sleeping_time")
      .eq("profile_id", profileId)
      .in("daily_record_id", missingPrevSleepIds);
    for (const s of extraPrevSleeps ?? []) {
      const d = prevIdToDate.get(String(s.daily_record_id));
      if (d && s.sleeping_time) {
        prevSleepingByDate.set(d, String(s.sleeping_time));
      }
    }
  }

  const actsByRecordId = new Map<string, DailyActivityEntryRecord[]>();
  for (const a of acts ?? []) {
    const recId = String(a.daily_record_id);
    const list = actsByRecordId.get(recId) ?? [];
    list.push({
      id: a.id,
      dailyRecordId: a.daily_record_id,
      activityKey: a.activity_key,
      activityLabel: a.activity_label,
      sortOrder: a.sort_order,
      isTimeEntry: Boolean(a.is_time_entry),
      completed: Boolean(a.completed),
      actualTime: a.actual_time ?? "",
      durationMinutes: a.duration_minutes ?? null,
      notes: a.notes ?? "",
    });
    actsByRecordId.set(recId, list);
  }

  const manualByRecordId = new Map<string, DailyStudyEntryRecord[]>();
  for (const m of manual ?? []) {
    const recId = String(m.daily_record_id);
    const list = manualByRecordId.get(recId) ?? [];
    list.push({
      id: m.id,
      dailyRecordId: m.daily_record_id,
      subjectId: m.subject_id,
      category: m.category,
      durationMinutes: m.duration_minutes,
      notes: m.notes ?? "",
    });
    manualByRecordId.set(recId, list);
  }

  const sleepByRecordId = new Map<
    string,
    { sleep: SleepRecord; metaSaved: boolean }
  >();
  const recordDateById = new Map(rows.map((r) => [r.id, r.record_date]));
  for (const s of sleepRows ?? []) {
    const recId = String(s.daily_record_id);
    const parsed = parseSleepRowToDomain(recId, s as Record<string, unknown>);
    sleepByRecordId.set(recId, parsed);
    const d = recordDateById.get(recId);
    if (d && parsed.sleep.sleepingTime) {
      prevSleepingByDate.set(d, parsed.sleep.sleepingTime);
    }
  }

  // Pre-compute timer study breakdown ONCE across all timer sessions
  const timerByDate = aggregateStudyByDate({
    sessions: timerSessions.filter((s) => s.source === "timer"),
    manualDailyEntries: [],
    subjects,
  });

  // Also index individual session seconds per date + subject + category cleanly
  const timerCatsByDate = new Map<
    string,
    Record<string, Record<StudyCategory, number>>
  >();
  for (const row of rows) {
    const empty: Record<string, Record<StudyCategory, number>> = {};
    for (const s of subjects) {
      empty[s.id] = { mcq: 0, structure: 0, essay: 0, theory: 0 };
    }
    timerCatsByDate.set(row.record_date, empty);
  }

  if (timerByDate.size > 0) {
    for (const session of timerSessions) {
      if (session.source !== "timer") continue;
      const single = aggregateStudyByDate({
        sessions: [session],
        manualDailyEntries: [],
        subjects,
      });
      for (const [d, entry] of single.entries()) {
        const target = timerCatsByDate.get(d);
        if (target && target[session.subjectId]) {
          target[session.subjectId][session.category] += entry.totalSeconds;
        }
      }
    }
  }

  return rows.map((row) => {
    const rowActs = actsByRecordId.get(row.id) ?? [];
    const rowManual = manualByRecordId.get(row.id) ?? [];
    const parsedSleep =
      sleepByRecordId.get(row.id) ?? parseSleepRowToDomain(row.id, null);

    const prevDate = addDaysToDateString(row.record_date, -1);
    const previousDaySleepingTime = prevSleepingByDate.get(prevDate) ?? "";
    const wakeAct = rowActs.find((a) => a.activityKey === "wake_up_time");
    const autoNight = calculateNightSleepMinutes(
      previousDaySleepingTime,
      wakeAct?.actualTime ?? ""
    );

    const finalSleep: SleepRecord = {
      ...parsedSleep.sleep,
      nightSleepMinutes:
        !parsedSleep.sleep.nightSleepManualOverride && autoNight !== null
          ? autoNight
          : parsedSleep.sleep.nightSleepMinutes,
    };

    const isSaved =
      typeof row.is_saved === "boolean"
        ? row.is_saved || parsedSleep.metaSaved
        : Boolean(
            parsedSleep.metaSaved ||
              row.notes ||
              finalSleep.sleepingTime ||
              finalSleep.eveningSleepMinutes > 0 ||
              finalSleep.nightSleepMinutes > 0 ||
              rowManual.some((m) => m.durationMinutes > 0) ||
              rowActs.some((a) => a.completed || Boolean(a.actualTime))
          );

    return {
      id: row.id,
      recordDate: row.record_date,
      notes: row.notes ?? "",
      isSaved,
      previousDaySleepingTime,
      activities: rowActs,
      manualStudyEntries: rowManual,
      timerSecondsBySubjectCategory: timerCatsByDate.get(row.record_date) ?? {},
      sleep: finalSleep,
    };
  });
}

async function buildDailyBundleFromDb(
  profileId: string,
  row: { id: string; record_date: string; notes: string; is_saved?: boolean },
  subjects: SubjectRecord[],
  timerSessions: StudySessionRecord[]
): Promise<DailyRecordBundle> {
  const [bundle] = await buildDailyBundlesBatchFromDb(
    profileId,
    [row],
    subjects,
    timerSessions
  );
  return bundle;
}

export class SupabaseStudyHubRepository implements StudyHubRepository {
  readonly mode = "supabase" as const;

  async listSubjects(): Promise<SubjectRecord[]> {
    return ensureSubjectsSeeded();
  }

  async listExamSubjects(): Promise<SubjectRecord[]> {
    return ensureSubjectsSeeded({ includeCombinedMaths: true });
  }

  async signupProfile(input: CreateProfileInput): Promise<UserProfile> {
    const normalizedEmail = input.email.trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes("@")) {
      throw new Error("Please enter a valid email address.");
    }
    if (!input.password || input.password.length < 6) {
      throw new Error("Password must be at least 6 characters.");
    }
    if (!input.fullName.trim()) {
      throw new Error("Full name is required.");
    }

    const db = getSupabaseAdminClient();
    const { data: existing, error: checkErr } = await db
      .from("profiles")
      .select("id")
      .eq("email", normalizedEmail)
      .maybeSingle();
    if (checkErr) throw wrapSupabaseError(checkErr, "profiles lookup");
    if (existing) {
      throw new Error("An account with this email already exists.");
    }

    const { data: inserted, error: insErr } = await db
      .from("profiles")
      .insert({
        email: normalizedEmail,
        password_hash: hashPassword(input.password),
        full_name: input.fullName.trim(),
        address: input.address.trim(),
        phone_no: input.phoneNo.trim(),
        zip_code: input.zipCode.trim(),
        school: input.school.trim(),
        gender: input.gender === "Female" ? "Female" : "Male",
        date_of_birth: input.dateOfBirth ? input.dateOfBirth.trim() : null,
        nic: input.nic.trim(),
      })
      .select("*")
      .single();
    if (insErr) throw wrapSupabaseError(insErr, "profiles insert");

    const profile = mapProfile(inserted);
    await ensureProfileWorkspaceSeeded(profile.id);
    return profile;
  }

  async authenticateProfile(
    email: string,
    password: string
  ): Promise<UserProfile | null> {
    const normalizedEmail = email.trim().toLowerCase();
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("profiles")
      .select("*")
      .eq("email", normalizedEmail)
      .maybeSingle();
    if (error) throw wrapSupabaseError(error, "profiles login");
    if (!data) return null;
    if (!verifyPassword(password, String(data.password_hash ?? ""))) {
      return null;
    }
    const profile = mapProfile(data);
    await ensureProfileWorkspaceSeeded(profile.id);
    return profile;
  }

  async getProfileById(profileId: string): Promise<UserProfile | null> {
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("profiles")
      .select("*")
      .eq("id", profileId)
      .maybeSingle();
    if (error) throw wrapSupabaseError(error, "profiles fetch");
    return data ? mapProfile(data) : null;
  }

  async updateProfile(
    profileId: string,
    patch: UpdateProfileInput
  ): Promise<UserProfile> {
    const db = getSupabaseAdminClient();
    const payload: Record<string, unknown> = {};
    if (patch.fullName !== undefined && patch.fullName.trim()) {
      payload.full_name = patch.fullName.trim();
    }
    if (patch.address !== undefined) payload.address = patch.address.trim();
    if (patch.phoneNo !== undefined) payload.phone_no = patch.phoneNo.trim();
    if (patch.zipCode !== undefined) payload.zip_code = patch.zipCode.trim();
    if (patch.school !== undefined) payload.school = patch.school.trim();
    if (patch.gender !== undefined) {
      payload.gender = patch.gender === "Female" ? "Female" : "Male";
    }
    if (patch.dateOfBirth !== undefined) {
      payload.date_of_birth = patch.dateOfBirth
        ? patch.dateOfBirth.trim()
        : null;
    }
    if (patch.nic !== undefined) payload.nic = patch.nic.trim();

    const { data, error } = await db
      .from("profiles")
      .update(payload)
      .eq("id", profileId)
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "profiles update");
    return mapProfile(data);
  }

  async getDashboardSnapshot(profileId: string): Promise<DashboardSnapshot> {
    await ensureProfileWorkspaceSeeded(profileId);
    await activateDueStartTasksForProfile(profileId);
    const db = getSupabaseAdminClient();
    const todayDate = toColomboDateString();

    const [
      { data: subjRows },
      { data: termRows },
      { data: tsRows },
      { data: catRows },
      { data: unitRows },
      { data: unitPaperRows },
      { data: chRows },
      { data: taskRows },
      { data: sessionRows },
      { data: ttRows },
      { data: dailyRows },
      { data: manualRows },
      { data: settingsRow },
      { data: examRows },
    ] = await Promise.all([
      db.from("subjects").select("*").order("sort_order", { ascending: true }),
      db
        .from("terms")
        .select("*")
        .eq("profile_id", profileId)
        .order("term_number", { ascending: true }),
      db.from("term_subjects").select("*").eq("profile_id", profileId),
      db
        .from("chapter_practice_categories")
        .select("*")
        .eq("profile_id", profileId),
      db
        .from("chapter_units")
        .select("*")
        .eq("profile_id", profileId)
        .order("sort_order", { ascending: true }),
      db
        .from("unit_paper_entries")
        .select("*")
        .eq("profile_id", profileId)
        .order("row_index", { ascending: true }),
      db
        .from("chapters")
        .select("*")
        .eq("profile_id", profileId)
        .order("sort_order", { ascending: true }),
      db.from("tasks").select("*").eq("profile_id", profileId),
      db.from("study_sessions").select("*").eq("profile_id", profileId),
      db.from("timetable_sessions").select("*").eq("profile_id", profileId),
      db
        .from("daily_records")
        .select("id, record_date")
        .eq("profile_id", profileId),
      db.from("daily_study_entries").select("*").eq("profile_id", profileId),
      db
        .from("user_settings")
        .select("*")
        .eq("profile_id", profileId)
        .limit(1)
        .maybeSingle(),
      db
        .from("exams")
        .select("*")
        .eq("profile_id", profileId)
        .gte("exam_date", todayDate)
        .order("exam_date", { ascending: true })
        .limit(5),
    ]);

    const subjects = (subjRows ?? []).map(mapSubject);
    const termsRaw = (termRows ?? []).map(mapTerm);
    const termSubjects: TermSubjectRecord[] = (tsRows ?? []).map((r) => ({
      id: r.id,
      termId: r.term_id,
      subjectId: r.subject_id,
    }));
    const categories: PracticeCategoryRecord[] = (catRows ?? []).map((r) => ({
      id: r.id,
      termSubjectId: r.term_subject_id,
      sectionKey: r.section_key,
      name: r.name,
      slug: r.slug,
      sortOrder: r.sort_order,
    }));
    const chapterUnits = (unitRows ?? []).map(mapChapterUnit);
    const unitPaperEntries = (unitPaperRows ?? []).map(mapUnitPaperEntry);
    const chapters = (chRows ?? []).map(mapChapter);
    const tasks = (taskRows ?? []).map(mapTask);
    const sessions = (sessionRows ?? []).map(mapStudySession);
    const timetable = (ttRows ?? []).map(mapTimetable);

    const recordDateMap = new Map(
      (dailyRows ?? []).map((r) => [r.id as string, r.record_date as string])
    );
    const manualEntries = (manualRows ?? [])
      .map((m) => ({
        date: recordDateMap.get(m.daily_record_id) ?? "",
        subjectId: m.subject_id as string,
        category: m.category as StudyCategory,
        durationMinutes: m.duration_minutes as number,
      }))
      .filter((e) => Boolean(e.date));

    const studyByDate = aggregateStudyByDate({
      sessions,
      manualDailyEntries: manualEntries,
      subjects,
    });
    const todayStudy = studyByDate.get(todayDate);

    const { currentSlot, nextSlot } = getCurrentAndNextTimetableSlots({
      sessions: timetable,
      subjects,
      chapters,
    });

    const termMap = new Map(termsRaw.map((t) => [t.id, t]));
    const allSubjects = await ensureSubjectsSeeded({ includeCombinedMaths: true });
    const subjectMap = new Map(allSubjects.map((s) => [s.id, s]));
    const chapterMap = new Map(chapters.map((c) => [c.id, c]));
    const catMap = new Map(categories.map((c) => [c.id, c]));

    const enrichedTasks: EnrichedTask[] = tasks.map((t) => {
      const term = termMap.get(t.termId);
      const subj = subjectMap.get(t.subjectId);
      const chap = t.chapterId ? chapterMap.get(t.chapterId) : null;
      const cat = t.practiceCategoryId
        ? catMap.get(t.practiceCategoryId)
        : null;
      return {
        ...t,
        termName: term?.name ?? "Term",
        termNumber: term?.termNumber ?? 0,
        subjectSlug: subj?.slug ?? "physics",
        subjectName: subj?.name ?? "Subject",
        chapterName: chap?.name ?? null,
        practiceCategoryName: cat?.name ?? null,
        isOverdue: isTaskOverdue(t, todayDate),
      };
    });

    const terms = buildTermSummaries({
      terms: termsRaw,
      subjects,
      termSubjects,
      chapterUnits,
      unitPaperEntries,
      chapters,
      categories,
      tasks,
      sessions,
      todayDate,
    });

    const upcomingExams = (examRows ?? []).map((e) => {
      const subj = subjectMap.get(e.subject_id);
      return {
        id: e.id as string,
        name: e.name as string,
        examDate: e.exam_date as string,
        subjectName: subj?.name ?? "Subject",
        subjectSlug: subj?.slug ?? "physics",
      };
    });

    return {
      storageMode: "supabase",
      todayDate,
      todayStudySeconds: todayStudy?.totalSeconds ?? 0,
      todayTimerSeconds: todayStudy?.timerSeconds ?? 0,
      todayManualSeconds: todayStudy?.manualSeconds ?? 0,
      dailyTargetMinutes:
        (settingsRow?.daily_study_target_minutes as number) ??
        DEFAULT_DAILY_STUDY_TARGET_MINUTES,
      completedSessionsToday: todayStudy?.sessionCount ?? 0,
      subjectSecondsToday: todayStudy?.bySubject ?? emptySubjectNumbers(),
      currentSlot,
      nextSlot,
      tasks: enrichedTasks,
      terms,
      upcomingExams,
    };
  }

  async getAcademicWorkspace(profileId: string): Promise<AcademicWorkspaceData> {
    await ensureProfileWorkspaceSeeded(profileId);
    await activateDueStartTasksForProfile(profileId);
    const db = getSupabaseAdminClient();
    const [
      { data: subjRows, error: subjErr },
      { data: termRows, error: termErr },
      { data: tsRows, error: tsErr },
      { data: catRows, error: catErr },
      { data: unitRows, error: unitErr },
      { data: unitPaperRows, error: unitPaperErr },
      { data: chRows, error: chErr },
      { data: taskRows, error: taskErr },
      { data: sessRows, error: sessErr },
    ] = await Promise.all([
      db.from("subjects").select("*").order("sort_order", { ascending: true }),
      db
        .from("terms")
        .select("*")
        .eq("profile_id", profileId)
        .order("term_number", { ascending: true }),
      db.from("term_subjects").select("*").eq("profile_id", profileId),
      db
        .from("chapter_practice_categories")
        .select("*")
        .eq("profile_id", profileId)
        .order("sort_order", { ascending: true }),
      db
        .from("chapter_units")
        .select("*")
        .eq("profile_id", profileId)
        .order("sort_order", { ascending: true }),
      db
        .from("unit_paper_entries")
        .select("*")
        .eq("profile_id", profileId)
        .order("row_index", { ascending: true }),
      db
        .from("chapters")
        .select("*")
        .eq("profile_id", profileId)
        .order("sort_order", { ascending: true }),
      db.from("tasks").select("*").eq("profile_id", profileId),
      db.from("study_sessions").select("*").eq("profile_id", profileId),
    ]);

    if (subjErr) throw wrapSupabaseError(subjErr, "subjects");
    if (termErr) throw wrapSupabaseError(termErr, "terms");
    if (tsErr) throw wrapSupabaseError(tsErr, "term_subjects");
    if (catErr) throw wrapSupabaseError(catErr, "chapter_practice_categories");
    if (unitErr) throw wrapSupabaseError(unitErr, "chapter_units");
    if (unitPaperErr && !isMissingUnitPaperTableError(unitPaperErr)) {
      throw wrapSupabaseError(unitPaperErr, "unit_paper_entries");
    }
    if (chErr) throw wrapSupabaseError(chErr, "chapters");
    if (taskErr) throw wrapSupabaseError(taskErr, "tasks");
    if (sessErr) throw wrapSupabaseError(sessErr, "study_sessions");

    return {
      subjects: (subjRows ?? [])
        .map(mapSubject)
        .filter((s) => s.slug !== "combined-mathematics"),
      terms: (termRows ?? []).map(mapTerm),
      termSubjects: (tsRows ?? []).map((r) => ({
        id: r.id,
        termId: r.term_id,
        subjectId: r.subject_id,
      })),
      practiceCategories: (catRows ?? []).map((r) => ({
        id: r.id,
        termSubjectId: r.term_subject_id,
        sectionKey: r.section_key,
        name: r.name,
        slug: r.slug,
        sortOrder: r.sort_order,
      })),
      chapterUnits: (unitRows ?? []).map(mapChapterUnit),
      unitPaperEntries: (unitPaperRows ?? []).map(mapUnitPaperEntry),
      chapters: (chRows ?? []).map(mapChapter),
      tasks: (taskRows ?? []).map(mapTask),
      studySessions: (sessRows ?? []).map(mapStudySession),
    };
  }

  async updateTerm(
    profileId: string,
    id: string,
    patch: {
      name?: string;
      status?: TermStatus;
      startDate?: string | null;
      completionDate?: string | null;
      targetStartDate?: string | null;
      targetEndDate?: string | null;
    }
  ): Promise<TermRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { data: current, error: getErr } = await db
      .from("terms")
      .select("*")
      .eq("id", id)
      .eq("profile_id", profileId)
      .single();
    if (getErr || !current) throw new Error("Term not found.");

    const updatePayload: Record<string, unknown> = {};
    if (patch.name !== undefined && patch.name.trim()) {
      updatePayload.name = patch.name.trim();
    }
    if (patch.targetStartDate !== undefined) {
      updatePayload.target_start_date = patch.targetStartDate;
    }
    if (patch.targetEndDate !== undefined) {
      updatePayload.target_end_date = patch.targetEndDate;
    }
    if (patch.startDate !== undefined) updatePayload.start_date = patch.startDate;
    if (patch.completionDate !== undefined) {
      updatePayload.completion_date = patch.completionDate;
    }
    if (patch.status !== undefined) {
      updatePayload.status = patch.status;
      if (patch.status === "active") {
        if (!current.activated_at) {
          updatePayload.activated_at = new Date().toISOString();
        }
        if (!current.start_date) {
          updatePayload.start_date = toColomboDateString();
        }
      } else if (patch.status === "completed") {
        if (!current.activated_at) {
          updatePayload.activated_at = new Date().toISOString();
        }
        if (!current.start_date) {
          updatePayload.start_date = toColomboDateString();
        }
        if (!current.completion_date) {
          updatePayload.completion_date = toColomboDateString();
        }
      }
    }

    const { data: updated, error } = await db
      .from("terms")
      .update(updatePayload)
      .eq("id", id)
      .eq("profile_id", profileId)
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "terms update");
    return mapTerm(updated);
  }

  async createPracticeCategory(
    profileId: string,
    input: {
      termSubjectId: string;
      sectionKey?: SectionKey;
      name: string;
    }
  ): Promise<PracticeCategoryRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const sectionKey = input.sectionKey ?? "main";
    const { data: existing } = await db
      .from("chapter_practice_categories")
      .select("slug, sort_order")
      .eq("profile_id", profileId)
      .eq("term_subject_id", input.termSubjectId)
      .eq("section_key", sectionKey);

    const maxOrder = (existing ?? []).reduce(
      (m, r) => Math.max(m, r.sort_order as number),
      0
    );
    const baseSlug = slugify(input.name);
    const slug = (existing ?? []).some((r) => r.slug === baseSlug)
      ? `${baseSlug}-${Date.now()}`
      : baseSlug;

    const { data, error } = await db
      .from("chapter_practice_categories")
      .insert({
        profile_id: profileId,
        term_subject_id: input.termSubjectId,
        section_key: sectionKey,
        name: input.name.trim(),
        slug,
        sort_order: maxOrder + 1,
      })
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "practice category insert");
    return {
      id: data.id,
      termSubjectId: data.term_subject_id,
      sectionKey: data.section_key,
      name: data.name,
      slug: data.slug,
      sortOrder: data.sort_order,
    };
  }

  async updatePracticeCategory(
    profileId: string,
    id: string,
    patch: { name?: string; sortOrder?: number }
  ): Promise<PracticeCategoryRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const payload: Record<string, unknown> = {};
    if (patch.name !== undefined && patch.name.trim()) {
      payload.name = patch.name.trim();
    }
    if (patch.sortOrder !== undefined) payload.sort_order = patch.sortOrder;

    const { data, error } = await db
      .from("chapter_practice_categories")
      .update(payload)
      .eq("id", id)
      .eq("profile_id", profileId)
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "practice category update");
    return {
      id: data.id,
      termSubjectId: data.term_subject_id,
      sectionKey: data.section_key,
      name: data.name,
      slug: data.slug,
      sortOrder: data.sort_order,
    };
  }

  async reorderPracticeCategories(
    profileId: string,
    orderedIds: string[]
  ): Promise<void> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const results = await Promise.all(
      orderedIds.map((id, idx) =>
        db
          .from("chapter_practice_categories")
          .update({ sort_order: idx + 1 })
          .eq("id", id)
          .eq("profile_id", profileId)
      )
    );
    const firstErr = results.find((r) => r.error)?.error;
    if (firstErr) throw wrapSupabaseError(firstErr, "practice categories reorder");
  }

  async deletePracticeCategory(profileId: string, id: string): Promise<void> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { error } = await db
      .from("chapter_practice_categories")
      .delete()
      .eq("id", id)
      .eq("profile_id", profileId);
    if (error) throw wrapSupabaseError(error, "practice category delete");
  }

  async createChapterUnit(
    profileId: string,
    input: {
      termSubjectId: string;
      sectionKey?: SectionKey;
      name: string;
      notes?: string;
    }
  ): Promise<ChapterUnitRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const sectionKey = input.sectionKey ?? "main";
    const { data: existing } = await db
      .from("chapter_units")
      .select("sort_order")
      .eq("profile_id", profileId)
      .eq("term_subject_id", input.termSubjectId)
      .eq("section_key", sectionKey);

    const maxOrder = (existing ?? []).reduce(
      (m, r) => Math.max(m, r.sort_order as number),
      0
    );

    const { data, error } = await db
      .from("chapter_units")
      .insert({
        profile_id: profileId,
        term_subject_id: input.termSubjectId,
        section_key: sectionKey,
        name: input.name.trim(),
        notes: input.notes ?? "",
        sort_order: maxOrder + 1,
      })
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "chapter_units insert");
    return mapChapterUnit(data);
  }

  async updateChapterUnit(
    profileId: string,
    id: string,
    patch: { name?: string; notes?: string; sortOrder?: number }
  ): Promise<ChapterUnitRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const payload: Record<string, unknown> = {};
    if (patch.name !== undefined && patch.name.trim()) {
      payload.name = patch.name.trim();
    }
    if (patch.notes !== undefined) payload.notes = patch.notes;
    if (patch.sortOrder !== undefined) payload.sort_order = patch.sortOrder;

    const { data, error } = await db
      .from("chapter_units")
      .update(payload)
      .eq("id", id)
      .eq("profile_id", profileId)
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "chapter_units update");
    return mapChapterUnit(data);
  }

  async reorderChapterUnits(
    profileId: string,
    orderedIds: string[]
  ): Promise<void> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const results = await Promise.all(
      orderedIds.map((id, idx) =>
        db
          .from("chapter_units")
          .update({ sort_order: idx + 1 })
          .eq("id", id)
          .eq("profile_id", profileId)
      )
    );
    const firstErr = results.find((r) => r.error)?.error;
    if (firstErr) throw wrapSupabaseError(firstErr, "chapter_units reorder");
  }

  async deleteChapterUnit(profileId: string, id: string): Promise<void> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { error } = await db
      .from("chapter_units")
      .delete()
      .eq("id", id)
      .eq("profile_id", profileId);
    if (error) throw wrapSupabaseError(error, "chapter_units delete");
  }

  async upsertUnitPaperEntries(
    profileId: string,
    entries: Array<{
      unitId: string;
      paperType: UnitPaperType;
      rowIndex: number;
      paperYear?: string;
      mcqDone?: boolean;
      mcqNumber?: string;
      mcqNote?: string;
      structureDone?: boolean;
      essayDone?: boolean;
      notes?: string;
    }>
  ): Promise<UnitPaperEntryRecord[]> {
    await ensureProfileWorkspaceSeeded(profileId);
    const valid = entries.filter(
      (item) => item.unitId && item.rowIndex >= 1 && item.rowIndex <= 20
    );
    if (valid.length === 0) return [];
    const db = getSupabaseAdminClient();

    const unitIds = Array.from(new Set(valid.map((v) => v.unitId)));
    const { data: existingRows, error: fetchErr } = await db
      .from("unit_paper_entries")
      .select("*")
      .eq("profile_id", profileId)
      .in("unit_id", unitIds);
    if (fetchErr) {
      if (isMissingUnitPaperTableError(fetchErr)) {
        throw new Error(
          "Your Supabase database needs Migration 006 (unit_paper_entries). Open Supabase SQL Editor and run supabase/migrations/006_unit_paper_tracker.sql."
        );
      }
      throw wrapSupabaseError(fetchErr, "unit_paper_entries fetch");
    }

    const existingMap = new Map(
      (existingRows ?? []).map((r) => [
        `${r.unit_id}:${r.paper_type}:${r.row_index}`,
        mapUnitPaperEntry(r),
      ])
    );

    const rowsToUpsert = valid.map((item) => {
      const prev = existingMap.get(
        `${item.unitId}:${item.paperType}:${item.rowIndex}`
      );
      return {
        profile_id: profileId,
        unit_id: item.unitId,
        paper_type: item.paperType,
        row_index: item.rowIndex,
        paper_year:
          item.paperYear !== undefined
            ? item.paperYear
            : (prev?.paperYear ?? ""),
        mcq_done:
          item.mcqDone !== undefined ? item.mcqDone : (prev?.mcqDone ?? false),
        mcq_number:
          item.mcqNumber !== undefined
            ? item.mcqNumber
            : (prev?.mcqNumber ?? ""),
        mcq_note:
          item.mcqNote !== undefined ? item.mcqNote : (prev?.mcqNote ?? ""),
        structure_done:
          item.structureDone !== undefined
            ? item.structureDone
            : (prev?.structureDone ?? false),
        essay_done:
          item.essayDone !== undefined
            ? item.essayDone
            : (prev?.essayDone ?? false),
        notes: item.notes !== undefined ? item.notes : (prev?.notes ?? ""),
      };
    });

    const { data, error } = await db
      .from("unit_paper_entries")
      .upsert(rowsToUpsert, { onConflict: "unit_id,paper_type,row_index" })
      .select("*");
    if (error) throw wrapSupabaseError(error, "unit_paper_entries upsert");
    return (data ?? []).map(mapUnitPaperEntry);
  }

  async createChapter(
    profileId: string,
    input: {
      termSubjectId: string;
      sectionKey?: SectionKey;
      unitId?: string | null;
      parentChapterId?: string | null;
      name: string;
      notes?: string;
      targetDate?: string | null;
    }
  ): Promise<ChapterRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const sectionKey = input.sectionKey ?? "main";
    let resolvedUnitId = input.unitId || null;
    const parentChapterId = input.parentChapterId || null;
    if (parentChapterId && !resolvedUnitId) {
      const { data: parentRow } = await db
        .from("chapters")
        .select("unit_id")
        .eq("id", parentChapterId)
        .eq("profile_id", profileId)
        .maybeSingle();
      resolvedUnitId = (parentRow?.unit_id as string | null) ?? null;
    }

    const { data: existing, error: exErr } = await db
      .from("chapters")
      .select("sort_order")
      .eq("profile_id", profileId)
      .eq("term_subject_id", input.termSubjectId)
      .eq("section_key", sectionKey);
    if (exErr) throw wrapSupabaseError(exErr, "chapters sort lookup");
    const maxOrder = (existing ?? []).reduce(
      (m, r) => Math.max(m, r.sort_order as number),
      0
    );

    const { data, error } = await db
      .from("chapters")
      .insert({
        profile_id: profileId,
        term_subject_id: input.termSubjectId,
        section_key: sectionKey,
        unit_id: resolvedUnitId,
        parent_chapter_id: parentChapterId,
        name: input.name.trim(),
        learning_status: "not_started",
        completed_date: null,
        notes: input.notes ?? "",
        target_date: input.targetDate || null,
        sort_order: maxOrder + 1,
        category_completions: {},
      })
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "chapter insert");
    return mapChapter(data);
  }

  async updateChapter(
    profileId: string,
    id: string,
    patch: {
      unitId?: string | null;
      parentChapterId?: string | null;
      name?: string;
      learningStatus?: ChapterLearningStatus;
      completedDate?: string | null;
      notes?: string;
      targetDate?: string | null;
      sortOrder?: number;
      categoryCompletions?: Record<string, boolean>;
      categoryCompletionsPatch?: Record<string, boolean>;
    }
  ): Promise<ChapterRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { data: currentCh, error: chFetchErr } = await db
      .from("chapters")
      .select("*")
      .eq("id", id)
      .eq("profile_id", profileId)
      .maybeSingle();
    if (chFetchErr) throw wrapSupabaseError(chFetchErr, "chapter fetch");
    if (!currentCh) throw new Error("Chapter not found.");

    const payload: Record<string, unknown> = {};
    if (patch.unitId !== undefined) payload.unit_id = patch.unitId || null;
    if (patch.parentChapterId !== undefined) {
      payload.parent_chapter_id = patch.parentChapterId || null;
    }
    if (patch.name !== undefined && patch.name.trim()) {
      payload.name = patch.name.trim();
    }
    if (patch.learningStatus !== undefined) {
      payload.learning_status = patch.learningStatus;
    }
    if (patch.completedDate !== undefined) {
      payload.completed_date = patch.completedDate || null;
    }
    if (patch.notes !== undefined) payload.notes = patch.notes;
    if (patch.targetDate !== undefined) {
      payload.target_date = patch.targetDate || null;
    }
    if (patch.sortOrder !== undefined) payload.sort_order = patch.sortOrder;

    let mergedCompletions: Record<string, boolean> | null = null;
    if (patch.categoryCompletions !== undefined) {
      mergedCompletions = patch.categoryCompletions;
      payload.category_completions = mergedCompletions;
    } else if (patch.categoryCompletionsPatch !== undefined) {
      mergedCompletions = {
        ...((currentCh.category_completions as Record<string, boolean>) ?? {}),
        ...patch.categoryCompletionsPatch,
      };
      payload.category_completions = mergedCompletions;
    }

    const effectiveStatus =
      patch.learningStatus ?? (currentCh.learning_status as ChapterLearningStatus);
    const justCompleted =
      effectiveStatus === "completed" &&
      (currentCh.learning_status as ChapterLearningStatus) !== "completed";
    let compDate: string | null =
      patch.completedDate !== undefined
        ? patch.completedDate || null
        : ((currentCh.completed_date as string | null) ?? null);
    if (effectiveStatus === "completed" && !compDate) {
      compDate = toColomboDateString();
      payload.completed_date = compDate;
    }

    let data = currentCh;
    if (Object.keys(payload).length > 0) {
      const { data: updatedRow, error } = await db
        .from("chapters")
        .update(payload)
        .eq("id", id)
        .eq("profile_id", profileId)
        .select("*")
        .single();
      if (error) throw wrapSupabaseError(error, "chapter update");
      data = updatedRow;
    }

    const { data: ts } = await db
      .from("term_subjects")
      .select("term_id, subject_id")
      .eq("id", data.term_subject_id)
      .eq("profile_id", profileId)
      .single();

    if (
      mergedCompletions &&
      Object.values(mergedCompletions).some(Boolean) &&
      ts?.term_id
    ) {
      await activateTermIfNotStarted(profileId, ts.term_id);
    }

    // 3-4-7 Spaced Repetition Method: Schedule Revision #1 (+3 days) when chapter completed
    if (effectiveStatus === "completed" && compDate && ts) {
      await activateTermIfNotStarted(profileId, ts.term_id);
      const { data: existingRev1 } = await db
        .from("tasks")
        .select("*")
        .eq("profile_id", profileId)
        .eq("revision_chapter_id", data.id)
        .eq("revision_stage", 1)
        .maybeSingle();

      const { title, description, offsetDays } =
        getRevisionStageTitleAndDescription(1, data.name as string, compDate);
      const rev1Due = addDaysToDateString(compDate, offsetDays);

      if (!existingRev1) {
        const { error: revErr } = await db.from("tasks").insert({
          profile_id: profileId,
          term_id: ts.term_id,
          subject_id: ts.subject_id,
          chapter_id: data.id,
          practice_category_id: null,
          revision_chapter_id: data.id,
          revision_stage: 1,
          title,
          description,
          priority: "high",
          due_date: rev1Due,
          start_date: null,
          status: "not_started",
          completed_at: null,
        });
        if (revErr) throw wrapSupabaseError(revErr, "3-4-7 revision 1 insert");
      } else if (patch.completedDate && existingRev1.status !== "completed") {
        const { error: revUpdErr } = await db
          .from("tasks")
          .update({ due_date: rev1Due, description })
          .eq("id", existingRev1.id)
          .eq("profile_id", profileId);
        if (revUpdErr) throw wrapSupabaseError(revUpdErr, "3-4-7 revision 1 update");
      }
    }

    // Chapter completion auto-completes its linked non-revision tasks.
    if (justCompleted) {
      const { error: cascadeErr } = await db
        .from("tasks")
        .update({
          status: "completed",
          completed_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq("profile_id", profileId)
        .eq("chapter_id", data.id)
        .is("revision_stage", null)
        .neq("status", "completed");
      if (cascadeErr) {
        throw wrapSupabaseError(cascadeErr, "chapter task completion cascade");
      }
    }

    return mapChapter(data);
  }

  async reorderChapters(
    profileId: string,
    orderedIds: string[]
  ): Promise<void> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const results = await Promise.all(
      orderedIds.map((id, idx) =>
        db
          .from("chapters")
          .update({ sort_order: idx + 1 })
          .eq("id", id)
          .eq("profile_id", profileId)
      )
    );
    const firstErr = results.find((r) => r.error)?.error;
    if (firstErr) throw wrapSupabaseError(firstErr, "chapters reorder");
  }

  async deleteChapter(profileId: string, id: string): Promise<void> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { error } = await db
      .from("chapters")
      .delete()
      .eq("id", id)
      .eq("profile_id", profileId);
    if (error) throw wrapSupabaseError(error, "chapter delete");
  }

  async listTasks(profileId: string): Promise<TaskRecord[]> {
    await ensureProfileWorkspaceSeeded(profileId);
    await activateDueStartTasksForProfile(profileId);
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("tasks")
      .select("*")
      .eq("profile_id", profileId)
      .order("created_at", { ascending: false });
    if (error) throw wrapSupabaseError(error, "tasks list");
    return (data ?? []).map(mapTask);
  }

  async createTask(
    profileId: string,
    input: {
      termId: string;
      subjectId: string;
      chapterId?: string | null;
      practiceCategoryId?: string | null;
      revisionChapterId?: string | null;
      revisionStage?: RevisionStage | null;
      title: string;
      description?: string;
      priority?: TaskPriority;
      startDate?: string | null;
      dueDate?: string | null;
      status?: TaskStatus;
    }
  ): Promise<TaskRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const startDate = input.startDate || null;
    const status =
      input.status ??
      (startDate && startDate <= toColomboDateString()
        ? "in_progress"
        : "not_started");
    const { data, error } = await db
      .from("tasks")
      .insert({
        profile_id: profileId,
        term_id: input.termId,
        subject_id: input.subjectId,
        chapter_id: input.chapterId || null,
        practice_category_id: input.practiceCategoryId || null,
        revision_chapter_id: input.revisionChapterId || null,
        revision_stage: input.revisionStage ?? null,
        title: input.title.trim(),
        description: input.description ?? "",
        priority: input.priority ?? "medium",
        start_date: startDate,
        due_date: input.dueDate || null,
        status,
        completed_at: status === "completed" ? new Date().toISOString() : null,
      })
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "task insert");

    if (status === "in_progress" || status === "completed") {
      await activateTermIfNotStarted(profileId, input.termId);
    }
    return mapTask(data);
  }

  async updateTask(
    profileId: string,
    id: string,
    patch: {
      termId?: string;
      subjectId?: string;
      chapterId?: string | null;
      practiceCategoryId?: string | null;
      title?: string;
      description?: string;
      priority?: TaskPriority;
      startDate?: string | null;
      dueDate?: string | null;
      status?: TaskStatus;
    }
  ): Promise<TaskRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { data: prevTask } = await db
      .from("tasks")
      .select("*")
      .eq("id", id)
      .eq("profile_id", profileId)
      .single();
    if (!prevTask) throw new Error("Task not found.");

    const payload: Record<string, unknown> = {};
    if (patch.termId !== undefined) payload.term_id = patch.termId;
    if (patch.subjectId !== undefined) payload.subject_id = patch.subjectId;
    if (patch.chapterId !== undefined) payload.chapter_id = patch.chapterId || null;
    if (patch.practiceCategoryId !== undefined) {
      payload.practice_category_id = patch.practiceCategoryId || null;
    }
    if (patch.title !== undefined && patch.title.trim()) {
      payload.title = patch.title.trim();
    }
    if (patch.description !== undefined) payload.description = patch.description;
    if (patch.priority !== undefined) payload.priority = patch.priority;
    if (patch.startDate !== undefined) {
      payload.start_date = patch.startDate || null;
    }
    if (patch.dueDate !== undefined) payload.due_date = patch.dueDate || null;
    if (patch.status !== undefined) {
      payload.status = patch.status;
      payload.completed_at =
        patch.status === "completed" ? new Date().toISOString() : null;
    }

    const { data, error } = await db
      .from("tasks")
      .update(payload)
      .eq("id", id)
      .eq("profile_id", profileId)
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "task update");

    if (patch.status === "in_progress" || patch.status === "completed") {
      await activateTermIfNotStarted(profileId, data.term_id);
    }

    // 3-4-7 Spaced Repetition Method: Stage 1 completion -> Stage 2 (+4 days), Stage 2 completion -> Stage 3 (+7 days)
    const revChapterId = data.revision_chapter_id as string | null;
    const revStage = data.revision_stage as number | null;
    if (
      patch.status === "completed" &&
      prevTask.status !== "completed" &&
      revChapterId &&
      (revStage === 1 || revStage === 2)
    ) {
      const nextStage = (revStage + 1) as 2 | 3;
      const { data: existingNext } = await db
        .from("tasks")
        .select("id")
        .eq("profile_id", profileId)
        .eq("revision_chapter_id", revChapterId)
        .eq("revision_stage", nextStage)
        .maybeSingle();

      if (!existingNext) {
        const { data: chRow } = await db
          .from("chapters")
          .select("name")
          .eq("id", revChapterId)
          .eq("profile_id", profileId)
          .maybeSingle();
        const chName =
          (chRow?.name as string | undefined) ??
          String(data.title).replace(/^3-4-7 Revision #\d+ \(Day \+\d+\):\s*/, "");
        const today = toColomboDateString();
        const { title, description, offsetDays } =
          getRevisionStageTitleAndDescription(nextStage, chName, today);

        const { error: revNextErr } = await db.from("tasks").insert({
          profile_id: profileId,
          term_id: data.term_id,
          subject_id: data.subject_id,
          chapter_id: revChapterId,
          practice_category_id: null,
          revision_chapter_id: revChapterId,
          revision_stage: nextStage,
          title,
          description,
          priority: "high",
          due_date: addDaysToDateString(today, offsetDays),
          start_date: null,
          status: "not_started",
          completed_at: null,
        });
        if (revNextErr && revNextErr.code !== "23505") {
          throw wrapSupabaseError(revNextErr, `3-4-7 revision ${nextStage} insert`);
        }
      }
    }

    return mapTask(data);
  }

  async deleteTask(profileId: string, id: string): Promise<void> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { error } = await db
      .from("tasks")
      .delete()
      .eq("id", id)
      .eq("profile_id", profileId);
    if (error) throw wrapSupabaseError(error, "task delete");
  }

  async listTimetable(profileId: string): Promise<TimetableSessionRecord[]> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("timetable_sessions")
      .select("*")
      .eq("profile_id", profileId)
      .order("day_of_week", { ascending: true })
      .order("start_time", { ascending: true });
    if (error) throw wrapSupabaseError(error, "timetable list");
    return (data ?? []).map(mapTimetable);
  }

  async createTimetableSlot(
    profileId: string,
    input: {
      dayOfWeek: number;
      title: string;
      activityType: TimetableActivityType;
      isStudySlot: boolean;
      isRecurring?: boolean;
      startTime: string;
      endTime: string;
      termId?: string | null;
      subjectId?: string | null;
      chapterId?: string | null;
      notes?: string;
    }
  ): Promise<TimetableSessionRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("timetable_sessions")
      .insert({
        profile_id: profileId,
        day_of_week: input.dayOfWeek,
        title: input.title.trim(),
        activity_type: input.activityType,
        is_study_slot: input.isStudySlot,
        is_recurring: input.isRecurring ?? true,
        start_time: input.startTime,
        end_time: input.endTime,
        term_id: input.termId ?? null,
        subject_id: input.subjectId ?? null,
        chapter_id: input.chapterId ?? null,
        notes: input.notes ?? "",
      })
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "timetable insert");
    return mapTimetable(data);
  }

  async updateTimetableSlot(
    profileId: string,
    id: string,
    patch: Partial<Omit<TimetableSessionRecord, "id">>
  ): Promise<TimetableSessionRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const payload: Record<string, unknown> = {};
    if (patch.dayOfWeek !== undefined) payload.day_of_week = patch.dayOfWeek;
    if (patch.title !== undefined) payload.title = patch.title;
    if (patch.activityType !== undefined) {
      payload.activity_type = patch.activityType;
    }
    if (patch.isStudySlot !== undefined) {
      payload.is_study_slot = patch.isStudySlot;
    }
    if (patch.isRecurring !== undefined) {
      payload.is_recurring = patch.isRecurring;
    }
    if (patch.startTime !== undefined) payload.start_time = patch.startTime;
    if (patch.endTime !== undefined) payload.end_time = patch.endTime;
    if (patch.termId !== undefined) payload.term_id = patch.termId;
    if (patch.subjectId !== undefined) payload.subject_id = patch.subjectId;
    if (patch.chapterId !== undefined) payload.chapter_id = patch.chapterId;
    if (patch.notes !== undefined) payload.notes = patch.notes;

    const { data, error } = await db
      .from("timetable_sessions")
      .update(payload)
      .eq("id", id)
      .eq("profile_id", profileId)
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "timetable update");
    return mapTimetable(data);
  }

  async deleteTimetableSlot(profileId: string, id: string): Promise<void> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { error } = await db
      .from("timetable_sessions")
      .delete()
      .eq("id", id)
      .eq("profile_id", profileId);
    if (error) throw wrapSupabaseError(error, "timetable delete");
  }

  async resetTimetableToDefaults(
    profileId: string
  ): Promise<TimetableSessionRecord[]> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    await db
      .from("timetable_sessions")
      .delete()
      .eq("profile_id", profileId);

    const { data, error } = await db
      .from("timetable_sessions")
      .insert(
        PRELOADED_TIMETABLE.map((slot) => ({
          profile_id: profileId,
          day_of_week: slot.dayOfWeek,
          title: slot.title,
          activity_type: slot.activityType,
          is_study_slot: slot.isStudySlot,
          is_recurring: true,
          start_time: slot.startTime,
          end_time: slot.endTime,
          notes: "",
        }))
      )
      .select("*")
      .order("day_of_week", { ascending: true })
      .order("start_time", { ascending: true });
    if (error) throw wrapSupabaseError(error, "timetable reset");
    return (data ?? []).map(mapTimetable);
  }

  async getDailyRecord(
    profileId: string,
    date: string
  ): Promise<DailyRecordBundle> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const row = await ensureDailyRecordInDb(profileId, date);
    const [{ data: subjRows }, { data: sessRows }] = await Promise.all([
      db.from("subjects").select("*").order("sort_order", { ascending: true }),
      db
        .from("study_sessions")
        .select("*")
        .eq("profile_id", profileId)
        .eq("source", "timer"),
    ]);
    return buildDailyBundleFromDb(
      profileId,
      row,
      (subjRows ?? []).map(mapSubject),
      (sessRows ?? []).map(mapStudySession)
    );
  }

  async getWeeklyRecords(
    profileId: string,
    dates: string[]
  ): Promise<DailyRecordBundle[]> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const [rows, { data: subjRows }, { data: sessRows }] = await Promise.all([
      ensureDailyRecordsBatchInDb(profileId, dates),
      db.from("subjects").select("*").order("sort_order", { ascending: true }),
      db
        .from("study_sessions")
        .select("*")
        .eq("profile_id", profileId)
        .eq("source", "timer"),
    ]);
    const subjects = (subjRows ?? []).map(mapSubject);
    const sessions = (sessRows ?? []).map(mapStudySession);
    return buildDailyBundlesBatchFromDb(profileId, rows, subjects, sessions);
  }

  async updateDailyActivity(
    profileId: string,
    input: {
      date: string;
      activityKey: string;
      completed?: boolean;
      actualTime?: string;
      durationMinutes?: number | null;
      notes?: string;
    }
  ): Promise<DailyRecordBundle> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const row = await ensureDailyRecordInDb(profileId, input.date);
    const settings = await this.getUserSettings(profileId);
    const tpl = settings.routineActivities.find(
      (r) => r.key === input.activityKey
    );

    const payload: Record<string, unknown> = {
      profile_id: profileId,
      daily_record_id: row.id,
      activity_key: input.activityKey,
      activity_label: tpl?.label ?? input.activityKey,
      sort_order: tpl?.sortOrder ?? 99,
      is_time_entry: tpl?.isTimeEntry ?? false,
    };
    if (input.completed !== undefined) payload.completed = input.completed;
    if (input.actualTime !== undefined) payload.actual_time = input.actualTime;
    if (input.durationMinutes !== undefined) {
      payload.duration_minutes = input.durationMinutes;
    }
    if (input.notes !== undefined) payload.notes = input.notes;

    const { error } = await db
      .from("daily_activity_entries")
      .upsert(payload, { onConflict: "daily_record_id,activity_key" });
    if (error) throw wrapSupabaseError(error, "daily activity upsert");

    await Promise.all([
      markDailyRecordSavedInDb(profileId, row.id),
      upsertSleepRecordRowInDb(profileId, row.id, { markSaved: true }),
      input.activityKey === "wake_up_time"
        ? syncOvernightSleepInDb(profileId, input.date)
        : Promise.resolve(),
    ]);

    return this.getDailyRecord(profileId, input.date);
  }

  async upsertDailyManualStudy(
    profileId: string,
    input: {
      date: string;
      subjectId: string;
      category: StudyCategory;
      durationMinutes: number;
      notes?: string;
    }
  ): Promise<DailyRecordBundle> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const row = await ensureDailyRecordInDb(profileId, input.date);

    const { error } = await db.from("daily_study_entries").upsert(
      {
        profile_id: profileId,
        daily_record_id: row.id,
        subject_id: input.subjectId,
        category: input.category,
        duration_minutes: Math.max(0, Math.round(input.durationMinutes)),
        notes: input.notes ?? "",
      },
      { onConflict: "daily_record_id,subject_id,category" }
    );
    if (error) throw wrapSupabaseError(error, "daily study upsert");

    await Promise.all([
      markDailyRecordSavedInDb(profileId, row.id),
      upsertSleepRecordRowInDb(profileId, row.id, { markSaved: true }),
    ]);

    return this.getDailyRecord(profileId, input.date);
  }

  async updateDailySleep(
    profileId: string,
    input: {
      date: string;
      eveningSleepMinutes?: number;
      nightSleepMinutes?: number;
      sleepingTime?: string;
      eveningSleepStart?: string;
      eveningSleepEnd?: string;
      nightSleepManualOverride?: boolean;
      notes?: string;
    }
  ): Promise<DailyRecordBundle> {
    await ensureProfileWorkspaceSeeded(profileId);
    const row = await ensureDailyRecordInDb(profileId, input.date);

    await Promise.all([
      upsertSleepRecordRowInDb(profileId, row.id, {
        ...input,
        markSaved: true,
      }),
      markDailyRecordSavedInDb(profileId, row.id),
    ]);

    await syncOvernightSleepInDb(profileId, input.date);
    return this.getDailyRecord(profileId, input.date);
  }

  async updateDailyNotes(
    profileId: string,
    date: string,
    notes: string
  ): Promise<DailyRecordBundle> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const row = await ensureDailyRecordInDb(profileId, date);
    const { error } = await db
      .from("daily_records")
      .update({ notes })
      .eq("id", row.id)
      .eq("profile_id", profileId);
    if (error) throw wrapSupabaseError(error, "daily notes update");
    await Promise.all([
      markDailyRecordSavedInDb(profileId, row.id),
      upsertSleepRecordRowInDb(profileId, row.id, { markSaved: true }),
    ]);
    return this.getDailyRecord(profileId, date);
  }

  async saveDailyRecordBatch(
    profileId: string,
    input: DailyBatchUpdateInput
  ): Promise<DailyRecordBundle> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const row = await ensureDailyRecordInDb(profileId, input.date);

    const ops: Array<Promise<unknown>> = [];

    if (input.activities && input.activities.length > 0) {
      const settings = await this.getUserSettings(profileId);
      const tplMap = new Map(settings.routineActivities.map((t) => [t.key, t]));
      const activityRows = input.activities.map((act) => {
        const tpl = tplMap.get(act.activityKey);
        const payload: Record<string, unknown> = {
          profile_id: profileId,
          daily_record_id: row.id,
          activity_key: act.activityKey,
          activity_label: tpl?.label ?? act.activityKey,
          sort_order: tpl?.sortOrder ?? 99,
          is_time_entry: tpl?.isTimeEntry ?? false,
        };
        if (act.completed !== undefined) payload.completed = act.completed;
        if (act.actualTime !== undefined) payload.actual_time = act.actualTime;
        return payload;
      });
      ops.push(
        (async () => {
          const { error } = await db
            .from("daily_activity_entries")
            .upsert(activityRows, { onConflict: "daily_record_id,activity_key" });
          if (error) throw wrapSupabaseError(error, "batch activity upsert");
        })()
      );
    }

    if (input.manualStudy && input.manualStudy.length > 0) {
      const studyRows = input.manualStudy.map((ms) => ({
        profile_id: profileId,
        daily_record_id: row.id,
        subject_id: ms.subjectId,
        category: ms.category,
        duration_minutes: Math.max(0, Math.round(ms.durationMinutes)),
        notes: "",
      }));
      ops.push(
        (async () => {
          const { error } = await db
            .from("daily_study_entries")
            .upsert(studyRows, {
              onConflict: "daily_record_id,subject_id,category",
            });
          if (error) throw wrapSupabaseError(error, "batch manual study upsert");
        })()
      );
    }

    ops.push(
      upsertSleepRecordRowInDb(profileId, row.id, {
        ...(input.sleep ?? {}),
        markSaved: input.isSaved ?? true,
      })
    );

    if (input.notes !== undefined) {
      ops.push(
        (async () => {
          const { error } = await db
            .from("daily_records")
            .update({ notes: input.notes })
            .eq("id", row.id)
            .eq("profile_id", profileId);
          if (error) throw wrapSupabaseError(error, "batch daily notes update");
        })()
      );
    }

    ops.push(markDailyRecordSavedInDb(profileId, row.id));
    await Promise.all(ops);
    await syncOvernightSleepInDb(profileId, input.date);
    return this.getDailyRecord(profileId, input.date);
  }

  async getSleepAnalyticsRecords(
    profileId: string
  ): Promise<SleepAnalyticsDayInput[]> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const [
      { data: records, error: recErr },
      { data: wakeActs, error: actErr },
      { data: sleepRows, error: sleepErr },
    ] = await Promise.all([
      db
        .from("daily_records")
        .select("id, record_date")
        .eq("profile_id", profileId)
        .order("record_date", { ascending: true }),
      db
        .from("daily_activity_entries")
        .select("daily_record_id, actual_time")
        .eq("profile_id", profileId)
        .eq("activity_key", "wake_up_time"),
      db.from("sleep_records").select("*").eq("profile_id", profileId),
    ]);

    if (recErr) throw wrapSupabaseError(recErr, "sleep analytics records");
    if (actErr) throw wrapSupabaseError(actErr, "sleep analytics wake times");
    if (sleepErr) throw wrapSupabaseError(sleepErr, "sleep analytics sleeps");

    const wakeByRecordId = new Map(
      (wakeActs ?? []).map((w) => [
        String(w.daily_record_id),
        String(w.actual_time ?? ""),
      ])
    );
    const sleepByRecordId = new Map(
      (sleepRows ?? []).map((s) => [
        String(s.daily_record_id),
        parseSleepRowToDomain(
          String(s.daily_record_id),
          s as Record<string, unknown>
        ).sleep,
      ])
    );
    const sleepTimeByDate = new Map<string, string>();
    for (const rec of records ?? []) {
      const s = sleepByRecordId.get(String(rec.id));
      if (s?.sleepingTime) {
        sleepTimeByDate.set(String(rec.record_date), s.sleepingTime);
      }
    }

    return (records ?? []).map((rec) => {
      const recId = String(rec.id);
      const recordDate = String(rec.record_date);
      const s = sleepByRecordId.get(recId);
      const wakeUpTime = wakeByRecordId.get(recId) ?? "";
      const prevSleeping =
        sleepTimeByDate.get(addDaysToDateString(recordDate, -1)) ?? "";
      const autoNight = calculateNightSleepMinutes(prevSleeping, wakeUpTime);
      const nightSleepMinutes =
        !s?.nightSleepManualOverride && autoNight !== null
          ? autoNight
          : (s?.nightSleepMinutes ?? 0);

      return {
        recordDate,
        wakeUpTime,
        sleepingTime: s?.sleepingTime ?? "",
        nightSleepMinutes,
        eveningSleepMinutes: s?.eveningSleepMinutes ?? 0,
        eveningSleepStart: s?.eveningSleepStart ?? "",
        eveningSleepEnd: s?.eveningSleepEnd ?? "",
        nightSleepManualOverride: Boolean(s?.nightSleepManualOverride),
      };
    });
  }

  async listStudySessions(profileId: string): Promise<StudySessionRecord[]> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("study_sessions")
      .select("*")
      .eq("profile_id", profileId)
      .order("started_at", { ascending: false });
    if (error) throw wrapSupabaseError(error, "study_sessions list");
    return (data ?? []).map(mapStudySession);
  }

  async createStudySession(
    profileId: string,
    input: {
      clientSessionId?: string | null;
      termId: string;
      subjectId: string;
      chapterId?: string | null;
      taskId?: string | null;
      category: StudyCategory;
      source: "timer" | "manual";
      startedAt: string;
      endedAt: string;
      activeDurationSeconds: number;
      pausedDurationSeconds?: number;
      notes?: string;
    }
  ): Promise<StudySessionRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();

    if (input.clientSessionId) {
      const { data: existing } = await db
        .from("study_sessions")
        .select("*")
        .eq("profile_id", profileId)
        .eq("client_session_id", input.clientSessionId)
        .maybeSingle();
      if (existing) return mapStudySession(existing);
    }

    if (input.activeDurationSeconds <= 0) {
      throw new Error("Active study duration must be greater than zero.");
    }

    const { data, error } = await db
      .from("study_sessions")
      .insert({
        profile_id: profileId,
        client_session_id: input.clientSessionId ?? null,
        term_id: input.termId,
        subject_id: input.subjectId,
        chapter_id: input.chapterId ?? null,
        task_id: input.taskId ?? null,
        category: input.category,
        source: input.source,
        started_at: input.startedAt,
        ended_at: input.endedAt,
        active_duration_seconds: Math.round(input.activeDurationSeconds),
        paused_duration_seconds: Math.max(
          0,
          Math.round(input.pausedDurationSeconds ?? 0)
        ),
        notes: input.notes ?? "",
      })
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "study session insert");

    await activateTermIfNotStarted(profileId, input.termId);
    return mapStudySession(data);
  }

  async updateStudySession(
    profileId: string,
    id: string,
    patch: {
      termId?: string;
      subjectId?: string;
      chapterId?: string | null;
      taskId?: string | null;
      category?: StudyCategory;
      startedAt?: string;
      endedAt?: string;
      activeDurationSeconds?: number;
      notes?: string;
    }
  ): Promise<StudySessionRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const payload: Record<string, unknown> = {};
    if (patch.termId !== undefined) payload.term_id = patch.termId;
    if (patch.subjectId !== undefined) payload.subject_id = patch.subjectId;
    if (patch.chapterId !== undefined) payload.chapter_id = patch.chapterId;
    if (patch.taskId !== undefined) payload.task_id = patch.taskId;
    if (patch.category !== undefined) payload.category = patch.category;
    if (patch.startedAt !== undefined) payload.started_at = patch.startedAt;
    if (patch.endedAt !== undefined) payload.ended_at = patch.endedAt;
    if (patch.activeDurationSeconds !== undefined) {
      payload.active_duration_seconds = Math.max(
        1,
        Math.round(patch.activeDurationSeconds)
      );
    }
    if (patch.notes !== undefined) payload.notes = patch.notes;

    const { data, error } = await db
      .from("study_sessions")
      .update(payload)
      .eq("id", id)
      .eq("profile_id", profileId)
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "study session update");
    return mapStudySession(data);
  }

  async deleteStudySession(profileId: string, id: string): Promise<void> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { error } = await db
      .from("study_sessions")
      .delete()
      .eq("id", id)
      .eq("profile_id", profileId);
    if (error) throw wrapSupabaseError(error, "study session delete");
  }

  async listExams(profileId: string): Promise<ExamRecord[]> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("exams")
      .select("*, exam_results(*)")
      .eq("profile_id", profileId)
      .order("exam_date", { ascending: false });
    if (error) throw wrapSupabaseError(error, "exams list");

    return (data ?? []).map((row) => {
      const res = Array.isArray(row.exam_results)
        ? row.exam_results[0]
        : row.exam_results;
      const marksObtained = Number(res?.marks_obtained ?? 0);
      const totalMarks = Number(res?.total_marks ?? 100);
      const percentage = Number(
        res?.percentage ?? calculateExamPercentage(marksObtained, totalMarks)
      );
      return {
        id: row.id,
        name: row.name,
        examDate: row.exam_date,
        termId: row.term_id,
        subjectId: row.subject_id,
        notes: row.notes ?? "",
        marksObtained,
        totalMarks,
        percentage,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });
  }

  async createExam(
    profileId: string,
    input: {
      name: string;
      examDate: string;
      termId: string;
      subjectId: string;
      marksObtained: number;
      totalMarks: number;
      notes?: string;
    }
  ): Promise<ExamRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const percentage = calculateExamPercentage(
      input.marksObtained,
      input.totalMarks
    );
    const db = getSupabaseAdminClient();
    const { data: examRow, error: examErr } = await db
      .from("exams")
      .insert({
        profile_id: profileId,
        name: input.name.trim(),
        exam_date: input.examDate,
        term_id: input.termId,
        subject_id: input.subjectId,
        notes: input.notes ?? "",
      })
      .select("*")
      .single();
    if (examErr) throw wrapSupabaseError(examErr, "exam insert");

    const { error: resErr } = await db.from("exam_results").insert({
      profile_id: profileId,
      exam_id: examRow.id,
      marks_obtained: input.marksObtained,
      total_marks: input.totalMarks,
    });
    if (resErr) {
      await db
        .from("exams")
        .delete()
        .eq("id", examRow.id)
        .eq("profile_id", profileId);
      throw wrapSupabaseError(resErr, "exam_results insert");
    }

    return {
      id: examRow.id,
      name: examRow.name,
      examDate: examRow.exam_date,
      termId: examRow.term_id,
      subjectId: examRow.subject_id,
      notes: examRow.notes ?? "",
      marksObtained: input.marksObtained,
      totalMarks: input.totalMarks,
      percentage,
      createdAt: examRow.created_at,
      updatedAt: examRow.updated_at,
    };
  }

  async updateExam(
    profileId: string,
    id: string,
    patch: {
      name?: string;
      examDate?: string;
      termId?: string;
      subjectId?: string;
      marksObtained?: number;
      totalMarks?: number;
      notes?: string;
    }
  ): Promise<ExamRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { data: existing, error: fetchErr } = await db
      .from("exams")
      .select("*, exam_results(*)")
      .eq("id", id)
      .eq("profile_id", profileId)
      .single();
    if (fetchErr || !existing) throw new Error("Examination not found.");

    const curRes = Array.isArray(existing.exam_results)
      ? existing.exam_results[0]
      : existing.exam_results;

    const nextObtained =
      patch.marksObtained ?? Number(curRes?.marks_obtained ?? 0);
    const nextTotal = patch.totalMarks ?? Number(curRes?.total_marks ?? 100);
    const percentage = calculateExamPercentage(nextObtained, nextTotal);

    const examPayload: Record<string, unknown> = {};
    if (patch.name !== undefined && patch.name.trim()) {
      examPayload.name = patch.name.trim();
    }
    if (patch.examDate !== undefined) examPayload.exam_date = patch.examDate;
    if (patch.termId !== undefined) examPayload.term_id = patch.termId;
    if (patch.subjectId !== undefined) examPayload.subject_id = patch.subjectId;
    if (patch.notes !== undefined) examPayload.notes = patch.notes;

    let updatedExam = existing;
    if (Object.keys(examPayload).length > 0) {
      const { data, error } = await db
        .from("exams")
        .update(examPayload)
        .eq("id", id)
        .eq("profile_id", profileId)
        .select("*")
        .single();
      if (error) throw wrapSupabaseError(error, "exam update");
      updatedExam = data;
    }

    if (patch.marksObtained !== undefined || patch.totalMarks !== undefined) {
      const { error } = await db.from("exam_results").upsert(
        {
          profile_id: profileId,
          exam_id: id,
          marks_obtained: nextObtained,
          total_marks: nextTotal,
        },
        { onConflict: "exam_id" }
      );
      if (error) throw wrapSupabaseError(error, "exam_results upsert");
    }

    return {
      id: updatedExam.id,
      name: updatedExam.name,
      examDate: updatedExam.exam_date,
      termId: updatedExam.term_id,
      subjectId: updatedExam.subject_id,
      notes: updatedExam.notes ?? "",
      marksObtained: nextObtained,
      totalMarks: nextTotal,
      percentage,
      createdAt: updatedExam.created_at,
      updatedAt: updatedExam.updated_at,
    };
  }

  async deleteExam(profileId: string, id: string): Promise<void> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { error } = await db
      .from("exams")
      .delete()
      .eq("id", id)
      .eq("profile_id", profileId);
    if (error) throw wrapSupabaseError(error, "exam delete");
  }

  async getNotificationPreferences(
    profileId: string
  ): Promise<NotificationPreferencesRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("notification_preferences")
      .select("*")
      .eq("profile_id", profileId)
      .limit(1)
      .single();
    if (error) throw wrapSupabaseError(error, "notification_preferences");
    return {
      id: data.id,
      timetableReminders: Boolean(data.timetable_reminders),
      studySessionReminders: Boolean(data.study_session_reminders),
      pendingTaskReminders: Boolean(data.pending_task_reminders),
      overdueTaskNotifications: Boolean(data.overdue_task_notifications),
      examReminders: Boolean(data.exam_reminders),
      reminderLeadMinutes: data.reminder_lead_minutes,
    };
  }

  async updateNotificationPreferences(
    profileId: string,
    patch: Partial<Omit<NotificationPreferencesRecord, "id">>
  ): Promise<NotificationPreferencesRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const current = await this.getNotificationPreferences(profileId);
    const db = getSupabaseAdminClient();
    const payload: Record<string, unknown> = {};
    if (patch.timetableReminders !== undefined) {
      payload.timetable_reminders = patch.timetableReminders;
    }
    if (patch.studySessionReminders !== undefined) {
      payload.study_session_reminders = patch.studySessionReminders;
    }
    if (patch.pendingTaskReminders !== undefined) {
      payload.pending_task_reminders = patch.pendingTaskReminders;
    }
    if (patch.overdueTaskNotifications !== undefined) {
      payload.overdue_task_notifications = patch.overdueTaskNotifications;
    }
    if (patch.examReminders !== undefined) {
      payload.exam_reminders = patch.examReminders;
    }
    if (patch.reminderLeadMinutes !== undefined) {
      payload.reminder_lead_minutes = patch.reminderLeadMinutes;
    }

    const { data, error } = await db
      .from("notification_preferences")
      .update(payload)
      .eq("id", current.id)
      .eq("profile_id", profileId)
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "notification_preferences update");
    return {
      id: data.id,
      timetableReminders: Boolean(data.timetable_reminders),
      studySessionReminders: Boolean(data.study_session_reminders),
      pendingTaskReminders: Boolean(data.pending_task_reminders),
      overdueTaskNotifications: Boolean(data.overdue_task_notifications),
      examReminders: Boolean(data.exam_reminders),
      reminderLeadMinutes: data.reminder_lead_minutes,
    };
  }

  async listPushSubscriptions(
    profileId: string
  ): Promise<PushSubscriptionRecord[]> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("push_subscriptions")
      .select("*")
      .eq("profile_id", profileId)
      .order("created_at", { ascending: false });
    if (error) throw wrapSupabaseError(error, "push_subscriptions list");
    return (data ?? []).map((r) => ({
      id: r.id,
      endpoint: r.endpoint,
      p256dh: r.p256dh,
      auth: r.auth,
      userAgent: r.user_agent ?? "",
      createdAt: r.created_at,
    }));
  }

  async savePushSubscription(
    profileId: string,
    input: {
      endpoint: string;
      p256dh: string;
      auth: string;
      userAgent?: string;
    }
  ): Promise<PushSubscriptionRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("push_subscriptions")
      .upsert(
        {
          profile_id: profileId,
          endpoint: input.endpoint,
          p256dh: input.p256dh,
          auth: input.auth,
          user_agent: input.userAgent ?? "",
        },
        { onConflict: "profile_id,endpoint" }
      )
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "push_subscriptions upsert");
    return {
      id: data.id,
      endpoint: data.endpoint,
      p256dh: data.p256dh,
      auth: data.auth,
      userAgent: data.user_agent ?? "",
      createdAt: data.created_at,
    };
  }

  async deletePushSubscription(
    profileId: string,
    endpoint: string
  ): Promise<void> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    await db
      .from("push_subscriptions")
      .delete()
      .eq("profile_id", profileId)
      .eq("endpoint", endpoint);
  }

  async getUserSettings(profileId: string): Promise<UserSettingsRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("user_settings")
      .select("*")
      .eq("profile_id", profileId)
      .limit(1)
      .single();
    if (error) throw wrapSupabaseError(error, "user_settings");
    return {
      id: data.id,
      theme: data.theme,
      timezone: data.timezone,
      dailyStudyTargetMinutes: data.daily_study_target_minutes,
      routineActivities:
        (data.routine_activities as RoutineActivityTemplate[]) ??
        DEFAULT_ROUTINE_ACTIVITIES,
    };
  }

  async updateUserSettings(
    profileId: string,
    patch: {
      theme?: "dark" | "light";
      timezone?: string;
      dailyStudyTargetMinutes?: number;
      routineActivities?: RoutineActivityTemplate[];
    }
  ): Promise<UserSettingsRecord> {
    await ensureProfileWorkspaceSeeded(profileId);
    const current = await this.getUserSettings(profileId);
    const db = getSupabaseAdminClient();
    const payload: Record<string, unknown> = {};
    if (patch.theme !== undefined) payload.theme = patch.theme;
    if (patch.timezone !== undefined) payload.timezone = patch.timezone;
    if (patch.dailyStudyTargetMinutes !== undefined) {
      payload.daily_study_target_minutes = Math.max(
        30,
        Math.min(1440, Math.round(patch.dailyStudyTargetMinutes))
      );
    }
    if (patch.routineActivities !== undefined) {
      payload.routine_activities = patch.routineActivities;
    }

    const { data, error } = await db
      .from("user_settings")
      .update(payload)
      .eq("id", current.id)
      .eq("profile_id", profileId)
      .select("*")
      .single();
    if (error) throw wrapSupabaseError(error, "user_settings update");

    return {
      id: data.id,
      theme: data.theme,
      timezone: data.timezone,
      dailyStudyTargetMinutes: data.daily_study_target_minutes,
      routineActivities:
        (data.routine_activities as RoutineActivityTemplate[]) ??
        DEFAULT_ROUTINE_ACTIVITIES,
    };
  }

  async exportAllData(profileId: string): Promise<Record<string, unknown>> {
    await ensureProfileWorkspaceSeeded(profileId);
    const db = getSupabaseAdminClient();
    const [
      profile,
      workspace,
      timetable,
      exams,
      settings,
      notif,
      { data: dailyRecRows },
      { data: dailyStudyRows },
    ] = await Promise.all([
      this.getProfileById(profileId),
      this.getAcademicWorkspace(profileId),
      this.listTimetable(profileId),
      this.listExams(profileId),
      this.getUserSettings(profileId),
      this.getNotificationPreferences(profileId),
      db
        .from("daily_records")
        .select("id, record_date, notes")
        .eq("profile_id", profileId),
      db.from("daily_study_entries").select("*").eq("profile_id", profileId),
    ]);

    return {
      exportedAt: new Date().toISOString(),
      mode: "supabase",
      profile,
      ...workspace,
      dailyRecords: (dailyRecRows ?? []).map((r) => ({
        id: r.id,
        recordDate: r.record_date,
        notes: r.notes ?? "",
      })),
      dailyStudyEntries: (dailyStudyRows ?? []).map((m) => ({
        id: m.id,
        dailyRecordId: m.daily_record_id,
        subjectId: m.subject_id,
        category: m.category,
        durationMinutes: m.duration_minutes,
        notes: m.notes ?? "",
      })),
      timetable,
      exams,
      settings,
      notificationPreferences: notif,
    };
  }
}

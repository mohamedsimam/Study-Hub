import {
  aggregateStudyByDate,
  buildTermSummaries,
  calculateExamPercentage,
  getCurrentAndNextTimetableSlots,
  isTaskOverdue,
} from "@/lib/analytics/calculations";
import {
  DEFAULT_DAILY_STUDY_TARGET_MINUTES,
  DEFAULT_PRACTICE_CATEGORIES,
  DEFAULT_ROUTINE_ACTIVITIES,
  DEFAULT_SUBJECTS,
  PRELOADED_TIMETABLE,
} from "@/lib/constants/defaults";
import { DEFAULT_TIMEZONE, toColomboDateString } from "@/lib/date/colombo";
import type { AcademicWorkspaceData, StudyHubRepository } from "@/lib/db/repository";
import { getSupabaseAdminClient } from "@/lib/supabase/server";
import type {
  ChapterLearningStatus,
  ChapterRecord,
  DailyActivityEntryRecord,
  DailyRecordBundle,
  DailyStudyEntryRecord,
  DashboardSnapshot,
  EnrichedTask,
  ExamRecord,
  NotificationPreferencesRecord,
  PracticeCategoryRecord,
  PushSubscriptionRecord,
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

let seedPromise: Promise<void> | null = null;

async function ensureSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = (async () => {
      const db = getSupabaseAdminClient();

      // 1. Academic Year
      const { data: existingYears, error: yearErr } = await db
        .from("academic_years")
        .select("id")
        .limit(1);
      if (yearErr) {
        if (yearErr.code === "PGRST205" || /schema cache/i.test(yearErr.message)) {
          throw new Error(
            "Supabase is connected, but the Study Hub tables are not installed. Open the Supabase SQL editor and run data/supabase-setup.sql, then restart the app."
          );
        }
        throw new Error(yearErr.message);
      }

      let academicYearId = existingYears?.[0]?.id as string | undefined;
      if (!academicYearId) {
        const { data: insertedYear, error: insYearErr } = await db
          .from("academic_years")
          .insert({
            name: "GCE A/L 2028 Academic Cycle",
            target_exam_at: "2028-08-01T00:00:00+05:30",
            is_active: true,
          })
          .select("id")
          .single();
        if (insYearErr) {
          if (
            insYearErr.code === "42501" ||
            /row-level security/i.test(insYearErr.message)
          ) {
            throw new Error(
              "Supabase RLS blocked the insert on academic_years. Either set SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SECRET_KEY) in .env.local, or run data/supabase-setup.sql in your Supabase SQL Editor so the x-study-hub-gate policy is installed."
            );
          }
          throw new Error(insYearErr.message);
        }
        academicYearId = insertedYear.id;
      }

      // 2. Subjects
      const { data: existingSubjects } = await db
        .from("subjects")
        .select("id, slug");
      if (!existingSubjects || existingSubjects.length === 0) {
        const { error } = await db.from("subjects").insert(
          DEFAULT_SUBJECTS.map((s) => ({
            slug: s.slug,
            name: s.name,
            color_hex: s.colorHex,
            sort_order: s.sortOrder,
          }))
        );
        if (error) throw new Error(error.message);
      }

      const { data: subjects } = await db
        .from("subjects")
        .select("id, slug")
        .order("sort_order", { ascending: true });

      // 3. Terms (1..6)
      const { data: existingTerms } = await db
        .from("terms")
        .select("id, term_number");
      if (!existingTerms || existingTerms.length === 0) {
        const { error } = await db.from("terms").insert(
          Array.from({ length: 6 }, (_, i) => ({
            academic_year_id: academicYearId,
            term_number: i + 1,
            name: `Term ${i + 1}`,
            status: "not_started",
          }))
        );
        if (error) throw new Error(error.message);
      }

      const { data: terms } = await db
        .from("terms")
        .select("id, term_number")
        .order("term_number", { ascending: true });

      // 4. Term Subjects + Default Practice Categories (idempotent upsert)
      if (terms && subjects) {
        const toInsert: Array<{ term_id: string; subject_id: string }> = [];
        for (const t of terms) {
          for (const s of subjects) {
            toInsert.push({ term_id: t.id, subject_id: s.id });
          }
        }
        const { error: tsErr } = await db
          .from("term_subjects")
          .upsert(toInsert, {
            onConflict: "term_id,subject_id",
            ignoreDuplicates: true,
          });
        if (tsErr) throw new Error(tsErr.message);

        const { data: allTs, error: fetchTsErr } = await db
          .from("term_subjects")
          .select("id, subject_id");
        if (fetchTsErr) throw new Error(fetchTsErr.message);

        const subjectSlugById = new Map(
          subjects.map((s) => [s.id as string, s.slug as string])
        );
        const catInserts: Array<{
          term_subject_id: string;
          section_key: SectionKey;
          name: string;
          slug: string;
          sort_order: number;
        }> = [];
        for (const ts of allTs ?? []) {
          const slug = subjectSlugById.get(ts.subject_id);
          const sectionKeys: SectionKey[] =
            slug === "combined-mathematics"
              ? ["pure-mathematics", "applied-mathematics"]
              : ["main"];
          for (const sectionKey of sectionKeys) {
            for (const cat of DEFAULT_PRACTICE_CATEGORIES) {
              catInserts.push({
                term_subject_id: ts.id,
                section_key: sectionKey,
                name: cat.name,
                slug: cat.slug,
                sort_order: cat.sortOrder,
              });
            }
          }
        }
        if (catInserts.length > 0) {
          const { error: catErr } = await db
            .from("chapter_practice_categories")
            .upsert(catInserts, {
              onConflict: "term_subject_id,section_key,slug",
              ignoreDuplicates: true,
            });
          if (catErr) throw new Error(catErr.message);
        }
      }

      // 5. Preloaded Timetable
      const { data: existingTt } = await db
        .from("timetable_sessions")
        .select("id")
        .limit(1);
      if (!existingTt || existingTt.length === 0) {
        const { error } = await db.from("timetable_sessions").insert(
          PRELOADED_TIMETABLE.map((slot) => ({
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
        if (error) throw new Error(error.message);
      }

      // 6. User Settings
      const { data: existingSettings } = await db
        .from("user_settings")
        .select("id")
        .limit(1);
      if (!existingSettings || existingSettings.length === 0) {
        const { error } = await db.from("user_settings").insert({
          theme: "dark",
          timezone: DEFAULT_TIMEZONE,
          daily_study_target_minutes: DEFAULT_DAILY_STUDY_TARGET_MINUTES,
          routine_activities: DEFAULT_ROUTINE_ACTIVITIES,
        });
        if (error) throw new Error(error.message);
      }

      // 7. Notification Preferences
      const { data: existingNotif } = await db
        .from("notification_preferences")
        .select("id")
        .limit(1);
      if (!existingNotif || existingNotif.length === 0) {
        const { error } = await db.from("notification_preferences").insert({
          timetable_reminders: true,
          study_session_reminders: true,
          pending_task_reminders: true,
          overdue_task_notifications: true,
          exam_reminders: true,
          reminder_lead_minutes: 15,
        });
        if (error) throw new Error(error.message);
      }
    })().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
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

function mapChapter(row: Record<string, unknown>): ChapterRecord {
  return {
    id: row.id as string,
    termSubjectId: row.term_subject_id as string,
    sectionKey: row.section_key as SectionKey,
    name: row.name as string,
    learningStatus: row.learning_status as ChapterLearningStatus,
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
  return {
    id: row.id as string,
    termId: row.term_id as string,
    subjectId: row.subject_id as string,
    chapterId: (row.chapter_id as string | null) ?? null,
    practiceCategoryId: (row.practice_category_id as string | null) ?? null,
    title: row.title as string,
    description: (row.description as string) ?? "",
    priority: row.priority as TaskPriority,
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

async function activateTermIfNotStarted(termId: string): Promise<void> {
  const db = getSupabaseAdminClient();
  const { data: term } = await db
    .from("terms")
    .select("id, status, activated_at, start_date")
    .eq("id", termId)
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
    .eq("status", "not_started");
}

async function ensureDailyRecordInDb(date: string): Promise<{
  id: string;
  record_date: string;
  notes: string;
}> {
  const db = getSupabaseAdminClient();
  const { data: existing } = await db
    .from("daily_records")
    .select("id, record_date, notes")
    .eq("record_date", date)
    .maybeSingle();

  if (existing) return existing;

  const { data: created, error } = await db
    .from("daily_records")
    .upsert({ record_date: date, notes: "" }, { onConflict: "record_date" })
    .select("id, record_date, notes")
    .single();
  if (error) throw new Error(error.message);

  const { data: settingsRow } = await db
    .from("user_settings")
    .select("routine_activities")
    .limit(1)
    .maybeSingle();

  const templates =
    (settingsRow?.routine_activities as RoutineActivityTemplate[] | undefined) ??
    DEFAULT_ROUTINE_ACTIVITIES;

  if (templates.length > 0) {
    await db.from("daily_activity_entries").upsert(
      templates.map((tpl) => ({
        daily_record_id: created.id,
        activity_key: tpl.key,
        activity_label: tpl.label,
        sort_order: tpl.sortOrder,
        is_time_entry: tpl.isTimeEntry,
        completed: false,
        actual_time: "",
        duration_minutes: null,
        notes: "",
      })),
      { onConflict: "daily_record_id,activity_key", ignoreDuplicates: true }
    );
  }

  await db.from("sleep_records").upsert(
    {
      daily_record_id: created.id,
      evening_sleep_minutes: 0,
      night_sleep_minutes: 0,
      sleeping_time: "",
      notes: "",
    },
    { onConflict: "daily_record_id", ignoreDuplicates: true }
  );

  return created;
}

async function buildDailyBundleFromDb(
  row: { id: string; record_date: string; notes: string },
  subjects: SubjectRecord[],
  timerSessions: StudySessionRecord[]
): Promise<DailyRecordBundle> {
  const db = getSupabaseAdminClient();
  const [{ data: acts }, { data: manual }, { data: sleepRow }] =
    await Promise.all([
      db
        .from("daily_activity_entries")
        .select("*")
        .eq("daily_record_id", row.id)
        .order("sort_order", { ascending: true }),
      db
        .from("daily_study_entries")
        .select("*")
        .eq("daily_record_id", row.id),
      db
        .from("sleep_records")
        .select("*")
        .eq("daily_record_id", row.id)
        .maybeSingle(),
    ]);

  const timerSecondsBySubjectCategory: Record<
    string,
    Record<StudyCategory, number>
  > = {};
  for (const s of subjects) {
    timerSecondsBySubjectCategory[s.id] = {
      mcq: 0,
      structure: 0,
      essay: 0,
      theory: 0,
    };
  }

  for (const session of timerSessions) {
    if (session.source !== "timer") continue;
    const map = aggregateStudyByDate({
      sessions: [session],
      manualDailyEntries: [],
      subjects,
    });
    const entry = map.get(row.record_date);
    if (entry && timerSecondsBySubjectCategory[session.subjectId]) {
      timerSecondsBySubjectCategory[session.subjectId][session.category] +=
        entry.totalSeconds;
    }
  }

  return {
    id: row.id,
    recordDate: row.record_date,
    notes: row.notes ?? "",
    activities: (acts ?? []).map(
      (a): DailyActivityEntryRecord => ({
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
      })
    ),
    manualStudyEntries: (manual ?? []).map(
      (m): DailyStudyEntryRecord => ({
        id: m.id,
        dailyRecordId: m.daily_record_id,
        subjectId: m.subject_id,
        category: m.category,
        durationMinutes: m.duration_minutes,
        notes: m.notes ?? "",
      })
    ),
    timerSecondsBySubjectCategory,
    sleep: sleepRow
      ? ({
          id: sleepRow.id,
          dailyRecordId: sleepRow.daily_record_id,
          eveningSleepMinutes: sleepRow.evening_sleep_minutes ?? 0,
          nightSleepMinutes: sleepRow.night_sleep_minutes ?? 0,
          sleepingTime: sleepRow.sleeping_time ?? "",
          notes: sleepRow.notes ?? "",
        } satisfies SleepRecord)
      : {
          id: "",
          dailyRecordId: row.id,
          eveningSleepMinutes: 0,
          nightSleepMinutes: 0,
          sleepingTime: "",
          notes: "",
        },
  };
}

export class SupabaseStudyHubRepository implements StudyHubRepository {
  readonly mode = "supabase" as const;

  async getDashboardSnapshot(): Promise<DashboardSnapshot> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const todayDate = toColomboDateString();

    const [
      { data: subjRows },
      { data: termRows },
      { data: tsRows },
      { data: catRows },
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
      db.from("terms").select("*").order("term_number", { ascending: true }),
      db.from("term_subjects").select("*"),
      db.from("chapter_practice_categories").select("*"),
      db.from("chapters").select("*").order("sort_order", { ascending: true }),
      db.from("tasks").select("*"),
      db.from("study_sessions").select("*"),
      db.from("timetable_sessions").select("*"),
      db.from("daily_records").select("id, record_date"),
      db.from("daily_study_entries").select("*"),
      db.from("user_settings").select("*").limit(1).maybeSingle(),
      db
        .from("exams")
        .select("*")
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
    const subjectMap = new Map(subjects.map((s) => [s.id, s]));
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
      subjectSecondsToday: todayStudy?.bySubject ?? {
        physics: 0,
        chemistry: 0,
        "combined-mathematics": 0,
      },
      currentSlot,
      nextSlot,
      tasks: enrichedTasks,
      terms,
      upcomingExams,
    };
  }

  async getAcademicWorkspace(): Promise<AcademicWorkspaceData> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const [
      { data: subjRows },
      { data: termRows },
      { data: tsRows },
      { data: catRows },
      { data: chRows },
      { data: taskRows },
      { data: sessRows },
    ] = await Promise.all([
      db.from("subjects").select("*").order("sort_order", { ascending: true }),
      db.from("terms").select("*").order("term_number", { ascending: true }),
      db.from("term_subjects").select("*"),
      db
        .from("chapter_practice_categories")
        .select("*")
        .order("sort_order", { ascending: true }),
      db.from("chapters").select("*").order("sort_order", { ascending: true }),
      db.from("tasks").select("*"),
      db.from("study_sessions").select("*"),
    ]);

    return {
      subjects: (subjRows ?? []).map(mapSubject),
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
      chapters: (chRows ?? []).map(mapChapter),
      tasks: (taskRows ?? []).map(mapTask),
      studySessions: (sessRows ?? []).map(mapStudySession),
    };
  }

  async updateTerm(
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
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { data: current, error: getErr } = await db
      .from("terms")
      .select("*")
      .eq("id", id)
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
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return mapTerm(updated);
  }

  async createPracticeCategory(input: {
    termSubjectId: string;
    sectionKey: SectionKey;
    name: string;
  }): Promise<PracticeCategoryRecord> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { data: existing } = await db
      .from("chapter_practice_categories")
      .select("slug, sort_order")
      .eq("term_subject_id", input.termSubjectId)
      .eq("section_key", input.sectionKey);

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
        term_subject_id: input.termSubjectId,
        section_key: input.sectionKey,
        name: input.name.trim(),
        slug,
        sort_order: maxOrder + 1,
      })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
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
    id: string,
    patch: { name?: string; sortOrder?: number }
  ): Promise<PracticeCategoryRecord> {
    await ensureSeeded();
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
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return {
      id: data.id,
      termSubjectId: data.term_subject_id,
      sectionKey: data.section_key,
      name: data.name,
      slug: data.slug,
      sortOrder: data.sort_order,
    };
  }

  async deletePracticeCategory(id: string): Promise<void> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { error } = await db
      .from("chapter_practice_categories")
      .delete()
      .eq("id", id);
    if (error) throw new Error(error.message);
  }

  async createChapter(input: {
    termSubjectId: string;
    sectionKey: SectionKey;
    name: string;
    notes?: string;
    targetDate?: string | null;
  }): Promise<ChapterRecord> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { data: existing } = await db
      .from("chapters")
      .select("sort_order")
      .eq("term_subject_id", input.termSubjectId)
      .eq("section_key", input.sectionKey);
    const maxOrder = (existing ?? []).reduce(
      (m, r) => Math.max(m, r.sort_order as number),
      0
    );

    const { data, error } = await db
      .from("chapters")
      .insert({
        term_subject_id: input.termSubjectId,
        section_key: input.sectionKey,
        name: input.name.trim(),
        learning_status: "not_started",
        notes: input.notes ?? "",
        target_date: input.targetDate ?? null,
        sort_order: maxOrder + 1,
        category_completions: {},
      })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return mapChapter(data);
  }

  async updateChapter(
    id: string,
    patch: {
      name?: string;
      learningStatus?: ChapterLearningStatus;
      notes?: string;
      targetDate?: string | null;
      sortOrder?: number;
      categoryCompletions?: Record<string, boolean>;
    }
  ): Promise<ChapterRecord> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const payload: Record<string, unknown> = {};
    if (patch.name !== undefined && patch.name.trim()) {
      payload.name = patch.name.trim();
    }
    if (patch.learningStatus !== undefined) {
      payload.learning_status = patch.learningStatus;
    }
    if (patch.notes !== undefined) payload.notes = patch.notes;
    if (patch.targetDate !== undefined) payload.target_date = patch.targetDate;
    if (patch.sortOrder !== undefined) payload.sort_order = patch.sortOrder;
    if (patch.categoryCompletions !== undefined) {
      payload.category_completions = patch.categoryCompletions;
    }

    const { data, error } = await db
      .from("chapters")
      .update(payload)
      .eq("id", id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);

    if (
      patch.categoryCompletions &&
      Object.values(patch.categoryCompletions).some(Boolean)
    ) {
      const { data: ts } = await db
        .from("term_subjects")
        .select("term_id")
        .eq("id", data.term_subject_id)
        .single();
      if (ts?.term_id) {
        await activateTermIfNotStarted(ts.term_id);
      }
    }

    return mapChapter(data);
  }

  async reorderChapters(orderedIds: string[]): Promise<void> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    await Promise.all(
      orderedIds.map((id, idx) =>
        db.from("chapters").update({ sort_order: idx + 1 }).eq("id", id)
      )
    );
  }

  async deleteChapter(id: string): Promise<void> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { error } = await db.from("chapters").delete().eq("id", id);
    if (error) throw new Error(error.message);
  }

  async listTasks(): Promise<TaskRecord[]> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("tasks")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map(mapTask);
  }

  async createTask(input: {
    termId: string;
    subjectId: string;
    chapterId?: string | null;
    practiceCategoryId?: string | null;
    title: string;
    description?: string;
    priority?: TaskPriority;
    dueDate?: string | null;
    status?: TaskStatus;
  }): Promise<TaskRecord> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const status = input.status ?? "not_started";
    const { data, error } = await db
      .from("tasks")
      .insert({
        term_id: input.termId,
        subject_id: input.subjectId,
        chapter_id: input.chapterId ?? null,
        practice_category_id: input.practiceCategoryId ?? null,
        title: input.title.trim(),
        description: input.description ?? "",
        priority: input.priority ?? "medium",
        due_date: input.dueDate ?? null,
        status,
        completed_at: status === "completed" ? new Date().toISOString() : null,
      })
      .select("*")
      .single();
    if (error) throw new Error(error.message);

    if (status === "in_progress" || status === "completed") {
      await activateTermIfNotStarted(input.termId);
    }
    return mapTask(data);
  }

  async updateTask(
    id: string,
    patch: {
      termId?: string;
      subjectId?: string;
      chapterId?: string | null;
      practiceCategoryId?: string | null;
      title?: string;
      description?: string;
      priority?: TaskPriority;
      dueDate?: string | null;
      status?: TaskStatus;
    }
  ): Promise<TaskRecord> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const payload: Record<string, unknown> = {};
    if (patch.termId !== undefined) payload.term_id = patch.termId;
    if (patch.subjectId !== undefined) payload.subject_id = patch.subjectId;
    if (patch.chapterId !== undefined) payload.chapter_id = patch.chapterId;
    if (patch.practiceCategoryId !== undefined) {
      payload.practice_category_id = patch.practiceCategoryId;
    }
    if (patch.title !== undefined && patch.title.trim()) {
      payload.title = patch.title.trim();
    }
    if (patch.description !== undefined) payload.description = patch.description;
    if (patch.priority !== undefined) payload.priority = patch.priority;
    if (patch.dueDate !== undefined) payload.due_date = patch.dueDate;
    if (patch.status !== undefined) {
      payload.status = patch.status;
      payload.completed_at =
        patch.status === "completed" ? new Date().toISOString() : null;
    }

    const { data, error } = await db
      .from("tasks")
      .update(payload)
      .eq("id", id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);

    if (patch.status === "in_progress" || patch.status === "completed") {
      await activateTermIfNotStarted(data.term_id);
    }

    return mapTask(data);
  }

  async deleteTask(id: string): Promise<void> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { error } = await db.from("tasks").delete().eq("id", id);
    if (error) throw new Error(error.message);
  }

  async listTimetable(): Promise<TimetableSessionRecord[]> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("timetable_sessions")
      .select("*")
      .order("day_of_week", { ascending: true })
      .order("start_time", { ascending: true });
    if (error) throw new Error(error.message);
    return (data ?? []).map(mapTimetable);
  }

  async createTimetableSlot(input: {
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
  }): Promise<TimetableSessionRecord> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("timetable_sessions")
      .insert({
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
    if (error) throw new Error(error.message);
    return mapTimetable(data);
  }

  async updateTimetableSlot(
    id: string,
    patch: Partial<Omit<TimetableSessionRecord, "id">>
  ): Promise<TimetableSessionRecord> {
    await ensureSeeded();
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
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return mapTimetable(data);
  }

  async deleteTimetableSlot(id: string): Promise<void> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { error } = await db
      .from("timetable_sessions")
      .delete()
      .eq("id", id);
    if (error) throw new Error(error.message);
  }

  async resetTimetableToDefaults(): Promise<TimetableSessionRecord[]> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    await db
      .from("timetable_sessions")
      .delete()
      .neq("id", "00000000-0000-0000-0000-000000000000");

    const { data, error } = await db
      .from("timetable_sessions")
      .insert(
        PRELOADED_TIMETABLE.map((slot) => ({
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
    if (error) throw new Error(error.message);
    return (data ?? []).map(mapTimetable);
  }

  async getDailyRecord(date: string): Promise<DailyRecordBundle> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const row = await ensureDailyRecordInDb(date);
    const [{ data: subjRows }, { data: sessRows }] = await Promise.all([
      db.from("subjects").select("*").order("sort_order", { ascending: true }),
      db.from("study_sessions").select("*").eq("source", "timer"),
    ]);
    return buildDailyBundleFromDb(
      row,
      (subjRows ?? []).map(mapSubject),
      (sessRows ?? []).map(mapStudySession)
    );
  }

  async getWeeklyRecords(dates: string[]): Promise<DailyRecordBundle[]> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const [{ data: subjRows }, { data: sessRows }] = await Promise.all([
      db.from("subjects").select("*").order("sort_order", { ascending: true }),
      db.from("study_sessions").select("*").eq("source", "timer"),
    ]);
    const subjects = (subjRows ?? []).map(mapSubject);
    const sessions = (sessRows ?? []).map(mapStudySession);

    const bundles: DailyRecordBundle[] = [];
    for (const date of dates) {
      const row = await ensureDailyRecordInDb(date);
      bundles.push(await buildDailyBundleFromDb(row, subjects, sessions));
    }
    return bundles;
  }

  async updateDailyActivity(input: {
    date: string;
    activityKey: string;
    completed?: boolean;
    actualTime?: string;
    durationMinutes?: number | null;
    notes?: string;
  }): Promise<DailyRecordBundle> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const row = await ensureDailyRecordInDb(input.date);

    const payload: Record<string, unknown> = {
      daily_record_id: row.id,
      activity_key: input.activityKey,
    };
    if (input.completed !== undefined) payload.completed = input.completed;
    if (input.actualTime !== undefined) payload.actual_time = input.actualTime;
    if (input.durationMinutes !== undefined) {
      payload.duration_minutes = input.durationMinutes;
    }
    if (input.notes !== undefined) payload.notes = input.notes;

    const { data: existing } = await db
      .from("daily_activity_entries")
      .select("id")
      .eq("daily_record_id", row.id)
      .eq("activity_key", input.activityKey)
      .maybeSingle();

    if (existing) {
      await db
        .from("daily_activity_entries")
        .update(payload)
        .eq("id", existing.id);
    } else {
      await db.from("daily_activity_entries").insert({
        ...payload,
        activity_label: input.activityKey,
        sort_order: 99,
      });
    }

    return this.getDailyRecord(input.date);
  }

  async upsertDailyManualStudy(input: {
    date: string;
    subjectId: string;
    category: StudyCategory;
    durationMinutes: number;
    notes?: string;
  }): Promise<DailyRecordBundle> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const row = await ensureDailyRecordInDb(input.date);

    const { error } = await db.from("daily_study_entries").upsert(
      {
        daily_record_id: row.id,
        subject_id: input.subjectId,
        category: input.category,
        duration_minutes: Math.max(0, Math.round(input.durationMinutes)),
        notes: input.notes ?? "",
      },
      { onConflict: "daily_record_id,subject_id,category" }
    );
    if (error) throw new Error(error.message);

    return this.getDailyRecord(input.date);
  }

  async updateDailySleep(input: {
    date: string;
    eveningSleepMinutes?: number;
    nightSleepMinutes?: number;
    sleepingTime?: string;
    notes?: string;
  }): Promise<DailyRecordBundle> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const row = await ensureDailyRecordInDb(input.date);

    const payload: Record<string, unknown> = {
      daily_record_id: row.id,
    };
    if (input.eveningSleepMinutes !== undefined) {
      payload.evening_sleep_minutes = Math.max(
        0,
        Math.round(input.eveningSleepMinutes)
      );
    }
    if (input.nightSleepMinutes !== undefined) {
      payload.night_sleep_minutes = Math.max(
        0,
        Math.round(input.nightSleepMinutes)
      );
    }
    if (input.sleepingTime !== undefined) {
      payload.sleeping_time = input.sleepingTime;
    }
    if (input.notes !== undefined) payload.notes = input.notes;

    const { error } = await db
      .from("sleep_records")
      .upsert(payload, { onConflict: "daily_record_id" });
    if (error) throw new Error(error.message);

    return this.getDailyRecord(input.date);
  }

  async updateDailyNotes(
    date: string,
    notes: string
  ): Promise<DailyRecordBundle> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const row = await ensureDailyRecordInDb(date);
    await db.from("daily_records").update({ notes }).eq("id", row.id);
    return this.getDailyRecord(date);
  }

  async listStudySessions(): Promise<StudySessionRecord[]> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("study_sessions")
      .select("*")
      .order("started_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map(mapStudySession);
  }

  async createStudySession(input: {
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
  }): Promise<StudySessionRecord> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();

    if (input.clientSessionId) {
      const { data: existing } = await db
        .from("study_sessions")
        .select("*")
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
    if (error) throw new Error(error.message);

    await activateTermIfNotStarted(input.termId);
    return mapStudySession(data);
  }

  async updateStudySession(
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
    await ensureSeeded();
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
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return mapStudySession(data);
  }

  async deleteStudySession(id: string): Promise<void> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { error } = await db.from("study_sessions").delete().eq("id", id);
    if (error) throw new Error(error.message);
  }

  async listExams(): Promise<ExamRecord[]> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("exams")
      .select("*, exam_results(*)")
      .order("exam_date", { ascending: false });
    if (error) throw new Error(error.message);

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

  async createExam(input: {
    name: string;
    examDate: string;
    termId: string;
    subjectId: string;
    marksObtained: number;
    totalMarks: number;
    notes?: string;
  }): Promise<ExamRecord> {
    await ensureSeeded();
    const percentage = calculateExamPercentage(
      input.marksObtained,
      input.totalMarks
    );
    const db = getSupabaseAdminClient();
    const { data: examRow, error: examErr } = await db
      .from("exams")
      .insert({
        name: input.name.trim(),
        exam_date: input.examDate,
        term_id: input.termId,
        subject_id: input.subjectId,
        notes: input.notes ?? "",
      })
      .select("*")
      .single();
    if (examErr) throw new Error(examErr.message);

    const { error: resErr } = await db.from("exam_results").insert({
      exam_id: examRow.id,
      marks_obtained: input.marksObtained,
      total_marks: input.totalMarks,
    });
    if (resErr) {
      await db.from("exams").delete().eq("id", examRow.id);
      throw new Error(resErr.message);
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
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { data: existing, error: fetchErr } = await db
      .from("exams")
      .select("*, exam_results(*)")
      .eq("id", id)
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
        .select("*")
        .single();
      if (error) throw new Error(error.message);
      updatedExam = data;
    }

    if (patch.marksObtained !== undefined || patch.totalMarks !== undefined) {
      const { error } = await db
        .from("exam_results")
        .upsert(
          {
            exam_id: id,
            marks_obtained: nextObtained,
            total_marks: nextTotal,
          },
          { onConflict: "exam_id" }
        );
      if (error) throw new Error(error.message);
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

  async deleteExam(id: string): Promise<void> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { error } = await db.from("exams").delete().eq("id", id);
    if (error) throw new Error(error.message);
  }

  async getNotificationPreferences(): Promise<NotificationPreferencesRecord> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("notification_preferences")
      .select("*")
      .limit(1)
      .single();
    if (error) throw new Error(error.message);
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
    patch: Partial<Omit<NotificationPreferencesRecord, "id">>
  ): Promise<NotificationPreferencesRecord> {
    await ensureSeeded();
    const current = await this.getNotificationPreferences();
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
      .select("*")
      .single();
    if (error) throw new Error(error.message);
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

  async listPushSubscriptions(): Promise<PushSubscriptionRecord[]> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("push_subscriptions")
      .select("*")
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      id: r.id,
      endpoint: r.endpoint,
      p256dh: r.p256dh,
      auth: r.auth,
      userAgent: r.user_agent ?? "",
      createdAt: r.created_at,
    }));
  }

  async savePushSubscription(input: {
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent?: string;
  }): Promise<PushSubscriptionRecord> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("push_subscriptions")
      .upsert(
        {
          endpoint: input.endpoint,
          p256dh: input.p256dh,
          auth: input.auth,
          user_agent: input.userAgent ?? "",
        },
        { onConflict: "endpoint" }
      )
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return {
      id: data.id,
      endpoint: data.endpoint,
      p256dh: data.p256dh,
      auth: data.auth,
      userAgent: data.user_agent ?? "",
      createdAt: data.created_at,
    };
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    await db.from("push_subscriptions").delete().eq("endpoint", endpoint);
  }

  async getUserSettings(): Promise<UserSettingsRecord> {
    await ensureSeeded();
    const db = getSupabaseAdminClient();
    const { data, error } = await db
      .from("user_settings")
      .select("*")
      .limit(1)
      .single();
    if (error) throw new Error(error.message);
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

  async updateUserSettings(patch: {
    theme?: "dark" | "light";
    timezone?: string;
    dailyStudyTargetMinutes?: number;
    routineActivities?: RoutineActivityTemplate[];
  }): Promise<UserSettingsRecord> {
    await ensureSeeded();
    const current = await this.getUserSettings();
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
      .select("*")
      .single();
    if (error) throw new Error(error.message);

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

  async exportAllData(): Promise<Record<string, unknown>> {
    await ensureSeeded();
    const [workspace, timetable, exams, settings, notif] = await Promise.all([
      this.getAcademicWorkspace(),
      this.listTimetable(),
      this.listExams(),
      this.getUserSettings(),
      this.getNotificationPreferences(),
    ]);
    return {
      exportedAt: new Date().toISOString(),
      mode: "supabase",
      ...workspace,
      timetable,
      exams,
      settings,
      notificationPreferences: notif,
    };
  }
}


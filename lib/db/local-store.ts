import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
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
import {
  calculateEveningSleepMinutes,
  calculateNightSleepMinutes,
  type SleepAnalyticsDayInput,
} from "@/lib/sleep/calculations";
import {
  getMissingDatabaseMessage,
  isReadOnlyServerlessRuntime,
} from "@/lib/supabase/server";
import type {
  AcademicWorkspaceData,
  DailyBatchUpdateInput,
  StudyHubRepository,
} from "@/lib/db/repository";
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

type WithProfile<T> = T & { profileId: string };

interface StoredLocalProfile extends UserProfile {
  passwordHash: string;
}

interface LocalDailyRecordRow {
  id: string;
  profileId: string;
  recordDate: string;
  notes: string;
  isSaved?: boolean;
  createdAt: string;
  updatedAt: string;
}

interface LocalAcademicYearRow {
  id: string;
  profileId: string;
  name: string;
}

interface LocalDatabaseState {
  subjects: SubjectRecord[];
  profiles: StoredLocalProfile[];
  academicYears: LocalAcademicYearRow[];
  terms: Array<WithProfile<TermRecord>>;
  termSubjects: Array<WithProfile<TermSubjectRecord>>;
  practiceCategories: Array<WithProfile<PracticeCategoryRecord>>;
  chapterUnits: Array<WithProfile<ChapterUnitRecord>>;
  unitPaperEntries: Array<WithProfile<UnitPaperEntryRecord>>;
  chapters: Array<WithProfile<ChapterRecord>>;
  tasks: Array<WithProfile<TaskRecord>>;
  timetableSessions: Array<WithProfile<TimetableSessionRecord>>;
  studySessions: Array<WithProfile<StudySessionRecord>>;
  dailyRecords: LocalDailyRecordRow[];
  dailyActivities: Array<WithProfile<DailyActivityEntryRecord>>;
  dailyStudyEntries: Array<WithProfile<DailyStudyEntryRecord>>;
  sleepRecords: Array<WithProfile<SleepRecord>>;
  exams: Array<WithProfile<ExamRecord>>;
  notificationPreferences: Array<WithProfile<NotificationPreferencesRecord>>;
  pushSubscriptions: Array<WithProfile<PushSubscriptionRecord>>;
  userSettings: Array<WithProfile<UserSettingsRecord>>;
}

function resolveDataFile(): string {
  const override = process.env.STUDY_HUB_DATA_FILE?.trim();
  if (override) return path.resolve(override);
  if (isReadOnlyServerlessRuntime()) {
    throw new Error(getMissingDatabaseMessage());
  }
  return path.join(process.cwd(), "data", "study-hub-local.json");
}

async function ensureLocalDataDir(filePath: string): Promise<void> {
  try {
    await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(filePath), {
      recursive: true,
    });
  } catch (err: unknown) {
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code?: string }).code)
        : "";
    if (
      isReadOnlyServerlessRuntime() ||
      code === "EROFS" ||
      code === "EACCES" ||
      code === "ENOENT"
    ) {
      throw new Error(getMissingDatabaseMessage());
    }
    throw err;
  }
}

let writeQueue: Promise<unknown> = Promise.resolve();

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || `cat-${Date.now()}`
  );
}

function createDefaultSubjects(): SubjectRecord[] {
  return DEFAULT_SUBJECTS.map((s) => ({
    id: crypto.randomUUID(),
    slug: s.slug,
    name: s.name,
    colorHex: s.colorHex,
    sortOrder: s.sortOrder,
  }));
}

function createEmptyState(): LocalDatabaseState {
  return {
    subjects: createDefaultSubjects(),
    profiles: [],
    academicYears: [],
    terms: [],
    termSubjects: [],
    practiceCategories: [],
    chapterUnits: [],
    unitPaperEntries: [],
    chapters: [],
    tasks: [],
    timetableSessions: [],
    studySessions: [],
    dailyRecords: [],
    dailyActivities: [],
    dailyStudyEntries: [],
    sleepRecords: [],
    exams: [],
    notificationPreferences: [],
    pushSubscriptions: [],
    userSettings: [],
  };
}

function toPublicProfile(row: StoredLocalProfile): UserProfile {
  const { passwordHash: _ignored, ...rest } = row;
  void _ignored;
  return rest;
}

function seedProfileData(state: LocalDatabaseState, profileId: string): void {
  const existingSlugs = new Set(state.subjects.map((s) => s.slug));
  for (const def of DEFAULT_SUBJECTS) {
    if (!existingSlugs.has(def.slug)) {
      state.subjects.push({
        id: crypto.randomUUID(),
        slug: def.slug,
        name: def.name,
        colorHex: def.colorHex,
        sortOrder: def.sortOrder,
      });
    }
  }
  state.subjects = state.subjects.sort((a, b) => a.sortOrder - b.sortOrder);

  const academicYearId = crypto.randomUUID();
  state.academicYears.push({
    id: academicYearId,
    profileId,
    name: "GCE A/L 2028 Academic Cycle",
  });

  const createdTerms: Array<WithProfile<TermRecord>> = Array.from(
    { length: 6 },
    (_, i) => ({
      id: crypto.randomUUID(),
      profileId,
      academicYearId,
      termNumber: i + 1,
      name: `Term ${i + 1}`,
      status: "not_started",
      startDate: null,
      completionDate: null,
      targetStartDate: null,
      targetEndDate: null,
      activatedAt: null,
    })
  );
  state.terms.push(...createdTerms);

  for (const term of createdTerms) {
    for (const subj of state.subjects.filter((s) => s.slug !== "combined-mathematics")) {
      const tsId = crypto.randomUUID();
      state.termSubjects.push({
        id: tsId,
        profileId,
        termId: term.id,
        subjectId: subj.id,
      });

      const cats = getDefaultPracticeCategoriesForSubject(subj.slug);
      for (const cat of cats) {
        state.practiceCategories.push({
          id: crypto.randomUUID(),
          profileId,
          termSubjectId: tsId,
          sectionKey: "main",
          name: cat.name,
          slug: cat.slug,
          sortOrder: cat.sortOrder,
        });
      }
    }
  }

  state.timetableSessions.push(
    ...PRELOADED_TIMETABLE.map((slot) => ({
      id: crypto.randomUUID(),
      profileId,
      dayOfWeek: slot.dayOfWeek,
      title: slot.title,
      activityType: slot.activityType,
      isStudySlot: slot.isStudySlot,
      isRecurring: true,
      startTime: slot.startTime,
      endTime: slot.endTime,
      termId: null,
      subjectId: null,
      chapterId: null,
      notes: "",
    }))
  );

  state.notificationPreferences.push({
    id: crypto.randomUUID(),
    profileId,
    timetableReminders: true,
    studySessionReminders: true,
    pendingTaskReminders: true,
    overdueTaskNotifications: true,
    examReminders: true,
    reminderLeadMinutes: 15,
  });

  state.userSettings.push({
    id: crypto.randomUUID(),
    profileId,
    theme: "dark",
    timezone: DEFAULT_TIMEZONE,
    dailyStudyTargetMinutes: DEFAULT_DAILY_STUDY_TARGET_MINUTES,
    routineActivities: DEFAULT_ROUTINE_ACTIVITIES,
  });
}

function normalizeState(raw: Partial<LocalDatabaseState>): LocalDatabaseState {
  const empty = createEmptyState();
  const state: LocalDatabaseState = {
    subjects:
      Array.isArray(raw.subjects) && raw.subjects.length > 0
        ? [...raw.subjects]
        : empty.subjects,
    profiles: Array.isArray(raw.profiles) ? raw.profiles : [],
    academicYears: Array.isArray(raw.academicYears) ? raw.academicYears : [],
    terms: Array.isArray(raw.terms) ? raw.terms : [],
    termSubjects: Array.isArray(raw.termSubjects) ? raw.termSubjects : [],
    practiceCategories: Array.isArray(raw.practiceCategories)
      ? raw.practiceCategories
      : [],
    chapterUnits: Array.isArray(raw.chapterUnits) ? raw.chapterUnits : [],
    unitPaperEntries: Array.isArray(raw.unitPaperEntries)
      ? raw.unitPaperEntries
      : [],
    chapters: Array.isArray(raw.chapters)
      ? raw.chapters.map((c) => ({
          ...c,
          unitId: c.unitId ?? null,
          parentChapterId: c.parentChapterId ?? null,
          completedDate: c.completedDate ?? null,
        }))
      : [],
    tasks: Array.isArray(raw.tasks)
      ? raw.tasks.map((t) => ({
          ...t,
          revisionChapterId: t.revisionChapterId ?? null,
          revisionStage: t.revisionStage ?? null,
          startDate: t.startDate ?? null,
        }))
      : [],
    timetableSessions: Array.isArray(raw.timetableSessions)
      ? raw.timetableSessions
      : [],
    studySessions: Array.isArray(raw.studySessions) ? raw.studySessions : [],
    dailyRecords: Array.isArray(raw.dailyRecords) ? raw.dailyRecords : [],
    dailyActivities: Array.isArray(raw.dailyActivities)
      ? raw.dailyActivities
      : [],
    dailyStudyEntries: Array.isArray(raw.dailyStudyEntries)
      ? raw.dailyStudyEntries
      : [],
    sleepRecords: Array.isArray(raw.sleepRecords) ? raw.sleepRecords : [],
    exams: Array.isArray(raw.exams) ? raw.exams : [],
    notificationPreferences: Array.isArray(raw.notificationPreferences)
      ? raw.notificationPreferences
      : [],
    pushSubscriptions: Array.isArray(raw.pushSubscriptions)
      ? raw.pushSubscriptions
      : [],
    userSettings: Array.isArray(raw.userSettings) ? raw.userSettings : [],
  };

  // Ensure Pure Mathematics & Applied Mathematics subjects exist and migrate any legacy combined-mathematics rows
  for (const def of DEFAULT_SUBJECTS) {
    if (!state.subjects.some((s) => s.slug === def.slug)) {
      state.subjects.push({
        id: crypto.randomUUID(),
        slug: def.slug,
        name: def.name,
        colorHex: def.colorHex,
        sortOrder: def.sortOrder,
      });
    }
  }
  const legacySubj = state.subjects.find(
    (s) => s.slug === "combined-mathematics"
  );
  const pureSubj = state.subjects.find((s) => s.slug === "pure-mathematics")!;
  const appliedSubj = state.subjects.find(
    (s) => s.slug === "applied-mathematics"
  )!;

  if (legacySubj) {
    const legacyTsRows = state.termSubjects.filter(
      (ts) => ts.subjectId === legacySubj.id
    );
    for (const lts of legacyTsRows) {
      let pureTs = state.termSubjects.find(
        (ts) => ts.termId === lts.termId && ts.subjectId === pureSubj.id
      );
      if (!pureTs) {
        pureTs = {
          id: crypto.randomUUID(),
          profileId: lts.profileId,
          termId: lts.termId,
          subjectId: pureSubj.id,
        };
        state.termSubjects.push(pureTs);
      }
      let appliedTs = state.termSubjects.find(
        (ts) => ts.termId === lts.termId && ts.subjectId === appliedSubj.id
      );
      if (!appliedTs) {
        appliedTs = {
          id: crypto.randomUUID(),
          profileId: lts.profileId,
          termId: lts.termId,
          subjectId: appliedSubj.id,
        };
        state.termSubjects.push(appliedTs);
      }

      for (const ch of state.chapters) {
        if (ch.termSubjectId === lts.id) {
          ch.termSubjectId =
            ch.sectionKey === "applied-mathematics" ? appliedTs.id : pureTs.id;
          ch.sectionKey = "main";
        }
      }
      for (const cat of state.practiceCategories) {
        if (cat.termSubjectId === lts.id) {
          cat.termSubjectId =
            cat.sectionKey === "applied-mathematics" ? appliedTs.id : pureTs.id;
          cat.sectionKey = "main";
          if (cat.slug === "mcq-practice") {
            cat.slug = "sirs-practice-q";
            cat.name = "Sir's Practice Q";
          }
        }
      }
    }
    for (const t of state.tasks) {
      if (t.subjectId === legacySubj.id) t.subjectId = pureSubj.id;
    }
    for (const s of state.studySessions) {
      if (s.subjectId === legacySubj.id) s.subjectId = pureSubj.id;
    }
    for (const tt of state.timetableSessions) {
      if (tt.subjectId === legacySubj.id) tt.subjectId = pureSubj.id;
    }
    for (const d of state.dailyStudyEntries) {
      if (d.subjectId === legacySubj.id) d.subjectId = pureSubj.id;
    }
    state.termSubjects = state.termSubjects.filter(
      (ts) => ts.subjectId !== legacySubj.id
    );
  }

  if (!state.subjects.some((s) => s.slug === "combined-mathematics")) {
    state.subjects.push({
      id: crypto.randomUUID(),
      slug: "combined-mathematics",
      name: "Combined Mathematics",
      colorHex: "#6366f1",
      sortOrder: 5,
    });
  }

  for (const cat of state.practiceCategories) {
    const ts = state.termSubjects.find((item) => item.id === cat.termSubjectId);
    if (
      ts &&
      (ts.subjectId === pureSubj.id || ts.subjectId === appliedSubj.id) &&
      cat.slug === "mcq-practice"
    ) {
      cat.slug = "sirs-practice-q";
      cat.name = "Sir's Practice Q";
    }
  }

  state.subjects.sort((a, b) => a.sortOrder - b.sortOrder);
  return state;
}

async function readState(): Promise<LocalDatabaseState> {
  const dataFile = resolveDataFile();
  await ensureLocalDataDir(dataFile);
  try {
    const raw = await fs.readFile(/*turbopackIgnore: true*/ dataFile, "utf8");
    return normalizeState(JSON.parse(raw) as Partial<LocalDatabaseState>);
  } catch (err: unknown) {
    const code =
      typeof err === "object" && err !== null && "code" in err
        ? String((err as { code?: string }).code)
        : "";
    if (code && code !== "ENOENT") {
      throw err;
    }
    const initial = createEmptyState();
    await fs.writeFile(
      /*turbopackIgnore: true*/ dataFile,
      JSON.stringify(initial, null, 2),
      "utf8"
    );
    return initial;
  }
}

async function mutateState<T>(
  fn: (state: LocalDatabaseState) => Promise<T> | T
): Promise<T> {
  const run = async () => {
    const state = await readState();
    const result = await fn(state);
    const dataFile = resolveDataFile();
    await ensureLocalDataDir(dataFile);
    await fs.writeFile(
      /*turbopackIgnore: true*/ dataFile,
      JSON.stringify(state, null, 2),
      "utf8"
    );
    return result;
  };
  const next = writeQueue.then(run, run);
  writeQueue = next.catch(() => undefined);
  return next;
}

function getProfileSettings(
  state: LocalDatabaseState,
  profileId: string
): WithProfile<UserSettingsRecord> {
  let row = state.userSettings.find((s) => s.profileId === profileId);
  if (!row) {
    row = {
      id: crypto.randomUUID(),
      profileId,
      theme: "dark",
      timezone: DEFAULT_TIMEZONE,
      dailyStudyTargetMinutes: DEFAULT_DAILY_STUDY_TARGET_MINUTES,
      routineActivities: DEFAULT_ROUTINE_ACTIVITIES,
    };
    state.userSettings.push(row);
  }
  return row;
}

function getProfileNotifPrefs(
  state: LocalDatabaseState,
  profileId: string
): WithProfile<NotificationPreferencesRecord> {
  let row = state.notificationPreferences.find(
    (n) => n.profileId === profileId
  );
  if (!row) {
    row = {
      id: crypto.randomUUID(),
      profileId,
      timetableReminders: true,
      studySessionReminders: true,
      pendingTaskReminders: true,
      overdueTaskNotifications: true,
      examReminders: true,
      reminderLeadMinutes: 15,
    };
    state.notificationPreferences.push(row);
  }
  return row;
}

function activateTermIfNeeded(
  state: LocalDatabaseState,
  profileId: string,
  termId: string
): void {
  const term = state.terms.find(
    (t) => t.id === termId && t.profileId === profileId
  );
  if (!term) return;
  if (term.status === "not_started") {
    term.status = "active";
    if (!term.activatedAt) {
      term.activatedAt = new Date().toISOString();
    }
    if (!term.startDate) {
      term.startDate = toColomboDateString();
    }
  }
}

function activateDueStartTasks(
  state: LocalDatabaseState,
  profileId: string
): boolean {
  const today = toColomboDateString();
  const now = new Date().toISOString();
  const affectedTermIds = new Set<string>();
  let changed = false;
  for (const task of state.tasks) {
    if (
      task.profileId === profileId &&
      task.status === "not_started" &&
      task.startDate != null &&
      task.startDate <= today
    ) {
      task.status = "in_progress";
      task.updatedAt = now;
      affectedTermIds.add(task.termId);
      changed = true;
    }
  }
  for (const termId of affectedTermIds) {
    activateTermIfNeeded(state, profileId, termId);
  }
  return changed;
}

async function activateDueStartTasksForProfile(
  profileId: string
): Promise<void> {
  const run = async () => {
    const state = await readState();
    if (!activateDueStartTasks(state, profileId)) return;
    const dataFile = resolveDataFile();
    await ensureLocalDataDir(dataFile);
    await fs.writeFile(
      /*turbopackIgnore: true*/ dataFile,
      JSON.stringify(state, null, 2),
      "utf8"
    );
  };
  const next = writeQueue.then(run, run);
  writeQueue = next.catch(() => undefined);
  await next;
}

function ensureDailyRecordRow(
  state: LocalDatabaseState,
  profileId: string,
  date: string
): LocalDailyRecordRow {
  let row = state.dailyRecords.find(
    (r) => r.profileId === profileId && r.recordDate === date
  );
  const now = new Date().toISOString();

  if (!row) {
    row = {
      id: crypto.randomUUID(),
      profileId,
      recordDate: date,
      notes: "",
      createdAt: now,
      updatedAt: now,
    };
    state.dailyRecords.push(row);

    const settings = getProfileSettings(state, profileId);
    for (const tpl of settings.routineActivities) {
      state.dailyActivities.push({
        id: crypto.randomUUID(),
        profileId,
        dailyRecordId: row.id,
        activityKey: tpl.key,
        activityLabel: tpl.label,
        sortOrder: tpl.sortOrder,
        isTimeEntry: tpl.isTimeEntry,
        completed: false,
        actualTime: "",
        durationMinutes: null,
        notes: "",
      });
    }

    state.sleepRecords.push({
      id: crypto.randomUUID(),
      profileId,
      dailyRecordId: row.id,
      eveningSleepMinutes: 0,
      nightSleepMinutes: 0,
      sleepingTime: "",
      eveningSleepStart: "",
      eveningSleepEnd: "",
      nightSleepManualOverride: false,
      notes: "",
    });
  }

  return row;
}

function getSleepRecordForDaily(
  state: LocalDatabaseState,
  profileId: string,
  dailyRecordId: string
): WithProfile<SleepRecord> | undefined {
  return state.sleepRecords.find(
    (s) => s.profileId === profileId && s.dailyRecordId === dailyRecordId
  );
}

function syncOvernightSleepInLocalState(
  state: LocalDatabaseState,
  profileId: string,
  date: string
): void {
  const applyForPair = (bedDate: string, wakeDate: string) => {
    const bedRow = state.dailyRecords.find(
      (r) => r.profileId === profileId && r.recordDate === bedDate
    );
    const wakeRow = state.dailyRecords.find(
      (r) => r.profileId === profileId && r.recordDate === wakeDate
    );
    if (!bedRow || !wakeRow) return;

    const bedSleep = getSleepRecordForDaily(state, profileId, bedRow.id);
    const wakeAct = state.dailyActivities.find(
      (a) =>
        a.profileId === profileId &&
        a.dailyRecordId === wakeRow.id &&
        a.activityKey === "wake_up_time"
    );
    const wakeSleep = getSleepRecordForDaily(state, profileId, wakeRow.id);
    if (!wakeSleep || wakeSleep.nightSleepManualOverride) return;

    const computed = calculateNightSleepMinutes(
      bedSleep?.sleepingTime ?? "",
      wakeAct?.actualTime ?? ""
    );
    if (computed !== null) {
      wakeSleep.nightSleepMinutes = computed;
    }
  };

  applyForPair(addDaysToDateString(date, -1), date);
  applyForPair(date, addDaysToDateString(date, 1));
}

function buildDailyBundle(
  state: LocalDatabaseState,
  profileId: string,
  row: LocalDailyRecordRow
): DailyRecordBundle {
  const activities = state.dailyActivities
    .filter((a) => a.profileId === profileId && a.dailyRecordId === row.id)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const manualStudyEntries = state.dailyStudyEntries.filter(
    (e) => e.profileId === profileId && e.dailyRecordId === row.id
  );

  const rawSleep =
    getSleepRecordForDaily(state, profileId, row.id) ?? {
      id: crypto.randomUUID(),
      dailyRecordId: row.id,
      eveningSleepMinutes: 0,
      nightSleepMinutes: 0,
      sleepingTime: "",
      eveningSleepStart: "",
      eveningSleepEnd: "",
      nightSleepManualOverride: false,
      notes: "",
    };

  const prevDate = addDaysToDateString(row.recordDate, -1);
  const prevRow = state.dailyRecords.find(
    (r) => r.profileId === profileId && r.recordDate === prevDate
  );
  const prevSleep = prevRow
    ? getSleepRecordForDaily(state, profileId, prevRow.id)
    : undefined;
  const previousDaySleepingTime = prevSleep?.sleepingTime ?? "";

  const wakeAct = activities.find((a) => a.activityKey === "wake_up_time");
  const autoNight = calculateNightSleepMinutes(
    previousDaySleepingTime,
    wakeAct?.actualTime ?? ""
  );
  const nightSleepMinutes =
    !rawSleep.nightSleepManualOverride && autoNight !== null
      ? autoNight
      : rawSleep.nightSleepMinutes;

  const sleep: SleepRecord = {
    ...rawSleep,
    nightSleepMinutes,
    eveningSleepStart: rawSleep.eveningSleepStart ?? "",
    eveningSleepEnd: rawSleep.eveningSleepEnd ?? "",
    nightSleepManualOverride: Boolean(rawSleep.nightSleepManualOverride),
  };

  const isSaved =
    row.isSaved !== undefined
      ? Boolean(row.isSaved)
      : Boolean(
          row.notes ||
            sleep.sleepingTime ||
            sleep.eveningSleepMinutes > 0 ||
            sleep.nightSleepMinutes > 0 ||
            manualStudyEntries.some((m) => m.durationMinutes > 0) ||
            activities.some((a) => a.completed || Boolean(a.actualTime))
        );

  const timerSecondsBySubjectCategory: Record<
    string,
    Record<StudyCategory, number>
  > = {};
  for (const subj of state.subjects.filter((s) => s.slug !== "combined-mathematics")) {
    timerSecondsBySubjectCategory[subj.id] = {
      mcq: 0,
      structure: 0,
      essay: 0,
      theory: 0,
    };
  }

  for (const session of state.studySessions) {
    if (session.profileId !== profileId || session.source !== "timer") continue;
    const singleMap = aggregateStudyByDate({
      sessions: [session],
      manualDailyEntries: [],
      subjects: state.subjects,
    });
    const dayEntry = singleMap.get(row.recordDate);
    if (!dayEntry) continue;
    const bucket = timerSecondsBySubjectCategory[session.subjectId];
    if (bucket) {
      bucket[session.category] += dayEntry.totalSeconds;
    }
  }

  return {
    id: row.id,
    recordDate: row.recordDate,
    notes: row.notes,
    isSaved,
    previousDaySleepingTime,
    activities,
    manualStudyEntries,
    timerSecondsBySubjectCategory,
    sleep,
  };
}

export class LocalStudyHubRepository implements StudyHubRepository {
  readonly mode = "local" as const;

  async listSubjects(): Promise<SubjectRecord[]> {
    const state = await readState();
    return state.subjects
      .filter((s) => s.slug !== "combined-mathematics")
      .sort((a, b) => a.sortOrder - b.sortOrder);
  }

  async listExamSubjects(): Promise<SubjectRecord[]> {
    const state = await mutateState((draft) => {
      if (!draft.subjects.some((s) => s.slug === "combined-mathematics")) {
        draft.subjects.push({
          id: crypto.randomUUID(),
          slug: "combined-mathematics",
          name: "Combined Mathematics",
          colorHex: "#6366f1",
          sortOrder: 5,
        });
      }
      return draft.subjects;
    });
    return [...state].sort(
      (a, b) =>
        EXAM_SUBJECT_SLUGS.indexOf(a.slug) - EXAM_SUBJECT_SLUGS.indexOf(b.slug)
    );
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

    return mutateState((state) => {
      const exists = state.profiles.some(
        (p) => p.email.toLowerCase() === normalizedEmail
      );
      if (exists) {
        throw new Error("An account with this email already exists.");
      }

      const now = new Date().toISOString();
      const profile: StoredLocalProfile = {
        id: crypto.randomUUID(),
        email: normalizedEmail,
        passwordHash: hashPassword(input.password),
        fullName: input.fullName.trim(),
        address: input.address.trim(),
        phoneNo: input.phoneNo.trim(),
        zipCode: input.zipCode.trim(),
        school: input.school.trim(),
        gender: input.gender === "Female" ? "Female" : "Male",
        dateOfBirth: input.dateOfBirth ? input.dateOfBirth.trim() : null,
        nic: input.nic.trim(),
        createdAt: now,
        updatedAt: now,
      };
      state.profiles.push(profile);
      seedProfileData(state, profile.id);
      return toPublicProfile(profile);
    });
  }

  async authenticateProfile(
    email: string,
    password: string
  ): Promise<UserProfile | null> {
    const normalizedEmail = email.trim().toLowerCase();
    const state = await readState();
    const found = state.profiles.find(
      (p) => p.email.toLowerCase() === normalizedEmail
    );
    if (!found) return null;
    if (!verifyPassword(password, found.passwordHash)) return null;
    return toPublicProfile(found);
  }

  async getProfileById(profileId: string): Promise<UserProfile | null> {
    const state = await readState();
    const found = state.profiles.find((p) => p.id === profileId);
    return found ? toPublicProfile(found) : null;
  }

  async updateProfile(
    profileId: string,
    patch: UpdateProfileInput
  ): Promise<UserProfile> {
    return mutateState((state) => {
      const profile = state.profiles.find((p) => p.id === profileId);
      if (!profile) throw new Error("Profile not found.");

      if (patch.fullName !== undefined && patch.fullName.trim()) {
        profile.fullName = patch.fullName.trim();
      }
      if (patch.address !== undefined) profile.address = patch.address.trim();
      if (patch.phoneNo !== undefined) profile.phoneNo = patch.phoneNo.trim();
      if (patch.zipCode !== undefined) profile.zipCode = patch.zipCode.trim();
      if (patch.school !== undefined) profile.school = patch.school.trim();
      if (patch.gender !== undefined) {
        profile.gender = patch.gender === "Female" ? "Female" : "Male";
      }
      if (patch.dateOfBirth !== undefined) {
        profile.dateOfBirth = patch.dateOfBirth
          ? patch.dateOfBirth.trim()
          : null;
      }
      if (patch.nic !== undefined) profile.nic = patch.nic.trim();
      profile.updatedAt = new Date().toISOString();

      return toPublicProfile(profile);
    });
  }

  async getDashboardSnapshot(profileId: string): Promise<DashboardSnapshot> {
    await activateDueStartTasksForProfile(profileId);
    const state = await readState();
    const todayDate = toColomboDateString();

    const pTerms = state.terms.filter((t) => t.profileId === profileId);
    const pTermSubjects = state.termSubjects.filter(
      (ts) => ts.profileId === profileId
    );
    const pCats = state.practiceCategories.filter(
      (c) => c.profileId === profileId
    );
    const pUnits = state.chapterUnits.filter((u) => u.profileId === profileId);
    const pUnitPapers = state.unitPaperEntries.filter(
      (p) => p.profileId === profileId
    );
    const pChapters = state.chapters.filter((c) => c.profileId === profileId);
    const pTasks = state.tasks.filter((t) => t.profileId === profileId);
    const pSessions = state.studySessions.filter(
      (s) => s.profileId === profileId
    );
    const pTimetable = state.timetableSessions.filter(
      (t) => t.profileId === profileId
    );
    const pDailyRecords = state.dailyRecords.filter(
      (r) => r.profileId === profileId
    );
    const pDailyStudy = state.dailyStudyEntries.filter(
      (e) => e.profileId === profileId
    );
    const pExams = state.exams.filter((e) => e.profileId === profileId);
    const settings = state.userSettings.find((s) => s.profileId === profileId);

    const dailyRecordDateMap = new Map(
      pDailyRecords.map((r) => [r.id, r.recordDate])
    );

    const manualEntries = pDailyStudy
      .map((e) => ({
        date: dailyRecordDateMap.get(e.dailyRecordId) ?? "",
        subjectId: e.subjectId,
        category: e.category,
        durationMinutes: e.durationMinutes,
      }))
      .filter((e) => Boolean(e.date));

    const studyByDate = aggregateStudyByDate({
      sessions: pSessions,
      manualDailyEntries: manualEntries,
      subjects: state.subjects,
    });

    const todayStudy = studyByDate.get(todayDate);

    const { currentSlot, nextSlot } = getCurrentAndNextTimetableSlots({
      sessions: pTimetable,
      subjects: state.subjects,
      chapters: pChapters,
    });

    const termMap = new Map(pTerms.map((t) => [t.id, t]));
    const subjectMap = new Map(state.subjects.map((s) => [s.id, s]));
    const chapterMap = new Map(pChapters.map((c) => [c.id, c]));
    const catMap = new Map(pCats.map((c) => [c.id, c]));

    const enrichedTasks: EnrichedTask[] = pTasks.map((t) => {
      const term = termMap.get(t.termId);
      const subj = subjectMap.get(t.subjectId);
      const chap = t.chapterId ? chapterMap.get(t.chapterId) : null;
      const cat = t.practiceCategoryId
        ? catMap.get(t.practiceCategoryId)
        : null;
      return {
        ...t,
        termName: term?.name ?? "Unknown Term",
        termNumber: term?.termNumber ?? 0,
        subjectSlug: subj?.slug ?? "physics",
        subjectName: subj?.name ?? "Unknown Subject",
        chapterName: chap?.name ?? null,
        practiceCategoryName: cat?.name ?? null,
        isOverdue: isTaskOverdue(t, todayDate),
      };
    });

    const terms = buildTermSummaries({
      terms: pTerms,
      subjects: state.subjects,
      termSubjects: pTermSubjects,
      chapterUnits: pUnits,
      unitPaperEntries: pUnitPapers,
      chapters: pChapters,
      categories: pCats,
      tasks: pTasks,
      sessions: pSessions,
      todayDate,
    });

    const upcomingExams = pExams
      .filter((e) => e.examDate >= todayDate)
      .sort((a, b) => a.examDate.localeCompare(b.examDate))
      .slice(0, 5)
      .map((e) => {
        const subj = subjectMap.get(e.subjectId);
        return {
          id: e.id,
          name: e.name,
          examDate: e.examDate,
          subjectName: subj?.name ?? "Subject",
          subjectSlug: subj?.slug ?? "physics",
        };
      });

    return {
      storageMode: "local",
      todayDate,
      todayStudySeconds: todayStudy?.totalSeconds ?? 0,
      todayTimerSeconds: todayStudy?.timerSeconds ?? 0,
      todayManualSeconds: todayStudy?.manualSeconds ?? 0,
      dailyTargetMinutes:
        settings?.dailyStudyTargetMinutes ?? DEFAULT_DAILY_STUDY_TARGET_MINUTES,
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
    await activateDueStartTasksForProfile(profileId);
    const state = await readState();
    return {
      subjects: state.subjects.filter((s) => s.slug !== "combined-mathematics"),
      terms: state.terms
        .filter((t) => t.profileId === profileId)
        .sort((a, b) => a.termNumber - b.termNumber),
      termSubjects: state.termSubjects.filter(
        (ts) => ts.profileId === profileId
      ),
      practiceCategories: state.practiceCategories
        .filter((c) => c.profileId === profileId)
        .sort((a, b) => a.sortOrder - b.sortOrder),
      chapterUnits: state.chapterUnits
        .filter((u) => u.profileId === profileId)
        .sort((a, b) => a.sortOrder - b.sortOrder),
      unitPaperEntries: state.unitPaperEntries
        .filter((p) => p.profileId === profileId)
        .sort((a, b) => a.rowIndex - b.rowIndex),
      chapters: state.chapters
        .filter((c) => c.profileId === profileId)
        .sort((a, b) => a.sortOrder - b.sortOrder),
      tasks: state.tasks.filter((t) => t.profileId === profileId),
      studySessions: state.studySessions.filter(
        (s) => s.profileId === profileId
      ),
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
    return mutateState((state) => {
      const term = state.terms.find(
        (t) => t.id === id && t.profileId === profileId
      );
      if (!term) throw new Error("Term not found.");

      if (patch.name !== undefined && patch.name.trim()) {
        term.name = patch.name.trim();
      }
      if (patch.targetStartDate !== undefined) {
        term.targetStartDate = patch.targetStartDate;
      }
      if (patch.targetEndDate !== undefined) {
        term.targetEndDate = patch.targetEndDate;
      }
      if (patch.startDate !== undefined) {
        term.startDate = patch.startDate;
      }
      if (patch.completionDate !== undefined) {
        term.completionDate = patch.completionDate;
      }
      if (patch.status !== undefined) {
        term.status = patch.status;
        if (patch.status === "active") {
          if (!term.activatedAt) term.activatedAt = new Date().toISOString();
          if (!term.startDate) term.startDate = toColomboDateString();
        } else if (patch.status === "completed") {
          if (!term.activatedAt) term.activatedAt = new Date().toISOString();
          if (!term.startDate) term.startDate = toColomboDateString();
          if (!term.completionDate) term.completionDate = toColomboDateString();
        }
      }
      return term;
    });
  }

  async createPracticeCategory(
    profileId: string,
    input: {
      termSubjectId: string;
      sectionKey?: SectionKey;
      name: string;
    }
  ): Promise<PracticeCategoryRecord> {
    return mutateState((state) => {
      const sectionKey = input.sectionKey ?? "main";
      const ts = state.termSubjects.find(
        (item) =>
          item.id === input.termSubjectId && item.profileId === profileId
      );
      if (!ts) throw new Error("Term subject not found.");

      const existing = state.practiceCategories.filter(
        (c) =>
          c.profileId === profileId &&
          c.termSubjectId === input.termSubjectId &&
          c.sectionKey === sectionKey
      );
      const maxOrder = existing.reduce(
        (max, c) => Math.max(max, c.sortOrder),
        0
      );
      const baseSlug = slugify(input.name);
      const slug = existing.some((c) => c.slug === baseSlug)
        ? `${baseSlug}-${Date.now()}`
        : baseSlug;

      const created: WithProfile<PracticeCategoryRecord> = {
        id: crypto.randomUUID(),
        profileId,
        termSubjectId: input.termSubjectId,
        sectionKey,
        name: input.name.trim(),
        slug,
        sortOrder: maxOrder + 1,
      };
      state.practiceCategories.push(created);
      return created;
    });
  }

  async updatePracticeCategory(
    profileId: string,
    id: string,
    patch: { name?: string; sortOrder?: number }
  ): Promise<PracticeCategoryRecord> {
    return mutateState((state) => {
      const cat = state.practiceCategories.find(
        (c) => c.id === id && c.profileId === profileId
      );
      if (!cat) throw new Error("Practice category not found.");
      if (patch.name !== undefined && patch.name.trim()) {
        cat.name = patch.name.trim();
      }
      if (patch.sortOrder !== undefined) {
        cat.sortOrder = patch.sortOrder;
      }
      return cat;
    });
  }

  async reorderPracticeCategories(
    profileId: string,
    orderedIds: string[]
  ): Promise<void> {
    return mutateState((state) => {
      orderedIds.forEach((id, index) => {
        const cat = state.practiceCategories.find(
          (c) => c.id === id && c.profileId === profileId
        );
        if (cat) {
          cat.sortOrder = index + 1;
        }
      });
    });
  }

  async deletePracticeCategory(profileId: string, id: string): Promise<void> {
    return mutateState((state) => {
      state.practiceCategories = state.practiceCategories.filter(
        (c) => !(c.id === id && c.profileId === profileId)
      );
      for (const ch of state.chapters) {
        if (
          ch.profileId === profileId &&
          ch.categoryCompletions &&
          id in ch.categoryCompletions
        ) {
          delete ch.categoryCompletions[id];
        }
      }
      for (const task of state.tasks) {
        if (task.profileId === profileId && task.practiceCategoryId === id) {
          task.practiceCategoryId = null;
        }
      }
    });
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
    return mutateState((state) => {
      const ts = state.termSubjects.find(
        (item) =>
          item.id === input.termSubjectId && item.profileId === profileId
      );
      if (!ts) throw new Error("Term subject not found.");
      const sectionKey = input.sectionKey ?? "main";
      const existing = state.chapterUnits.filter(
        (u) =>
          u.profileId === profileId &&
          u.termSubjectId === input.termSubjectId &&
          u.sectionKey === sectionKey
      );
      const maxOrder = existing.reduce((m, u) => Math.max(m, u.sortOrder), 0);
      const now = new Date().toISOString();
      const created: WithProfile<ChapterUnitRecord> = {
        id: crypto.randomUUID(),
        profileId,
        termSubjectId: input.termSubjectId,
        sectionKey,
        name: input.name.trim(),
        notes: input.notes ?? "",
        sortOrder: maxOrder + 1,
        createdAt: now,
        updatedAt: now,
      };
      state.chapterUnits.push(created);
      return created;
    });
  }

  async updateChapterUnit(
    profileId: string,
    id: string,
    patch: { name?: string; notes?: string; sortOrder?: number }
  ): Promise<ChapterUnitRecord> {
    return mutateState((state) => {
      const unit = state.chapterUnits.find(
        (u) => u.id === id && u.profileId === profileId
      );
      if (!unit) throw new Error("Unit not found.");
      if (patch.name !== undefined && patch.name.trim()) {
        unit.name = patch.name.trim();
      }
      if (patch.notes !== undefined) unit.notes = patch.notes;
      if (patch.sortOrder !== undefined) unit.sortOrder = patch.sortOrder;
      unit.updatedAt = new Date().toISOString();
      return unit;
    });
  }

  async reorderChapterUnits(
    profileId: string,
    orderedIds: string[]
  ): Promise<void> {
    return mutateState((state) => {
      const now = new Date().toISOString();
      orderedIds.forEach((id, index) => {
        const u = state.chapterUnits.find(
          (item) => item.id === id && item.profileId === profileId
        );
        if (u) {
          u.sortOrder = index + 1;
          u.updatedAt = now;
        }
      });
    });
  }

  async deleteChapterUnit(profileId: string, id: string): Promise<void> {
    return mutateState((state) => {
      state.chapterUnits = state.chapterUnits.filter(
        (u) => !(u.id === id && u.profileId === profileId)
      );
      state.unitPaperEntries = state.unitPaperEntries.filter(
        (p) => !(p.unitId === id && p.profileId === profileId)
      );
      const removedChapterIds = new Set(
        state.chapters
          .filter((c) => c.profileId === profileId && c.unitId === id)
          .map((c) => c.id)
      );
      for (const ch of state.chapters) {
        if (
          ch.profileId === profileId &&
          ch.parentChapterId &&
          removedChapterIds.has(ch.parentChapterId)
        ) {
          removedChapterIds.add(ch.id);
        }
      }
      state.chapters = state.chapters.filter(
        (c) => !(c.profileId === profileId && removedChapterIds.has(c.id))
      );
      for (const task of state.tasks) {
        if (
          task.profileId === profileId &&
          task.chapterId &&
          removedChapterIds.has(task.chapterId)
        ) {
          task.chapterId = null;
        }
        if (
          task.profileId === profileId &&
          task.revisionChapterId &&
          removedChapterIds.has(task.revisionChapterId)
        ) {
          task.revisionChapterId = null;
          task.revisionStage = null;
        }
      }
    });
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
    return mutateState((state) => {
      const now = new Date().toISOString();
      const saved: UnitPaperEntryRecord[] = [];
      for (const item of entries) {
        if (!item.unitId || item.rowIndex < 1 || item.rowIndex > 20) continue;
        let record = state.unitPaperEntries.find(
          (p) =>
            p.profileId === profileId &&
            p.unitId === item.unitId &&
            p.paperType === item.paperType &&
            p.rowIndex === item.rowIndex
        );
        if (!record) {
          record = {
            id: crypto.randomUUID(),
            profileId,
            unitId: item.unitId,
            paperType: item.paperType,
            rowIndex: item.rowIndex,
            paperYear: item.paperYear ?? "",
            mcqDone: Boolean(item.mcqDone),
            mcqNumber: item.mcqNumber ?? "",
            mcqNote: item.mcqNote ?? "",
            structureDone: Boolean(item.structureDone),
            essayDone: Boolean(item.essayDone),
            notes: item.notes ?? "",
            createdAt: now,
            updatedAt: now,
          };
          state.unitPaperEntries.push(record);
        } else {
          if (item.paperYear !== undefined) record.paperYear = item.paperYear;
          if (item.mcqDone !== undefined) record.mcqDone = item.mcqDone;
          if (item.mcqNumber !== undefined) record.mcqNumber = item.mcqNumber;
          if (item.mcqNote !== undefined) record.mcqNote = item.mcqNote;
          if (item.structureDone !== undefined) {
            record.structureDone = item.structureDone;
          }
          if (item.essayDone !== undefined) record.essayDone = item.essayDone;
          if (item.notes !== undefined) record.notes = item.notes;
          record.updatedAt = now;
        }
        saved.push(record);
      }
      return saved;
    });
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
    return mutateState((state) => {
      const ts = state.termSubjects.find(
        (item) =>
          item.id === input.termSubjectId && item.profileId === profileId
      );
      if (!ts) throw new Error("Term subject not found.");

      const sectionKey = input.sectionKey ?? "main";
      let resolvedUnitId = input.unitId ?? null;
      if (input.parentChapterId) {
        const parent = state.chapters.find(
          (c) => c.id === input.parentChapterId && c.profileId === profileId
        );
        if (!parent) throw new Error("Parent chapter not found.");
        resolvedUnitId = resolvedUnitId ?? parent.unitId;
      }

      const existing = state.chapters.filter(
        (c) =>
          c.profileId === profileId &&
          c.termSubjectId === input.termSubjectId &&
          c.sectionKey === sectionKey &&
          c.unitId === resolvedUnitId &&
          c.parentChapterId === (input.parentChapterId ?? null)
      );
      const maxOrder = existing.reduce(
        (max, c) => Math.max(max, c.sortOrder),
        0
      );
      const now = new Date().toISOString();
      const chapter: WithProfile<ChapterRecord> = {
        id: crypto.randomUUID(),
        profileId,
        termSubjectId: input.termSubjectId,
        sectionKey,
        unitId: resolvedUnitId,
        parentChapterId: input.parentChapterId ?? null,
        name: input.name.trim(),
        learningStatus: "not_started",
        completedDate: null,
        notes: input.notes ?? "",
        targetDate: input.targetDate ?? null,
        sortOrder: maxOrder + 1,
        categoryCompletions: {},
        createdAt: now,
        updatedAt: now,
      };
      state.chapters.push(chapter);
      return chapter;
    });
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
    return mutateState((state) => {
      const ch = state.chapters.find(
        (c) => c.id === id && c.profileId === profileId
      );
      if (!ch) throw new Error("Chapter not found.");

      const prevStatus = ch.learningStatus;
      if (patch.unitId !== undefined) ch.unitId = patch.unitId || null;
      if (patch.parentChapterId !== undefined) {
        ch.parentChapterId = patch.parentChapterId || null;
      }
      if (patch.name !== undefined && patch.name.trim()) {
        ch.name = patch.name.trim();
      }
      if (patch.learningStatus !== undefined) {
        ch.learningStatus = patch.learningStatus;
      }
      if (patch.completedDate !== undefined) {
        ch.completedDate = patch.completedDate || null;
      }
      if (patch.notes !== undefined) {
        ch.notes = patch.notes;
      }
      if (patch.targetDate !== undefined) {
        ch.targetDate = patch.targetDate || null;
      }
      if (patch.sortOrder !== undefined) {
        ch.sortOrder = patch.sortOrder;
      }
      const ts = state.termSubjects.find(
        (t) => t.id === ch.termSubjectId && t.profileId === profileId
      );
      if (patch.categoryCompletions !== undefined) {
        ch.categoryCompletions = patch.categoryCompletions;
        const anyChecked = Object.values(patch.categoryCompletions).some(Boolean);
        if (anyChecked && ts) {
          activateTermIfNeeded(state, profileId, ts.termId);
        }
      } else if (patch.categoryCompletionsPatch !== undefined) {
        ch.categoryCompletions = {
          ...(ch.categoryCompletions ?? {}),
          ...patch.categoryCompletionsPatch,
        };
        const anyChecked = Object.values(ch.categoryCompletions).some(Boolean);
        if (anyChecked && ts) {
          activateTermIfNeeded(state, profileId, ts.termId);
        }
      }

      // 3-4-7 Spaced Repetition Method: Completing a chapter schedules Stage 1 (+3 days)
      if (ch.learningStatus === "completed") {
        const compDate =
          patch.completedDate || ch.completedDate || toColomboDateString();
        ch.completedDate = compDate;

        // Chapter completion auto-completes its linked non-revision tasks.
        if (prevStatus !== "completed") {
          const nowIso = new Date().toISOString();
          for (const t of state.tasks) {
            if (
              t.profileId === profileId &&
              t.chapterId === ch.id &&
              t.revisionStage === null &&
              t.status !== "completed"
            ) {
              t.status = "completed";
              t.completedAt = nowIso;
              t.updatedAt = nowIso;
            }
          }
        }

        if (ts) {
          activateTermIfNeeded(state, profileId, ts.termId);
          const existingRev1 = state.tasks.find(
            (t) =>
              t.profileId === profileId &&
              t.revisionChapterId === ch.id &&
              t.revisionStage === 1
          );
          const { title, description, offsetDays } =
            getRevisionStageTitleAndDescription(1, ch.name, compDate);
          const rev1Due = addDaysToDateString(compDate, offsetDays);

          if (!existingRev1) {
            const now = new Date().toISOString();
            state.tasks.push({
              id: crypto.randomUUID(),
              profileId,
              termId: ts.termId,
              subjectId: ts.subjectId,
              chapterId: ch.id,
              practiceCategoryId: null,
              revisionChapterId: ch.id,
              revisionStage: 1,
              title,
              description,
              priority: "high",
              dueDate: rev1Due,
              startDate: null,
              status: "not_started",
              completedAt: null,
              createdAt: now,
              updatedAt: now,
            });
          } else if (
            patch.completedDate &&
            existingRev1.status !== "completed"
          ) {
            existingRev1.dueDate = rev1Due;
            existingRev1.description = description;
            existingRev1.updatedAt = new Date().toISOString();
          }
        }
      } else if (
        prevStatus === "completed" &&
        patch.completedDate === null
      ) {
        ch.completedDate = null;
      }

      ch.updatedAt = new Date().toISOString();
      return ch;
    });
  }

  async reorderChapters(
    profileId: string,
    orderedIds: string[]
  ): Promise<void> {
    return mutateState((state) => {
      orderedIds.forEach((id, index) => {
        const ch = state.chapters.find(
          (c) => c.id === id && c.profileId === profileId
        );
        if (ch) {
          ch.sortOrder = index + 1;
          ch.updatedAt = new Date().toISOString();
        }
      });
    });
  }

  async deleteChapter(profileId: string, id: string): Promise<void> {
    return mutateState((state) => {
      const toRemove = new Set<string>([id]);
      for (const c of state.chapters) {
        if (c.profileId === profileId && c.parentChapterId === id) {
          toRemove.add(c.id);
        }
      }
      state.chapters = state.chapters.filter(
        (c) => !(c.profileId === profileId && toRemove.has(c.id))
      );
      state.tasks = state.tasks.filter(
        (t) =>
          !(
            t.profileId === profileId &&
            t.revisionChapterId &&
            toRemove.has(t.revisionChapterId)
          )
      );
      for (const task of state.tasks) {
        if (
          task.profileId === profileId &&
          task.chapterId &&
          toRemove.has(task.chapterId)
        ) {
          task.chapterId = null;
        }
      }
    });
  }

  async listTasks(profileId: string): Promise<TaskRecord[]> {
    await activateDueStartTasksForProfile(profileId);
    const state = await readState();
    return state.tasks
      .filter((t) => t.profileId === profileId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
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
    return mutateState((state) => {
      const now = new Date().toISOString();
      const startDate = input.startDate ?? null;
      const status =
        input.status ??
        (startDate && startDate <= toColomboDateString()
          ? "in_progress"
          : "not_started");
      const task: WithProfile<TaskRecord> = {
        id: crypto.randomUUID(),
        profileId,
        termId: input.termId,
        subjectId: input.subjectId,
        chapterId: input.chapterId ?? null,
        practiceCategoryId: input.practiceCategoryId ?? null,
        revisionChapterId: input.revisionChapterId ?? null,
        revisionStage: input.revisionStage ?? null,
        title: input.title.trim(),
        description: input.description ?? "",
        priority: input.priority ?? "medium",
        startDate,
        dueDate: input.dueDate ?? null,
        status,
        completedAt: status === "completed" ? now : null,
        createdAt: now,
        updatedAt: now,
      };
      state.tasks.push(task);

      if (status === "in_progress" || status === "completed") {
        activateTermIfNeeded(state, profileId, input.termId);
      }

      return task;
    });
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
    return mutateState((state) => {
      const task = state.tasks.find(
        (t) => t.id === id && t.profileId === profileId
      );
      if (!task) throw new Error("Task not found.");

      const prevStatus = task.status;
      if (patch.termId !== undefined) task.termId = patch.termId;
      if (patch.subjectId !== undefined) task.subjectId = patch.subjectId;
      if (patch.chapterId !== undefined) task.chapterId = patch.chapterId;
      if (patch.practiceCategoryId !== undefined) {
        task.practiceCategoryId = patch.practiceCategoryId;
      }
      if (patch.title !== undefined && patch.title.trim()) {
        task.title = patch.title.trim();
      }
      if (patch.description !== undefined) task.description = patch.description;
      if (patch.priority !== undefined) task.priority = patch.priority;
      if (patch.startDate !== undefined) task.startDate = patch.startDate;
      if (patch.dueDate !== undefined) task.dueDate = patch.dueDate;
      if (patch.status !== undefined) {
        task.status = patch.status;
        task.completedAt =
          patch.status === "completed" ? new Date().toISOString() : null;
        if (patch.status === "in_progress" || patch.status === "completed") {
          activateTermIfNeeded(state, profileId, task.termId);
        }

        // 3-4-7 Spaced Repetition Method:
        // Completing Stage 1 schedules Stage 2 (+4 days); completing Stage 2 schedules Stage 3 (+7 days).
        if (
          patch.status === "completed" &&
          prevStatus !== "completed" &&
          task.revisionChapterId &&
          (task.revisionStage === 1 || task.revisionStage === 2)
        ) {
          const nextStage = (task.revisionStage + 1) as 2 | 3;
          const alreadyExists = state.tasks.some(
            (t) =>
              t.profileId === profileId &&
              t.revisionChapterId === task.revisionChapterId &&
              t.revisionStage === nextStage
          );
          if (!alreadyExists) {
            const revChapter = state.chapters.find(
              (c) => c.id === task.revisionChapterId && c.profileId === profileId
            );
            const chName = revChapter?.name ?? task.title.replace(/^3-4-7 Revision #\d+ \(Day \+\d+\):\s*/, "");
            const today = toColomboDateString();
            const { title, description, offsetDays } =
              getRevisionStageTitleAndDescription(nextStage, chName, today);
            const now = new Date().toISOString();
            state.tasks.push({
              id: crypto.randomUUID(),
              profileId,
              termId: task.termId,
              subjectId: task.subjectId,
              chapterId: task.revisionChapterId,
              practiceCategoryId: null,
              revisionChapterId: task.revisionChapterId,
              revisionStage: nextStage,
              title,
              description,
              priority: "high",
              dueDate: addDaysToDateString(today, offsetDays),
              startDate: null,
              status: "not_started",
              completedAt: null,
              createdAt: now,
              updatedAt: now,
            });
          }
        }
      }
      task.updatedAt = new Date().toISOString();
      return task;
    });
  }

  async deleteTask(profileId: string, id: string): Promise<void> {
    return mutateState((state) => {
      state.tasks = state.tasks.filter(
        (t) => !(t.id === id && t.profileId === profileId)
      );
    });
  }

  async listTimetable(profileId: string): Promise<TimetableSessionRecord[]> {
    const state = await readState();
    return state.timetableSessions
      .filter((s) => s.profileId === profileId)
      .sort(
        (a, b) =>
          a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime)
      );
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
    return mutateState((state) => {
      const created: WithProfile<TimetableSessionRecord> = {
        id: crypto.randomUUID(),
        profileId,
        dayOfWeek: input.dayOfWeek,
        title: input.title.trim(),
        activityType: input.activityType,
        isStudySlot: input.isStudySlot,
        isRecurring: input.isRecurring ?? true,
        startTime: input.startTime,
        endTime: input.endTime,
        termId: input.termId ?? null,
        subjectId: input.subjectId ?? null,
        chapterId: input.chapterId ?? null,
        notes: input.notes ?? "",
      };
      state.timetableSessions.push(created);
      return created;
    });
  }

  async updateTimetableSlot(
    profileId: string,
    id: string,
    patch: Partial<Omit<TimetableSessionRecord, "id">>
  ): Promise<TimetableSessionRecord> {
    return mutateState((state) => {
      const slot = state.timetableSessions.find(
        (s) => s.id === id && s.profileId === profileId
      );
      if (!slot) throw new Error("Timetable slot not found.");
      Object.assign(slot, patch);
      return slot;
    });
  }

  async deleteTimetableSlot(profileId: string, id: string): Promise<void> {
    return mutateState((state) => {
      state.timetableSessions = state.timetableSessions.filter(
        (s) => !(s.id === id && s.profileId === profileId)
      );
    });
  }

  async resetTimetableToDefaults(
    profileId: string
  ): Promise<TimetableSessionRecord[]> {
    return mutateState((state) => {
      state.timetableSessions = state.timetableSessions.filter(
        (s) => s.profileId !== profileId
      );
      const defaults: Array<WithProfile<TimetableSessionRecord>> =
        PRELOADED_TIMETABLE.map((slot) => ({
          id: crypto.randomUUID(),
          profileId,
          dayOfWeek: slot.dayOfWeek,
          title: slot.title,
          activityType: slot.activityType,
          isStudySlot: slot.isStudySlot,
          isRecurring: true,
          startTime: slot.startTime,
          endTime: slot.endTime,
          termId: null,
          subjectId: null,
          chapterId: null,
          notes: "",
        }));
      state.timetableSessions.push(...defaults);
      return defaults;
    });
  }

  async getDailyRecord(
    profileId: string,
    date: string
  ): Promise<DailyRecordBundle> {
    return mutateState((state) => {
      const row = ensureDailyRecordRow(state, profileId, date);
      return buildDailyBundle(state, profileId, row);
    });
  }

  async getWeeklyRecords(
    profileId: string,
    dates: string[]
  ): Promise<DailyRecordBundle[]> {
    return mutateState((state) => {
      return dates.map((date) => {
        const row = ensureDailyRecordRow(state, profileId, date);
        return buildDailyBundle(state, profileId, row);
      });
    });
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
    return mutateState((state) => {
      const row = ensureDailyRecordRow(state, profileId, input.date);
      let entry = state.dailyActivities.find(
        (a) =>
          a.profileId === profileId &&
          a.dailyRecordId === row.id &&
          a.activityKey === input.activityKey
      );
      if (!entry) {
        const settings = getProfileSettings(state, profileId);
        const tpl = settings.routineActivities.find(
          (r) => r.key === input.activityKey
        );
        entry = {
          id: crypto.randomUUID(),
          profileId,
          dailyRecordId: row.id,
          activityKey: input.activityKey,
          activityLabel: tpl?.label ?? input.activityKey,
          sortOrder: tpl?.sortOrder ?? 99,
          isTimeEntry: tpl?.isTimeEntry ?? false,
          completed: false,
          actualTime: "",
          durationMinutes: null,
          notes: "",
        };
        state.dailyActivities.push(entry);
      }

      if (input.completed !== undefined) entry.completed = input.completed;
      if (input.actualTime !== undefined) entry.actualTime = input.actualTime;
      if (input.durationMinutes !== undefined) {
        entry.durationMinutes = input.durationMinutes;
      }
      if (input.notes !== undefined) entry.notes = input.notes;
      row.isSaved = true;
      row.updatedAt = new Date().toISOString();
      if (input.activityKey === "wake_up_time") {
        syncOvernightSleepInLocalState(state, profileId, input.date);
      }

      return buildDailyBundle(state, profileId, row);
    });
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
    return mutateState((state) => {
      const row = ensureDailyRecordRow(state, profileId, input.date);
      let entry = state.dailyStudyEntries.find(
        (e) =>
          e.profileId === profileId &&
          e.dailyRecordId === row.id &&
          e.subjectId === input.subjectId &&
          e.category === input.category
      );
      if (!entry) {
        entry = {
          id: crypto.randomUUID(),
          profileId,
          dailyRecordId: row.id,
          subjectId: input.subjectId,
          category: input.category,
          durationMinutes: Math.max(0, Math.round(input.durationMinutes)),
          notes: input.notes ?? "",
        };
        state.dailyStudyEntries.push(entry);
      } else {
        entry.durationMinutes = Math.max(0, Math.round(input.durationMinutes));
        if (input.notes !== undefined) entry.notes = input.notes;
      }
      row.isSaved = true;
      row.updatedAt = new Date().toISOString();
      return buildDailyBundle(state, profileId, row);
    });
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
    return mutateState((state) => {
      const row = ensureDailyRecordRow(state, profileId, input.date);
      let sleep = state.sleepRecords.find(
        (s) => s.profileId === profileId && s.dailyRecordId === row.id
      );
      if (!sleep) {
        sleep = {
          id: crypto.randomUUID(),
          profileId,
          dailyRecordId: row.id,
          eveningSleepMinutes: 0,
          nightSleepMinutes: 0,
          sleepingTime: "",
          eveningSleepStart: "",
          eveningSleepEnd: "",
          nightSleepManualOverride: false,
          notes: "",
        };
        state.sleepRecords.push(sleep);
      }
      if (input.eveningSleepStart !== undefined) {
        sleep.eveningSleepStart = input.eveningSleepStart;
      }
      if (input.eveningSleepEnd !== undefined) {
        sleep.eveningSleepEnd = input.eveningSleepEnd;
      }
      const autoEvening = calculateEveningSleepMinutes(
        sleep.eveningSleepStart,
        sleep.eveningSleepEnd
      );
      if (input.eveningSleepMinutes !== undefined) {
        sleep.eveningSleepMinutes = Math.max(
          0,
          Math.round(input.eveningSleepMinutes)
        );
      } else if (autoEvening !== null) {
        sleep.eveningSleepMinutes = autoEvening;
      }
      if (input.nightSleepManualOverride !== undefined) {
        sleep.nightSleepManualOverride = input.nightSleepManualOverride;
      }
      if (input.nightSleepMinutes !== undefined) {
        sleep.nightSleepMinutes = Math.max(
          0,
          Math.round(input.nightSleepMinutes)
        );
      }
      if (input.sleepingTime !== undefined) {
        sleep.sleepingTime = input.sleepingTime;
      }
      if (input.notes !== undefined) {
        sleep.notes = input.notes;
      }
      row.isSaved = true;
      row.updatedAt = new Date().toISOString();
      syncOvernightSleepInLocalState(state, profileId, input.date);
      return buildDailyBundle(state, profileId, row);
    });
  }

  async updateDailyNotes(
    profileId: string,
    date: string,
    notes: string
  ): Promise<DailyRecordBundle> {
    return mutateState((state) => {
      const row = ensureDailyRecordRow(state, profileId, date);
      row.notes = notes;
      row.isSaved = true;
      row.updatedAt = new Date().toISOString();
      return buildDailyBundle(state, profileId, row);
    });
  }

  async saveDailyRecordBatch(
    profileId: string,
    input: DailyBatchUpdateInput
  ): Promise<DailyRecordBundle> {
    return mutateState((state) => {
      const row = ensureDailyRecordRow(state, profileId, input.date);
      const settings = getProfileSettings(state, profileId);

      for (const act of input.activities ?? []) {
        let entry = state.dailyActivities.find(
          (a) =>
            a.profileId === profileId &&
            a.dailyRecordId === row.id &&
            a.activityKey === act.activityKey
        );
        if (!entry) {
          const tpl = settings.routineActivities.find(
            (r) => r.key === act.activityKey
          );
          entry = {
            id: crypto.randomUUID(),
            profileId,
            dailyRecordId: row.id,
            activityKey: act.activityKey,
            activityLabel: tpl?.label ?? act.activityKey,
            sortOrder: tpl?.sortOrder ?? 99,
            isTimeEntry: tpl?.isTimeEntry ?? false,
            completed: false,
            actualTime: "",
            durationMinutes: null,
            notes: "",
          };
          state.dailyActivities.push(entry);
        }
        if (act.completed !== undefined) entry.completed = act.completed;
        if (act.actualTime !== undefined) entry.actualTime = act.actualTime;
      }

      for (const ms of input.manualStudy ?? []) {
        let entry = state.dailyStudyEntries.find(
          (e) =>
            e.profileId === profileId &&
            e.dailyRecordId === row.id &&
            e.subjectId === ms.subjectId &&
            e.category === ms.category
        );
        if (!entry) {
          entry = {
            id: crypto.randomUUID(),
            profileId,
            dailyRecordId: row.id,
            subjectId: ms.subjectId,
            category: ms.category,
            durationMinutes: Math.max(0, Math.round(ms.durationMinutes)),
            notes: "",
          };
          state.dailyStudyEntries.push(entry);
        } else {
          entry.durationMinutes = Math.max(0, Math.round(ms.durationMinutes));
        }
      }

      if (input.sleep) {
        let sleep = state.sleepRecords.find(
          (s) => s.profileId === profileId && s.dailyRecordId === row.id
        );
        if (!sleep) {
          sleep = {
            id: crypto.randomUUID(),
            profileId,
            dailyRecordId: row.id,
            eveningSleepMinutes: 0,
            nightSleepMinutes: 0,
            sleepingTime: "",
            eveningSleepStart: "",
            eveningSleepEnd: "",
            nightSleepManualOverride: false,
            notes: "",
          };
          state.sleepRecords.push(sleep);
        }
        if (input.sleep.eveningSleepStart !== undefined) {
          sleep.eveningSleepStart = input.sleep.eveningSleepStart;
        }
        if (input.sleep.eveningSleepEnd !== undefined) {
          sleep.eveningSleepEnd = input.sleep.eveningSleepEnd;
        }
        const autoEvening = calculateEveningSleepMinutes(
          sleep.eveningSleepStart,
          sleep.eveningSleepEnd
        );
        if (input.sleep.eveningSleepMinutes !== undefined) {
          sleep.eveningSleepMinutes = Math.max(
            0,
            Math.round(input.sleep.eveningSleepMinutes)
          );
        } else if (autoEvening !== null) {
          sleep.eveningSleepMinutes = autoEvening;
        }
        if (input.sleep.nightSleepManualOverride !== undefined) {
          sleep.nightSleepManualOverride = input.sleep.nightSleepManualOverride;
        }
        if (input.sleep.nightSleepMinutes !== undefined) {
          sleep.nightSleepMinutes = Math.max(
            0,
            Math.round(input.sleep.nightSleepMinutes)
          );
        }
        if (input.sleep.sleepingTime !== undefined) {
          sleep.sleepingTime = input.sleep.sleepingTime;
        }
      }

      if (input.notes !== undefined) {
        row.notes = input.notes;
      }
      row.isSaved = input.isSaved ?? true;
      row.updatedAt = new Date().toISOString();
      syncOvernightSleepInLocalState(state, profileId, input.date);
      return buildDailyBundle(state, profileId, row);
    });
  }

  async getSleepAnalyticsRecords(
    profileId: string
  ): Promise<SleepAnalyticsDayInput[]> {
    const state = await readState();
    const records = state.dailyRecords
      .filter((r) => r.profileId === profileId)
      .sort((a, b) => a.recordDate.localeCompare(b.recordDate));
    const wakeActs = new Map<string, string>();
    for (const act of state.dailyActivities) {
      if (act.profileId === profileId && act.activityKey === "wake_up_time") {
        wakeActs.set(act.dailyRecordId, act.actualTime ?? "");
      }
    }
    const sleeps = new Map<string, SleepRecord>();
    for (const s of state.sleepRecords) {
      if (s.profileId === profileId) sleeps.set(s.dailyRecordId, s);
    }
    const byDateSleepTime = new Map<string, string>();
    for (const r of records) {
      const s = sleeps.get(r.id);
      if (s?.sleepingTime) byDateSleepTime.set(r.recordDate, s.sleepingTime);
    }

    return records.map((r) => {
      const s = sleeps.get(r.id);
      const wakeUpTime = wakeActs.get(r.id) ?? "";
      const prevSleeping =
        byDateSleepTime.get(addDaysToDateString(r.recordDate, -1)) ?? "";
      const autoNight = calculateNightSleepMinutes(prevSleeping, wakeUpTime);
      const nightSleepMinutes =
        !s?.nightSleepManualOverride && autoNight !== null
          ? autoNight
          : (s?.nightSleepMinutes ?? 0);
      return {
        recordDate: r.recordDate,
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
    const state = await readState();
    return state.studySessions
      .filter((s) => s.profileId === profileId)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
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
    return mutateState((state) => {
      if (input.clientSessionId) {
        const duplicate = state.studySessions.find(
          (s) =>
            s.profileId === profileId &&
            s.clientSessionId === input.clientSessionId
        );
        if (duplicate) return duplicate;
      }

      if (input.activeDurationSeconds <= 0) {
        throw new Error("Active study duration must be greater than zero.");
      }

      const created: WithProfile<StudySessionRecord> = {
        id: crypto.randomUUID(),
        profileId,
        clientSessionId: input.clientSessionId ?? null,
        termId: input.termId,
        subjectId: input.subjectId,
        chapterId: input.chapterId ?? null,
        taskId: input.taskId ?? null,
        category: input.category,
        source: input.source,
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        activeDurationSeconds: Math.round(input.activeDurationSeconds),
        pausedDurationSeconds: Math.max(
          0,
          Math.round(input.pausedDurationSeconds ?? 0)
        ),
        notes: input.notes ?? "",
        createdAt: new Date().toISOString(),
      };
      state.studySessions.push(created);

      activateTermIfNeeded(state, profileId, input.termId);

      return created;
    });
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
    return mutateState((state) => {
      const session = state.studySessions.find(
        (s) => s.id === id && s.profileId === profileId
      );
      if (!session) throw new Error("Study session not found.");
      Object.assign(session, patch);
      return session;
    });
  }

  async deleteStudySession(profileId: string, id: string): Promise<void> {
    return mutateState((state) => {
      state.studySessions = state.studySessions.filter(
        (s) => !(s.id === id && s.profileId === profileId)
      );
    });
  }

  async listExams(profileId: string): Promise<ExamRecord[]> {
    const state = await readState();
    return state.exams
      .filter((e) => e.profileId === profileId)
      .sort((a, b) => b.examDate.localeCompare(a.examDate));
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
    const percentage = calculateExamPercentage(
      input.marksObtained,
      input.totalMarks
    );
    return mutateState((state) => {
      const now = new Date().toISOString();
      const exam: WithProfile<ExamRecord> = {
        id: crypto.randomUUID(),
        profileId,
        name: input.name.trim(),
        examDate: input.examDate,
        termId: input.termId,
        subjectId: input.subjectId,
        notes: input.notes ?? "",
        marksObtained: input.marksObtained,
        totalMarks: input.totalMarks,
        percentage,
        createdAt: now,
        updatedAt: now,
      };
      state.exams.push(exam);
      return exam;
    });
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
    return mutateState((state) => {
      const exam = state.exams.find(
        (e) => e.id === id && e.profileId === profileId
      );
      if (!exam) throw new Error("Examination not found.");

      const nextObtained = patch.marksObtained ?? exam.marksObtained;
      const nextTotal = patch.totalMarks ?? exam.totalMarks;
      const percentage = calculateExamPercentage(nextObtained, nextTotal);

      if (patch.name !== undefined && patch.name.trim()) {
        exam.name = patch.name.trim();
      }
      if (patch.examDate !== undefined) exam.examDate = patch.examDate;
      if (patch.termId !== undefined) exam.termId = patch.termId;
      if (patch.subjectId !== undefined) exam.subjectId = patch.subjectId;
      if (patch.notes !== undefined) exam.notes = patch.notes;
      exam.marksObtained = nextObtained;
      exam.totalMarks = nextTotal;
      exam.percentage = percentage;
      exam.updatedAt = new Date().toISOString();

      return exam;
    });
  }

  async deleteExam(profileId: string, id: string): Promise<void> {
    return mutateState((state) => {
      state.exams = state.exams.filter(
        (e) => !(e.id === id && e.profileId === profileId)
      );
    });
  }

  async getNotificationPreferences(
    profileId: string
  ): Promise<NotificationPreferencesRecord> {
    return mutateState((state) => getProfileNotifPrefs(state, profileId));
  }

  async updateNotificationPreferences(
    profileId: string,
    patch: Partial<Omit<NotificationPreferencesRecord, "id">>
  ): Promise<NotificationPreferencesRecord> {
    return mutateState((state) => {
      const prefs = getProfileNotifPrefs(state, profileId);
      Object.assign(prefs, patch);
      return prefs;
    });
  }

  async listPushSubscriptions(
    profileId: string
  ): Promise<PushSubscriptionRecord[]> {
    const state = await readState();
    return state.pushSubscriptions.filter((s) => s.profileId === profileId);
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
    return mutateState((state) => {
      const existing = state.pushSubscriptions.find(
        (s) => s.profileId === profileId && s.endpoint === input.endpoint
      );
      if (existing) {
        existing.p256dh = input.p256dh;
        existing.auth = input.auth;
        existing.userAgent = input.userAgent ?? existing.userAgent;
        return existing;
      }
      const created: WithProfile<PushSubscriptionRecord> = {
        id: crypto.randomUUID(),
        profileId,
        endpoint: input.endpoint,
        p256dh: input.p256dh,
        auth: input.auth,
        userAgent: input.userAgent ?? "",
        createdAt: new Date().toISOString(),
      };
      state.pushSubscriptions.push(created);
      return created;
    });
  }

  async deletePushSubscription(
    profileId: string,
    endpoint: string
  ): Promise<void> {
    return mutateState((state) => {
      state.pushSubscriptions = state.pushSubscriptions.filter(
        (s) => !(s.profileId === profileId && s.endpoint === endpoint)
      );
    });
  }

  async getUserSettings(profileId: string): Promise<UserSettingsRecord> {
    return mutateState((state) => getProfileSettings(state, profileId));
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
    return mutateState((state) => {
      const settings = getProfileSettings(state, profileId);
      if (patch.theme !== undefined) settings.theme = patch.theme;
      if (patch.timezone !== undefined) {
        settings.timezone = patch.timezone;
      }
      if (patch.dailyStudyTargetMinutes !== undefined) {
        settings.dailyStudyTargetMinutes = Math.max(
          30,
          Math.min(1440, Math.round(patch.dailyStudyTargetMinutes))
        );
      }
      if (patch.routineActivities !== undefined) {
        settings.routineActivities = patch.routineActivities;
        const today = toColomboDateString();
        const todayRow = state.dailyRecords.find(
          (r) => r.profileId === profileId && r.recordDate === today
        );
        if (todayRow) {
          for (const tpl of patch.routineActivities) {
            const existing = state.dailyActivities.find(
              (a) =>
                a.profileId === profileId &&
                a.dailyRecordId === todayRow.id &&
                a.activityKey === tpl.key
            );
            if (existing) {
              existing.activityLabel = tpl.label;
              existing.isTimeEntry = tpl.isTimeEntry;
              existing.sortOrder = tpl.sortOrder;
            } else {
              state.dailyActivities.push({
                id: crypto.randomUUID(),
                profileId,
                dailyRecordId: todayRow.id,
                activityKey: tpl.key,
                activityLabel: tpl.label,
                sortOrder: tpl.sortOrder,
                isTimeEntry: tpl.isTimeEntry,
                completed: false,
                actualTime: "",
                durationMinutes: null,
                notes: "",
              });
            }
          }
        }
      }
      return settings;
    });
  }

  async exportAllData(profileId: string): Promise<Record<string, unknown>> {
    const state = await readState();
    const profile = state.profiles.find((p) => p.id === profileId);
    return {
      exportedAt: new Date().toISOString(),
      mode: "local",
      profile: profile ? toPublicProfile(profile) : null,
      subjects: state.subjects,
      terms: state.terms.filter((t) => t.profileId === profileId),
      termSubjects: state.termSubjects.filter((t) => t.profileId === profileId),
      practiceCategories: state.practiceCategories.filter(
        (c) => c.profileId === profileId
      ),
      chapterUnits: state.chapterUnits.filter((u) => u.profileId === profileId),
      unitPaperEntries: state.unitPaperEntries.filter(
        (p) => p.profileId === profileId
      ),
      chapters: state.chapters.filter((c) => c.profileId === profileId),
      tasks: state.tasks.filter((t) => t.profileId === profileId),
      timetableSessions: state.timetableSessions.filter(
        (s) => s.profileId === profileId
      ),
      studySessions: state.studySessions.filter(
        (s) => s.profileId === profileId
      ),
      dailyRecords: state.dailyRecords.filter((d) => d.profileId === profileId),
      dailyActivities: state.dailyActivities.filter(
        (a) => a.profileId === profileId
      ),
      dailyStudyEntries: state.dailyStudyEntries.filter(
        (e) => e.profileId === profileId
      ),
      sleepRecords: state.sleepRecords.filter((s) => s.profileId === profileId),
      exams: state.exams.filter((e) => e.profileId === profileId),
      notificationPreferences: state.notificationPreferences.find(
        (n) => n.profileId === profileId
      ),
      userSettings: state.userSettings.find((u) => u.profileId === profileId),
    };
  }
}

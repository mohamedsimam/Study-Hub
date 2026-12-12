import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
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

interface LocalDailyRecordRow {
  id: string;
  recordDate: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

interface LocalDatabaseState {
  academicYearId: string;
  subjects: SubjectRecord[];
  terms: TermRecord[];
  termSubjects: TermSubjectRecord[];
  practiceCategories: PracticeCategoryRecord[];
  chapters: ChapterRecord[];
  tasks: TaskRecord[];
  timetableSessions: TimetableSessionRecord[];
  studySessions: StudySessionRecord[];
  dailyRecords: LocalDailyRecordRow[];
  dailyActivities: DailyActivityEntryRecord[];
  dailyStudyEntries: DailyStudyEntryRecord[];
  sleepRecords: SleepRecord[];
  exams: ExamRecord[];
  notificationPreferences: NotificationPreferencesRecord;
  pushSubscriptions: PushSubscriptionRecord[];
  userSettings: UserSettingsRecord;
}

function resolveDataFile(): string {
  const override = process.env.STUDY_HUB_DATA_FILE?.trim();
  if (override) return path.resolve(override);
  return path.join(process.cwd(), "data", "study-hub-local.json");
}

let writeQueue: Promise<unknown> = Promise.resolve();

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || `cat-${Date.now()}`;
}

function createInitialState(): LocalDatabaseState {
  const academicYearId = crypto.randomUUID();

  const subjects: SubjectRecord[] = DEFAULT_SUBJECTS.map((s) => ({
    id: crypto.randomUUID(),
    slug: s.slug,
    name: s.name,
    colorHex: s.colorHex,
    sortOrder: s.sortOrder,
  }));

  const terms: TermRecord[] = Array.from({ length: 6 }, (_, i) => ({
    id: crypto.randomUUID(),
    academicYearId,
    termNumber: i + 1,
    name: `Term ${i + 1}`,
    status: "not_started",
    startDate: null,
    completionDate: null,
    targetStartDate: null,
    targetEndDate: null,
    activatedAt: null,
  }));

  const termSubjects: TermSubjectRecord[] = [];
  const practiceCategories: PracticeCategoryRecord[] = [];

  for (const term of terms) {
    for (const subj of subjects) {
      const tsId = crypto.randomUUID();
      termSubjects.push({
        id: tsId,
        termId: term.id,
        subjectId: subj.id,
      });

      const sectionKeys: SectionKey[] =
        subj.slug === "combined-mathematics"
          ? ["pure-mathematics", "applied-mathematics"]
          : ["main"];

      for (const sectionKey of sectionKeys) {
        for (const cat of DEFAULT_PRACTICE_CATEGORIES) {
          practiceCategories.push({
            id: crypto.randomUUID(),
            termSubjectId: tsId,
            sectionKey,
            name: cat.name,
            slug: cat.slug,
            sortOrder: cat.sortOrder,
          });
        }
      }
    }
  }

  const timetableSessions: TimetableSessionRecord[] = PRELOADED_TIMETABLE.map(
    (slot) => ({
      id: crypto.randomUUID(),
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
    })
  );

  return {
    academicYearId,
    subjects,
    terms,
    termSubjects,
    practiceCategories,
    chapters: [],
    tasks: [],
    timetableSessions,
    studySessions: [],
    dailyRecords: [],
    dailyActivities: [],
    dailyStudyEntries: [],
    sleepRecords: [],
    exams: [],
    notificationPreferences: {
      id: crypto.randomUUID(),
      timetableReminders: true,
      studySessionReminders: true,
      pendingTaskReminders: true,
      overdueTaskNotifications: true,
      examReminders: true,
      reminderLeadMinutes: 15,
    },
    pushSubscriptions: [],
    userSettings: {
      id: crypto.randomUUID(),
      theme: "dark",
      timezone: DEFAULT_TIMEZONE,
      dailyStudyTargetMinutes: DEFAULT_DAILY_STUDY_TARGET_MINUTES,
      routineActivities: DEFAULT_ROUTINE_ACTIVITIES,
    },
  };
}

async function readState(): Promise<LocalDatabaseState> {
  const dataFile = resolveDataFile();
  await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(dataFile), {
    recursive: true,
  });
  try {
    const raw = await fs.readFile(/*turbopackIgnore: true*/ dataFile, "utf8");
    return JSON.parse(raw) as LocalDatabaseState;
  } catch {
    const initial = createInitialState();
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
    await fs.mkdir(/*turbopackIgnore: true*/ path.dirname(dataFile), {
      recursive: true,
    });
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

function activateTermIfNeeded(state: LocalDatabaseState, termId: string): void {
  const term = state.terms.find((t) => t.id === termId);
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

function ensureDailyRecordRow(
  state: LocalDatabaseState,
  date: string
): LocalDailyRecordRow {
  let row = state.dailyRecords.find((r) => r.recordDate === date);
  const now = new Date().toISOString();

  if (!row) {
    row = {
      id: crypto.randomUUID(),
      recordDate: date,
      notes: "",
      createdAt: now,
      updatedAt: now,
    };
    state.dailyRecords.push(row);

    for (const tpl of state.userSettings.routineActivities) {
      state.dailyActivities.push({
        id: crypto.randomUUID(),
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
      dailyRecordId: row.id,
      eveningSleepMinutes: 0,
      nightSleepMinutes: 0,
      sleepingTime: "",
      notes: "",
    });
  }

  return row;
}

function buildDailyBundle(
  state: LocalDatabaseState,
  row: LocalDailyRecordRow
): DailyRecordBundle {
  const activities = state.dailyActivities
    .filter((a) => a.dailyRecordId === row.id)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const manualStudyEntries = state.dailyStudyEntries.filter(
    (e) => e.dailyRecordId === row.id
  );

  const sleep =
    state.sleepRecords.find((s) => s.dailyRecordId === row.id) ?? {
      id: crypto.randomUUID(),
      dailyRecordId: row.id,
      eveningSleepMinutes: 0,
      nightSleepMinutes: 0,
      sleepingTime: "",
      notes: "",
    };

  const timerSecondsBySubjectCategory: Record<
    string,
    Record<StudyCategory, number>
  > = {};
  for (const subj of state.subjects) {
    timerSecondsBySubjectCategory[subj.id] = {
      mcq: 0,
      structure: 0,
      essay: 0,
      theory: 0,
    };
  }

  // Split timer sessions accurately by Colombo date boundaries
  const byDate = aggregateStudyByDate({
    sessions: state.studySessions.filter((s) => s.source === "timer"),
    manualDailyEntries: [],
    subjects: state.subjects,
  });

  // Also compute per-subject per-category timer seconds specifically for row.recordDate
  for (const session of state.studySessions) {
    if (session.source !== "timer") continue;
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
  void byDate;

  return {
    id: row.id,
    recordDate: row.recordDate,
    notes: row.notes,
    activities,
    manualStudyEntries,
    timerSecondsBySubjectCategory,
    sleep,
  };
}

export class LocalStudyHubRepository implements StudyHubRepository {
  readonly mode = "local" as const;

  async getDashboardSnapshot(): Promise<DashboardSnapshot> {
    const state = await readState();
    const todayDate = toColomboDateString();

    const dailyRecordDateMap = new Map(
      state.dailyRecords.map((r) => [r.id, r.recordDate])
    );

    const manualEntries = state.dailyStudyEntries
      .map((e) => ({
        date: dailyRecordDateMap.get(e.dailyRecordId) ?? "",
        subjectId: e.subjectId,
        category: e.category,
        durationMinutes: e.durationMinutes,
      }))
      .filter((e) => Boolean(e.date));

    const studyByDate = aggregateStudyByDate({
      sessions: state.studySessions,
      manualDailyEntries: manualEntries,
      subjects: state.subjects,
    });

    const todayStudy = studyByDate.get(todayDate);

    const { currentSlot, nextSlot } = getCurrentAndNextTimetableSlots({
      sessions: state.timetableSessions,
      subjects: state.subjects,
      chapters: state.chapters,
    });

    const termMap = new Map(state.terms.map((t) => [t.id, t]));
    const subjectMap = new Map(state.subjects.map((s) => [s.id, s]));
    const chapterMap = new Map(state.chapters.map((c) => [c.id, c]));
    const catMap = new Map(state.practiceCategories.map((c) => [c.id, c]));

    const enrichedTasks: EnrichedTask[] = state.tasks.map((t) => {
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
      terms: state.terms,
      subjects: state.subjects,
      termSubjects: state.termSubjects,
      chapters: state.chapters,
      categories: state.practiceCategories,
      tasks: state.tasks,
      sessions: state.studySessions,
      todayDate,
    });

    const upcomingExams = state.exams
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
      dailyTargetMinutes: state.userSettings.dailyStudyTargetMinutes,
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
    const state = await readState();
    return {
      subjects: state.subjects,
      terms: [...state.terms].sort((a, b) => a.termNumber - b.termNumber),
      termSubjects: state.termSubjects,
      practiceCategories: [...state.practiceCategories].sort(
        (a, b) => a.sortOrder - b.sortOrder
      ),
      chapters: [...state.chapters].sort((a, b) => a.sortOrder - b.sortOrder),
      tasks: state.tasks,
      studySessions: state.studySessions,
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
    return mutateState((state) => {
      const term = state.terms.find((t) => t.id === id);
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

  async createPracticeCategory(input: {
    termSubjectId: string;
    sectionKey: SectionKey;
    name: string;
  }): Promise<PracticeCategoryRecord> {
    return mutateState((state) => {
      const existing = state.practiceCategories.filter(
        (c) =>
          c.termSubjectId === input.termSubjectId &&
          c.sectionKey === input.sectionKey
      );
      const maxOrder = existing.reduce(
        (max, c) => Math.max(max, c.sortOrder),
        0
      );
      const baseSlug = slugify(input.name);
      const slug = existing.some((c) => c.slug === baseSlug)
        ? `${baseSlug}-${Date.now()}`
        : baseSlug;

      const created: PracticeCategoryRecord = {
        id: crypto.randomUUID(),
        termSubjectId: input.termSubjectId,
        sectionKey: input.sectionKey,
        name: input.name.trim(),
        slug,
        sortOrder: maxOrder + 1,
      };
      state.practiceCategories.push(created);
      return created;
    });
  }

  async updatePracticeCategory(
    id: string,
    patch: { name?: string; sortOrder?: number }
  ): Promise<PracticeCategoryRecord> {
    return mutateState((state) => {
      const cat = state.practiceCategories.find((c) => c.id === id);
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

  async deletePracticeCategory(id: string): Promise<void> {
    return mutateState((state) => {
      state.practiceCategories = state.practiceCategories.filter(
        (c) => c.id !== id
      );
      for (const ch of state.chapters) {
        if (ch.categoryCompletions && id in ch.categoryCompletions) {
          delete ch.categoryCompletions[id];
        }
      }
      for (const task of state.tasks) {
        if (task.practiceCategoryId === id) {
          task.practiceCategoryId = null;
        }
      }
    });
  }

  async createChapter(input: {
    termSubjectId: string;
    sectionKey: SectionKey;
    name: string;
    notes?: string;
    targetDate?: string | null;
  }): Promise<ChapterRecord> {
    return mutateState((state) => {
      const ts = state.termSubjects.find((item) => item.id === input.termSubjectId);
      if (!ts) throw new Error("Term subject not found.");

      const existing = state.chapters.filter(
        (c) =>
          c.termSubjectId === input.termSubjectId &&
          c.sectionKey === input.sectionKey
      );
      const maxOrder = existing.reduce(
        (max, c) => Math.max(max, c.sortOrder),
        0
      );
      const now = new Date().toISOString();
      const chapter: ChapterRecord = {
        id: crypto.randomUUID(),
        termSubjectId: input.termSubjectId,
        sectionKey: input.sectionKey,
        name: input.name.trim(),
        learningStatus: "not_started",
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
    return mutateState((state) => {
      const ch = state.chapters.find((c) => c.id === id);
      if (!ch) throw new Error("Chapter not found.");

      if (patch.name !== undefined && patch.name.trim()) {
        ch.name = patch.name.trim();
      }
      if (patch.learningStatus !== undefined) {
        ch.learningStatus = patch.learningStatus;
      }
      if (patch.notes !== undefined) {
        ch.notes = patch.notes;
      }
      if (patch.targetDate !== undefined) {
        ch.targetDate = patch.targetDate;
      }
      if (patch.sortOrder !== undefined) {
        ch.sortOrder = patch.sortOrder;
      }
      if (patch.categoryCompletions !== undefined) {
        ch.categoryCompletions = patch.categoryCompletions;
        // If user starts checking off chapter work, activate the term once
        const anyChecked = Object.values(patch.categoryCompletions).some(Boolean);
        if (anyChecked) {
          const ts = state.termSubjects.find((t) => t.id === ch.termSubjectId);
          if (ts) activateTermIfNeeded(state, ts.termId);
        }
      }
      ch.updatedAt = new Date().toISOString();
      return ch;
    });
  }

  async reorderChapters(orderedIds: string[]): Promise<void> {
    return mutateState((state) => {
      orderedIds.forEach((id, index) => {
        const ch = state.chapters.find((c) => c.id === id);
        if (ch) {
          ch.sortOrder = index + 1;
          ch.updatedAt = new Date().toISOString();
        }
      });
    });
  }

  async deleteChapter(id: string): Promise<void> {
    return mutateState((state) => {
      state.chapters = state.chapters.filter((c) => c.id !== id);
      for (const task of state.tasks) {
        if (task.chapterId === id) task.chapterId = null;
      }
    });
  }

  async listTasks(): Promise<TaskRecord[]> {
    const state = await readState();
    return [...state.tasks].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt)
    );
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
    return mutateState((state) => {
      const now = new Date().toISOString();
      const status = input.status ?? "not_started";
      const task: TaskRecord = {
        id: crypto.randomUUID(),
        termId: input.termId,
        subjectId: input.subjectId,
        chapterId: input.chapterId ?? null,
        practiceCategoryId: input.practiceCategoryId ?? null,
        title: input.title.trim(),
        description: input.description ?? "",
        priority: input.priority ?? "medium",
        dueDate: input.dueDate ?? null,
        status,
        completedAt: status === "completed" ? now : null,
        createdAt: now,
        updatedAt: now,
      };
      state.tasks.push(task);

      if (status === "in_progress" || status === "completed") {
        activateTermIfNeeded(state, input.termId);
      }

      return task;
    });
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
    return mutateState((state) => {
      const task = state.tasks.find((t) => t.id === id);
      if (!task) throw new Error("Task not found.");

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
      if (patch.dueDate !== undefined) task.dueDate = patch.dueDate;
      if (patch.status !== undefined) {
        task.status = patch.status;
        task.completedAt =
          patch.status === "completed" ? new Date().toISOString() : null;
        if (patch.status === "in_progress" || patch.status === "completed") {
          activateTermIfNeeded(state, task.termId);
        }
      }
      task.updatedAt = new Date().toISOString();
      return task;
    });
  }

  async deleteTask(id: string): Promise<void> {
    return mutateState((state) => {
      state.tasks = state.tasks.filter((t) => t.id !== id);
    });
  }

  async listTimetable(): Promise<TimetableSessionRecord[]> {
    const state = await readState();
    return [...state.timetableSessions].sort(
      (a, b) =>
        a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime)
    );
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
    return mutateState((state) => {
      const created: TimetableSessionRecord = {
        id: crypto.randomUUID(),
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
    id: string,
    patch: Partial<Omit<TimetableSessionRecord, "id">>
  ): Promise<TimetableSessionRecord> {
    return mutateState((state) => {
      const slot = state.timetableSessions.find((s) => s.id === id);
      if (!slot) throw new Error("Timetable slot not found.");
      Object.assign(slot, patch);
      return slot;
    });
  }

  async deleteTimetableSlot(id: string): Promise<void> {
    return mutateState((state) => {
      state.timetableSessions = state.timetableSessions.filter(
        (s) => s.id !== id
      );
    });
  }

  async resetTimetableToDefaults(): Promise<TimetableSessionRecord[]> {
    return mutateState((state) => {
      state.timetableSessions = PRELOADED_TIMETABLE.map((slot) => ({
        id: crypto.randomUUID(),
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
      return state.timetableSessions;
    });
  }

  async getDailyRecord(date: string): Promise<DailyRecordBundle> {
    return mutateState((state) => {
      const row = ensureDailyRecordRow(state, date);
      return buildDailyBundle(state, row);
    });
  }

  async getWeeklyRecords(dates: string[]): Promise<DailyRecordBundle[]> {
    return mutateState((state) => {
      return dates.map((date) => {
        const row = ensureDailyRecordRow(state, date);
        return buildDailyBundle(state, row);
      });
    });
  }

  async updateDailyActivity(input: {
    date: string;
    activityKey: string;
    completed?: boolean;
    actualTime?: string;
    durationMinutes?: number | null;
    notes?: string;
  }): Promise<DailyRecordBundle> {
    return mutateState((state) => {
      const row = ensureDailyRecordRow(state, input.date);
      let entry = state.dailyActivities.find(
        (a) =>
          a.dailyRecordId === row.id && a.activityKey === input.activityKey
      );
      if (!entry) {
        const tpl = state.userSettings.routineActivities.find(
          (r) => r.key === input.activityKey
        );
        entry = {
          id: crypto.randomUUID(),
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
      row.updatedAt = new Date().toISOString();

      return buildDailyBundle(state, row);
    });
  }

  async upsertDailyManualStudy(input: {
    date: string;
    subjectId: string;
    category: StudyCategory;
    durationMinutes: number;
    notes?: string;
  }): Promise<DailyRecordBundle> {
    return mutateState((state) => {
      const row = ensureDailyRecordRow(state, input.date);
      let entry = state.dailyStudyEntries.find(
        (e) =>
          e.dailyRecordId === row.id &&
          e.subjectId === input.subjectId &&
          e.category === input.category
      );
      if (!entry) {
        entry = {
          id: crypto.randomUUID(),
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
      row.updatedAt = new Date().toISOString();
      return buildDailyBundle(state, row);
    });
  }

  async updateDailySleep(input: {
    date: string;
    eveningSleepMinutes?: number;
    nightSleepMinutes?: number;
    sleepingTime?: string;
    notes?: string;
  }): Promise<DailyRecordBundle> {
    return mutateState((state) => {
      const row = ensureDailyRecordRow(state, input.date);
      let sleep = state.sleepRecords.find((s) => s.dailyRecordId === row.id);
      if (!sleep) {
        sleep = {
          id: crypto.randomUUID(),
          dailyRecordId: row.id,
          eveningSleepMinutes: 0,
          nightSleepMinutes: 0,
          sleepingTime: "",
          notes: "",
        };
        state.sleepRecords.push(sleep);
      }
      if (input.eveningSleepMinutes !== undefined) {
        sleep.eveningSleepMinutes = Math.max(
          0,
          Math.round(input.eveningSleepMinutes)
        );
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
      row.updatedAt = new Date().toISOString();
      return buildDailyBundle(state, row);
    });
  }

  async updateDailyNotes(
    date: string,
    notes: string
  ): Promise<DailyRecordBundle> {
    return mutateState((state) => {
      const row = ensureDailyRecordRow(state, date);
      row.notes = notes;
      row.updatedAt = new Date().toISOString();
      return buildDailyBundle(state, row);
    });
  }

  async listStudySessions(): Promise<StudySessionRecord[]> {
    const state = await readState();
    return [...state.studySessions].sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt)
    );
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
    return mutateState((state) => {
      if (input.clientSessionId) {
        const duplicate = state.studySessions.find(
          (s) => s.clientSessionId === input.clientSessionId
        );
        if (duplicate) return duplicate;
      }

      if (input.activeDurationSeconds <= 0) {
        throw new Error("Active study duration must be greater than zero.");
      }

      const created: StudySessionRecord = {
        id: crypto.randomUUID(),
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

      // Automatic term activation when a study session is associated with a term
      activateTermIfNeeded(state, input.termId);

      return created;
    });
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
    return mutateState((state) => {
      const session = state.studySessions.find((s) => s.id === id);
      if (!session) throw new Error("Study session not found.");
      Object.assign(session, patch);
      return session;
    });
  }

  async deleteStudySession(id: string): Promise<void> {
    return mutateState((state) => {
      state.studySessions = state.studySessions.filter((s) => s.id !== id);
    });
  }

  async listExams(): Promise<ExamRecord[]> {
    const state = await readState();
    return [...state.exams].sort((a, b) =>
      b.examDate.localeCompare(a.examDate)
    );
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
    const percentage = calculateExamPercentage(
      input.marksObtained,
      input.totalMarks
    );
    return mutateState((state) => {
      const now = new Date().toISOString();
      const exam: ExamRecord = {
        id: crypto.randomUUID(),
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
      const exam = state.exams.find((e) => e.id === id);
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

  async deleteExam(id: string): Promise<void> {
    return mutateState((state) => {
      state.exams = state.exams.filter((e) => e.id !== id);
    });
  }

  async getNotificationPreferences(): Promise<NotificationPreferencesRecord> {
    const state = await readState();
    return state.notificationPreferences;
  }

  async updateNotificationPreferences(
    patch: Partial<Omit<NotificationPreferencesRecord, "id">>
  ): Promise<NotificationPreferencesRecord> {
    return mutateState((state) => {
      Object.assign(state.notificationPreferences, patch);
      return state.notificationPreferences;
    });
  }

  async listPushSubscriptions(): Promise<PushSubscriptionRecord[]> {
    const state = await readState();
    return state.pushSubscriptions;
  }

  async savePushSubscription(input: {
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent?: string;
  }): Promise<PushSubscriptionRecord> {
    return mutateState((state) => {
      const existing = state.pushSubscriptions.find(
        (s) => s.endpoint === input.endpoint
      );
      if (existing) {
        existing.p256dh = input.p256dh;
        existing.auth = input.auth;
        existing.userAgent = input.userAgent ?? existing.userAgent;
        return existing;
      }
      const created: PushSubscriptionRecord = {
        id: crypto.randomUUID(),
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

  async deletePushSubscription(endpoint: string): Promise<void> {
    return mutateState((state) => {
      state.pushSubscriptions = state.pushSubscriptions.filter(
        (s) => s.endpoint !== endpoint
      );
    });
  }

  async getUserSettings(): Promise<UserSettingsRecord> {
    const state = await readState();
    return state.userSettings;
  }

  async updateUserSettings(patch: {
    theme?: "dark" | "light";
    timezone?: string;
    dailyStudyTargetMinutes?: number;
    routineActivities?: RoutineActivityTemplate[];
  }): Promise<UserSettingsRecord> {
    return mutateState((state) => {
      if (patch.theme !== undefined) state.userSettings.theme = patch.theme;
      if (patch.timezone !== undefined) {
        state.userSettings.timezone = patch.timezone;
      }
      if (patch.dailyStudyTargetMinutes !== undefined) {
        state.userSettings.dailyStudyTargetMinutes = Math.max(
          30,
          Math.min(1440, Math.round(patch.dailyStudyTargetMinutes))
        );
      }
      if (patch.routineActivities !== undefined) {
        state.userSettings.routineActivities = patch.routineActivities;
        // Also update today's label display without erasing historical completions
        const today = toColomboDateString();
        const todayRow = state.dailyRecords.find((r) => r.recordDate === today);
        if (todayRow) {
          for (const tpl of patch.routineActivities) {
            const existing = state.dailyActivities.find(
              (a) =>
                a.dailyRecordId === todayRow.id && a.activityKey === tpl.key
            );
            if (existing) {
              existing.activityLabel = tpl.label;
              existing.isTimeEntry = tpl.isTimeEntry;
              existing.sortOrder = tpl.sortOrder;
            } else {
              state.dailyActivities.push({
                id: crypto.randomUUID(),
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
      return state.userSettings;
    });
  }

  async exportAllData(): Promise<Record<string, unknown>> {
    const state = await readState();
    return {
      exportedAt: new Date().toISOString(),
      mode: "local",
      ...state,
    };
  }
}


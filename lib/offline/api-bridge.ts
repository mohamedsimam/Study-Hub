"use client";

import {
  aggregateStudyByDate,
  buildTermSummaries,
  calculateExamPercentage,
  computeDateRangeAnalytics,
  computeDetailedStudyAnalytics,
  computeExamAnalytics,
  computeWeeklyTrackerMetrics,
  getCurrentAndNextTimetableSlots,
  getRevisionStageTitleAndDescription,
  isTaskOverdue,
} from "@/lib/analytics/calculations";
import {
  DEFAULT_DAILY_STUDY_TARGET_MINUTES,
  DEFAULT_ROUTINE_ACTIVITIES,
} from "@/lib/constants/defaults";
import {
  addDaysToDateString,
  getWeekDatesMondayFirst,
  splitSessionByColomboDate,
  toColomboDateString,
} from "@/lib/date/colombo";
import type { AcademicWorkspaceData } from "@/lib/db/repository";
import {
  calculateEveningSleepMinutes,
  calculateNightSleepMinutes,
  computeSleepAnalytics,
  type SleepAnalyticsDayInput,
} from "@/lib/sleep/calculations";
import {
  cacheAuthState,
  readCachedAuthState,
  readPendingStudySessions,
} from "@/lib/offline/sync";
import type {
  ChapterRecord,
  ChapterUnitRecord,
  DailyActivityEntryRecord,
  DailyRecordBundle,
  DashboardSnapshot,
  ExamRecord,
  NotificationPreferencesRecord,
  PracticeCategoryRecord,
  RoutineActivityTemplate,
  StudyCategory,
  StudySessionRecord,
  SubjectRecord,
  TaskRecord,
  TermRecord,
  TimetableSessionRecord,
  UnitPaperEntryRecord,
  UnitPaperType,
  UserProfile,
  UserSettingsRecord,
} from "@/types";

export const OFFLINE_MUTATIONS_PREFIX = "study-hub-offline-mutations-v1:";
export const OFFLINE_API_CACHE_PREFIX = "study-hub-api-cache-v1:";
export const OFFLINE_ID_MAP_PREFIX = "study-hub-offline-idmap-v1:";
export const OFFLINE_DIRECT_HEADER = "x-study-hub-direct";
export const OFFLINE_QUEUE_EVENT = "study-hub-offline-queue-changed";
export const OFFLINE_SYNCED_EVENT = "study-hub-offline-synced";

export interface OfflineMutationItem {
  id: string;
  profileId: string;
  method: "POST" | "PATCH" | "PUT" | "DELETE";
  url: string; // pathname + search
  body: Record<string, unknown> | null;
  tempId?: string;
  createdAt: string;
}

interface TasksCachePayload {
  tasks: TaskRecord[];
  terms: TermRecord[];
  subjects: SubjectRecord[];
  termSubjects: AcademicWorkspaceData["termSubjects"];
  chapters: ChapterRecord[];
  practiceCategories: PracticeCategoryRecord[];
}

interface ExamsCachePayload {
  exams: ExamRecord[];
  terms: TermRecord[];
  subjects: SubjectRecord[];
  subjectStats: ReturnType<typeof computeExamAnalytics>;
}

interface TimetableCachePayload {
  slots: TimetableSessionRecord[];
  terms: TermRecord[];
  subjects: SubjectRecord[];
  termSubjects: AcademicWorkspaceData["termSubjects"];
  chapters: ChapterRecord[];
}

interface StudySessionsCachePayload {
  sessions: StudySessionRecord[];
  terms: TermRecord[];
  subjects: SubjectRecord[];
  termSubjects: AcademicWorkspaceData["termSubjects"];
  chapters: ChapterRecord[];
  tasks: TaskRecord[];
}

interface DailyTrackerCachePayload {
  date: string;
  weekAnchor: string;
  subjects: SubjectRecord[];
  daily: DailyRecordBundle;
  weekly: DailyRecordBundle[];
  weeklyMetrics: ReturnType<typeof computeWeeklyTrackerMetrics>;
}

interface SettingsCachePayload {
  settings: UserSettingsRecord;
  storageMode: "supabase" | "local";
  supabaseConfigured: boolean;
  pinProtectionEnabled: boolean;
}

interface ProfileCachePayload {
  profile: UserProfile;
}

interface NotificationsCachePayload {
  preferences: NotificationPreferencesRecord;
  reminders: unknown[];
  subscriptionsCount: number;
  webPushConfigured: boolean;
}

let nativeFetchRef: typeof window.fetch | null = null;
let interceptorInstalled = false;
let activeMutationFlush: Promise<{
  flushed: number;
  remaining: number;
  authRequired?: boolean;
}> | null = null;

function hasWindow(): boolean {
  return typeof window !== "undefined";
}

function getNativeFetch(): typeof window.fetch {
  if (nativeFetchRef) return nativeFetchRef;
  return window.fetch.bind(window);
}

export function getOfflineProfileScopeId(): string {
  const cached = readCachedAuthState();
  return cached?.profile?.id || "default";
}

function mutationsKey(profileId: string): string {
  return `${OFFLINE_MUTATIONS_PREFIX}${profileId}`;
}

function idMapKey(profileId: string): string {
  return `${OFFLINE_ID_MAP_PREFIX}${profileId}`;
}

function apiCacheKey(profileId: string, urlPath: string): string {
  return `${OFFLINE_API_CACHE_PREFIX}${profileId}:${urlPath}`;
}

function dispatchOfflineEvent(name: string, detail?: Record<string, unknown>) {
  if (!hasWindow()) return;
  try {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  } catch {
    // Ignore CustomEvent issues in restricted contexts
  }
}

export function readOfflineMutationQueue(
  profileId = getOfflineProfileScopeId()
): OfflineMutationItem[] {
  if (!hasWindow()) return [];
  try {
    const raw = window.localStorage.getItem(mutationsKey(profileId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineMutationItem[]) : [];
  } catch {
    return [];
  }
}

export function writeOfflineMutationQueue(
  items: OfflineMutationItem[],
  profileId = getOfflineProfileScopeId()
): void {
  if (!hasWindow()) return;
  try {
    if (items.length === 0) {
      window.localStorage.removeItem(mutationsKey(profileId));
    } else {
      window.localStorage.setItem(mutationsKey(profileId), JSON.stringify(items));
    }
  } catch {
    // Ignore quota errors
  }
  dispatchOfflineEvent(OFFLINE_QUEUE_EVENT);
}

export function getPendingOfflineMutationCount(
  profileId = getOfflineProfileScopeId()
): number {
  return readOfflineMutationQueue(profileId).length;
}

export function getTotalOfflinePendingCount(
  profileId = getOfflineProfileScopeId()
): number {
  return (
    readOfflineMutationQueue(profileId).length + readPendingStudySessions().length
  );
}

function readIdMap(profileId: string): Record<string, string> {
  if (!hasWindow()) return {};
  try {
    const raw = window.localStorage.getItem(idMapKey(profileId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

function writeIdMap(profileId: string, map: Record<string, string>): void {
  if (!hasWindow()) return;
  try {
    window.localStorage.setItem(idMapKey(profileId), JSON.stringify(map));
  } catch {
    // Ignore quota errors
  }
}

export function readCachedApiResponse<T = unknown>(
  urlPath: string,
  profileId = getOfflineProfileScopeId()
): T | null {
  if (!hasWindow()) return null;
  try {
    const raw = window.localStorage.getItem(apiCacheKey(profileId, urlPath));
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function writeCachedApiResponse(
  urlPath: string,
  data: unknown,
  profileId = getOfflineProfileScopeId()
): void {
  if (!hasWindow()) return;
  try {
    window.localStorage.setItem(
      apiCacheKey(profileId, urlPath),
      JSON.stringify(data)
    );
  } catch {
    // Ignore storage quota issues
  }
}

function listCachedDailyTrackerKeys(profileId: string): string[] {
  if (!hasWindow()) return [];
  const prefix = apiCacheKey(profileId, "/api/daily-tracker");
  const urls: string[] = [];
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key && key.startsWith(prefix)) {
      urls.push(key.slice(`${OFFLINE_API_CACHE_PREFIX}${profileId}:`.length));
    }
  }
  return urls;
}

function collectCachedDailyBundles(profileId: string): Map<string, DailyRecordBundle> {
  const map = new Map<string, DailyRecordBundle>();
  const keys = listCachedDailyTrackerKeys(profileId);
  for (const urlPath of keys) {
    const payload = readCachedApiResponse<DailyTrackerCachePayload>(
      urlPath,
      profileId
    );
    if (!payload) continue;
    if (payload.daily?.recordDate) {
      map.set(payload.daily.recordDate, payload.daily);
    }
    if (Array.isArray(payload.weekly)) {
      for (const b of payload.weekly) {
        if (b?.recordDate && !map.has(b.recordDate)) {
          map.set(b.recordDate, b);
        }
      }
    }
  }
  return map;
}

function newClientUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `temp-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeUrlPath(input: string): string {
  if (input.startsWith("http://") || input.startsWith("https://")) {
    const u = new URL(input);
    return `${u.pathname}${u.search}`;
  }
  return input;
}

function isNetworkFailureError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return true;
  }
  if (err instanceof TypeError) return true;
  if (err instanceof Error) {
    const msg = err.message.toLowerCase();
    return (
      msg.includes("fetch") ||
      msg.includes("network") ||
      msg.includes("offline") ||
      msg.includes("load failed")
    );
  }
  return false;
}

function sessionSlicesByDate(session: {
  startedAt: string;
  endedAt: string;
  activeDurationSeconds: number;
}): Record<string, number> {
  const startMs = new Date(session.startedAt).getTime();
  const endMs = new Date(session.endedAt).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) return {};
  const map: Record<string, number> = {};
  for (const slice of splitSessionByColomboDate(
    startMs,
    endMs,
    session.activeDurationSeconds
  )) {
    map[slice.date] = (map[slice.date] ?? 0) + slice.seconds;
  }
  return map;
}

function createEmptyDailyBundle(
  date: string,
  activitiesTemplate: RoutineActivityTemplate[],
  studySessions: StudySessionRecord[],
  subjects: SubjectRecord[]
): DailyRecordBundle {
  const dailyRecordId = `offline-daily-${date}`;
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

  for (const session of studySessions) {
    if (session.source !== "timer") continue;
    const slices = sessionSlicesByDate(session);
    const secs = slices[date];
    if (secs && timerSecondsBySubjectCategory[session.subjectId]) {
      timerSecondsBySubjectCategory[session.subjectId][session.category] =
        (timerSecondsBySubjectCategory[session.subjectId][session.category] ??
          0) + secs;
    }
  }

  const activities: DailyActivityEntryRecord[] = activitiesTemplate.map(
    (tpl, idx) => ({
      id: `${dailyRecordId}-act-${tpl.key}`,
      dailyRecordId,
      activityKey: tpl.key,
      activityLabel: tpl.label,
      sortOrder: tpl.sortOrder ?? idx + 1,
      isTimeEntry: tpl.isTimeEntry,
      completed: false,
      actualTime: "",
      durationMinutes: null,
      notes: "",
    })
  );

  return {
    id: dailyRecordId,
    recordDate: date,
    notes: "",
    isSaved: false,
    previousDaySleepingTime: "",
    activities,
    manualStudyEntries: [],
    timerSecondsBySubjectCategory,
    sleep: {
      id: `${dailyRecordId}-sleep`,
      dailyRecordId,
      eveningSleepMinutes: 0,
      nightSleepMinutes: 0,
      sleepingTime: "",
      eveningSleepStart: "",
      eveningSleepEnd: "",
      nightSleepManualOverride: false,
      notes: "",
    },
  };
}

function recomputeDailyTrackerPayload(
  payload: DailyTrackerCachePayload,
  studySessions: StudySessionRecord[],
  subjects: SubjectRecord[]
): DailyTrackerCachePayload {
  const manualEntries = payload.weekly.flatMap((bundle) =>
    bundle.manualStudyEntries.map((m) => ({
      date: bundle.recordDate,
      subjectId: m.subjectId,
      category: m.category,
      durationMinutes: m.durationMinutes,
    }))
  );
  const studyByDate = aggregateStudyByDate({
    sessions: studySessions,
    manualDailyEntries: manualEntries,
    subjects,
  });
  const weeklyMetrics = computeWeeklyTrackerMetrics({
    anchorDate: payload.weekAnchor,
    dailyBundles: payload.weekly,
    studyByDate,
  });
  return {
    ...payload,
    weeklyMetrics,
  };
}

function rebuildDashboardSnapshot(profileId: string): void {
  const dash = readCachedApiResponse<DashboardSnapshot>(
    "/api/dashboard",
    profileId
  );
  if (!dash) return;

  const academics = readCachedApiResponse<AcademicWorkspaceData>(
    "/api/academics",
    profileId
  );
  const tasksCache = readCachedApiResponse<TasksCachePayload>(
    "/api/tasks",
    profileId
  );
  const examsCache = readCachedApiResponse<ExamsCachePayload>(
    "/api/exams",
    profileId
  );
  const timetableCache = readCachedApiResponse<TimetableCachePayload>(
    "/api/timetable",
    profileId
  );
  const settingsCache = readCachedApiResponse<SettingsCachePayload>(
    "/api/settings",
    profileId
  );
  const dailyBundles = collectCachedDailyBundles(profileId);
  const today = toColomboDateString();

  const subjects = academics?.subjects ?? tasksCache?.subjects ?? [];
  const terms = academics?.terms ?? tasksCache?.terms ?? [];
  const termSubjects =
    academics?.termSubjects ?? tasksCache?.termSubjects ?? [];
  const chapters = academics?.chapters ?? tasksCache?.chapters ?? [];
  const practiceCategories =
    academics?.practiceCategories ?? tasksCache?.practiceCategories ?? [];
  const tasks = academics?.tasks ?? tasksCache?.tasks ?? [];
  const studySessions = academics?.studySessions ?? [];

  const termMap = new Map(terms.map((t) => [t.id, t]));
  const allSubjectsForMap = [...subjects, ...(examsCache?.subjects ?? [])];
  const subjMap = new Map(allSubjectsForMap.map((s) => [s.id, s]));
  const chMap = new Map(chapters.map((c) => [c.id, c]));
  const catMap = new Map(practiceCategories.map((c) => [c.id, c]));

  const nextDash: DashboardSnapshot = { ...dash, todayDate: today };

  if (tasks.length > 0 || dash.tasks) {
    nextDash.tasks = tasks.map((task) => {
      const term = termMap.get(task.termId);
      const subj = subjMap.get(task.subjectId);
      const ch = task.chapterId ? chMap.get(task.chapterId) : undefined;
      const cat = task.practiceCategoryId
        ? catMap.get(task.practiceCategoryId)
        : undefined;
      return {
        ...task,
        termName: term?.name ?? `Term ${term?.termNumber ?? 1}`,
        termNumber: term?.termNumber ?? 1,
        subjectSlug: subj?.slug ?? "physics",
        subjectName: subj?.name ?? "Subject",
        chapterName: ch?.name ?? null,
        practiceCategoryName: cat?.name ?? null,
        isOverdue: isTaskOverdue(task, today),
      };
    });
  }

  if (academics) {
    nextDash.terms = buildTermSummaries({
      terms,
      subjects,
      termSubjects,
      chapterUnits: academics.chapterUnits ?? [],
      unitPaperEntries: academics.unitPaperEntries ?? [],
      chapters,
      categories: practiceCategories,
      tasks,
      sessions: studySessions,
      todayDate: today,
    });
  }

  if (studySessions.length > 0 || dailyBundles.has(today)) {
    const todayManualEntries =
      dailyBundles.get(today)?.manualStudyEntries.map((m) => ({
        date: today,
        subjectId: m.subjectId,
        category: m.category,
        durationMinutes: m.durationMinutes,
      })) ?? [];
    const studyByDate = aggregateStudyByDate({
      sessions: studySessions,
      manualDailyEntries: todayManualEntries,
      subjects,
    });
    const todayAgg = studyByDate.get(today);
    if (todayAgg) {
      nextDash.todayStudySeconds = todayAgg.totalSeconds;
      nextDash.todayTimerSeconds = todayAgg.timerSeconds;
      nextDash.todayManualSeconds = todayAgg.manualSeconds;
      nextDash.subjectSecondsToday = todayAgg.bySubject;
      nextDash.completedSessionsToday = studySessions.filter((s) => {
        const slices = sessionSlicesByDate(s);
        return Boolean(slices[today]);
      }).length;
    }
  }

  if (timetableCache?.slots) {
    const { currentSlot, nextSlot } = getCurrentAndNextTimetableSlots({
      sessions: timetableCache.slots,
      subjects: timetableCache.subjects ?? subjects,
      chapters: timetableCache.chapters ?? chapters,
    });
    nextDash.currentSlot = currentSlot;
    nextDash.nextSlot = nextSlot;
  }

  if (settingsCache?.settings) {
    nextDash.dailyTargetMinutes = settingsCache.settings.dailyStudyTargetMinutes;
  }

  if (examsCache?.exams) {
    nextDash.upcomingExams = examsCache.exams
      .filter((e) => e.examDate >= today)
      .sort((a, b) => a.examDate.localeCompare(b.examDate))
      .slice(0, 6)
      .map((e) => {
        const s = subjMap.get(e.subjectId);
        return {
          id: e.id,
          name: e.name,
          examDate: e.examDate,
          subjectName: s?.name ?? "Subject",
          subjectSlug: s?.slug ?? "physics",
        };
      });
  }

  writeCachedApiResponse("/api/dashboard", nextDash, profileId);
}

function synthesizeDailyTrackerResponse(
  urlPath: string,
  profileId: string
): DailyTrackerCachePayload | null {
  const url = new URL(urlPath, "http://localhost");
  const today = toColomboDateString();
  const date = url.searchParams.get("date") || today;
  const weekAnchor = url.searchParams.get("weekAnchor") || date;
  const weekDates = getWeekDatesMondayFirst(weekAnchor);

  const academics = readCachedApiResponse<AcademicWorkspaceData>(
    "/api/academics",
    profileId
  );
  const settings = readCachedApiResponse<SettingsCachePayload>(
    "/api/settings",
    profileId
  );
  const existingBundles = collectCachedDailyBundles(profileId);
  const firstCachedDailyUrl = listCachedDailyTrackerKeys(profileId)[0];
  const firstCachedDaily = firstCachedDailyUrl
    ? readCachedApiResponse<DailyTrackerCachePayload>(
        firstCachedDailyUrl,
        profileId
      )
    : null;

  const subjects = academics?.subjects ?? firstCachedDaily?.subjects ?? [];
  if (subjects.length === 0 && existingBundles.size === 0) {
    return null;
  }

  const template: RoutineActivityTemplate[] =
    settings?.settings?.routineActivities ??
    (firstCachedDaily?.daily?.activities?.map((a) => ({
      key: a.activityKey,
      label: a.activityLabel,
      isTimeEntry: a.isTimeEntry,
      sortOrder: a.sortOrder,
    })) ||
      DEFAULT_ROUTINE_ACTIVITIES);

  const sessions = academics?.studySessions ?? [];

  const getBundleForDate = (targetDate: string): DailyRecordBundle => {
    const found = existingBundles.get(targetDate);
    if (found) return found;
    return createEmptyDailyBundle(targetDate, template, sessions, subjects);
  };

  const daily = getBundleForDate(date);
  const weekly = weekDates.map((d) => getBundleForDate(d));

  return recomputeDailyTrackerPayload(
    {
      date,
      weekAnchor,
      subjects,
      daily,
      weekly,
      weeklyMetrics: computeWeeklyTrackerMetrics({
        anchorDate: weekAnchor,
        dailyBundles: weekly,
        studyByDate: new Map(),
      }),
    },
    sessions,
    subjects
  );
}

function synthesizeAnalyticsResponse(
  urlPath: string,
  profileId: string
): Record<string, unknown> | null {
  const academics = readCachedApiResponse<AcademicWorkspaceData>(
    "/api/academics",
    profileId
  );
  if (!academics) return null;

  const settings = readCachedApiResponse<SettingsCachePayload>(
    "/api/settings",
    profileId
  );
  const bundles = collectCachedDailyBundles(profileId);

  const url = new URL(urlPath, "http://localhost");
  const today = toColomboDateString();
  const mode = url.searchParams.get("mode") || "weekly";
  const anchor = url.searchParams.get("anchor") || today;
  const customStart =
    url.searchParams.get("start") || addDaysToDateString(today, -6);
  const customEnd = url.searchParams.get("end") || today;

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

  const manualEntries: Array<{
    date: string;
    subjectId: string;
    category: StudyCategory;
    durationMinutes: number;
  }> = [];
  for (const [recordDate, bundle] of bundles.entries()) {
    for (const entry of bundle.manualStudyEntries) {
      manualEntries.push({
        date: recordDate,
        subjectId: entry.subjectId,
        category: entry.category,
        durationMinutes: entry.durationMinutes,
      });
    }
  }

  const studyByDate = aggregateStudyByDate({
    sessions: academics.studySessions,
    manualDailyEntries: manualEntries,
    subjects: academics.subjects,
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
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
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
    (
      (settings?.settings?.dailyStudyTargetMinutes ??
        DEFAULT_DAILY_STUDY_TARGET_MINUTES) / 60
    ).toFixed(2)
  );

  const details = computeDetailedStudyAnalytics({
    startDate,
    endDate,
    todayDate: today,
    dailyTargetHours,
    sessions: academics.studySessions,
    manualDailyEntries: manualEntries,
    subjects: academics.subjects,
    terms: academics.terms,
    chapters: academics.chapters,
    studyByDate,
  });

  const terms = buildTermSummaries({
    terms: academics.terms,
    subjects: academics.subjects,
    termSubjects: academics.termSubjects,
    chapterUnits: academics.chapterUnits ?? [],
    unitPaperEntries: academics.unitPaperEntries ?? [],
    chapters: academics.chapters,
    categories: academics.practiceCategories,
    tasks: academics.tasks,
    sessions: academics.studySessions,
    todayDate: today,
  });

  return {
    mode,
    today,
    dailyTargetHours,
    current,
    previous,
    monthlySeries,
    terms,
    details,
  };
}

function synthesizeSleepAnalyticsResponse(
  urlPath: string,
  profileId: string
): Record<string, unknown> | null {
  const bundles = collectCachedDailyBundles(profileId);
  const url = new URL(urlPath, "http://localhost");
  const today = toColomboDateString();
  const mode = url.searchParams.get("mode") || "weekly";
  const anchor = url.searchParams.get("anchor") || today;
  const customStart =
    url.searchParams.get("start") || addDaysToDateString(today, -13);
  const customEnd = url.searchParams.get("end") || today;

  const allRecords: SleepAnalyticsDayInput[] = Array.from(bundles.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([recordDate, b]) => {
      const wakeUpTime =
        b.activities.find((a) => a.activityKey === "wake_up_time")
          ?.actualTime ?? "";
      const prevSleeping =
        bundles.get(addDaysToDateString(recordDate, -1))?.sleep?.sleepingTime ??
        b.previousDaySleepingTime ??
        "";
      const autoNight = calculateNightSleepMinutes(prevSleeping, wakeUpTime);
      const nightSleepMinutes =
        !b.sleep.nightSleepManualOverride && autoNight !== null
          ? autoNight
          : b.sleep.nightSleepMinutes;
      return {
        recordDate,
        wakeUpTime,
        sleepingTime: b.sleep.sleepingTime ?? "",
        nightSleepMinutes,
        eveningSleepMinutes: b.sleep.eveningSleepMinutes ?? 0,
        eveningSleepStart: b.sleep.eveningSleepStart ?? "",
        eveningSleepEnd: b.sleep.eveningSleepEnd ?? "",
        nightSleepManualOverride: Boolean(b.sleep.nightSleepManualOverride),
      };
    });

  let startDate = today;
  let endDate = today;
  if (mode === "weekly") {
    const weekDates = getWeekDatesMondayFirst(anchor);
    startDate = weekDates[0];
    endDate = weekDates[6];
  } else if (mode === "monthly") {
    const [y, m] = anchor.split("-").map(Number);
    startDate = `${y}-${String(m).padStart(2, "0")}-01`;
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    endDate = `${y}-${String(m).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;
  } else if (mode === "yearly") {
    const [y] = anchor.split("-").map(Number);
    startDate = `${y}-01-01`;
    endDate = `${y}-12-31`;
  } else if (mode === "all") {
    const logged = allRecords
      .filter(
        (r) =>
          r.nightSleepMinutes > 0 ||
          r.eveningSleepMinutes > 0 ||
          Boolean(r.sleepingTime) ||
          Boolean(r.wakeUpTime)
      )
      .map((r) => r.recordDate);
    startDate = logged[0] ?? addDaysToDateString(today, -29);
    endDate =
      logged[logged.length - 1] && logged[logged.length - 1] > today
        ? logged[logged.length - 1]
        : today;
  } else {
    startDate = customStart <= customEnd ? customStart : customEnd;
    endDate = customEnd >= customStart ? customEnd : customStart;
  }

  return {
    mode,
    today,
    analytics: computeSleepAnalytics({
      allRecords,
      startDate,
      endDate,
      todayDate: today,
    }),
  };
}

function getOfflineGetFallback(
  urlPath: string,
  profileId: string
): unknown | null {
  const pathname = urlPath.split("?")[0];

  if (pathname === "/api/analytics") {
    // Recompute from live offline caches when possible so offline timer/manual changes reflect immediately
    const computed = synthesizeAnalyticsResponse(urlPath, profileId);
    if (computed) return computed;
  }

  if (pathname === "/api/sleep-analytics") {
    const computed = synthesizeSleepAnalyticsResponse(urlPath, profileId);
    if (computed) return computed;
  }

  const exact = readCachedApiResponse(urlPath, profileId);
  if (exact !== null) return exact;

  if (pathname === "/api/daily-tracker") {
    return synthesizeDailyTrackerResponse(urlPath, profileId);
  }

  if (pathname === "/api/tasks") {
    const academics = readCachedApiResponse<AcademicWorkspaceData>(
      "/api/academics",
      profileId
    );
    if (academics) {
      return {
        tasks: academics.tasks,
        terms: academics.terms,
        subjects: academics.subjects,
        termSubjects: academics.termSubjects,
        chapters: academics.chapters,
        practiceCategories: academics.practiceCategories,
      };
    }
  }

  if (pathname === "/api/study-sessions") {
    const academics = readCachedApiResponse<AcademicWorkspaceData>(
      "/api/academics",
      profileId
    );
    if (academics) {
      return {
        sessions: academics.studySessions,
        terms: academics.terms,
        subjects: academics.subjects,
        termSubjects: academics.termSubjects,
        chapters: academics.chapters,
        tasks: academics.tasks,
      };
    }
  }

  return null;
}

function activateTermInList(terms: TermRecord[], termId: string, today: string) {
  const nowIso = new Date().toISOString();
  return terms.map((term) => {
    if (term.id !== termId || term.status !== "not_started") return term;
    return {
      ...term,
      status: "active" as const,
      startDate: term.startDate ?? today,
      activatedAt: term.activatedAt ?? nowIso,
    };
  });
}

function applyDailyTrackerUpdateToBundle(
  bundle: DailyRecordBundle,
  body: Record<string, unknown>,
  subjects: SubjectRecord[]
): DailyRecordBundle {
  const type = body.type as string;
  const next: DailyRecordBundle = {
    ...bundle,
    activities: bundle.activities.map((a) => ({ ...a })),
    manualStudyEntries: bundle.manualStudyEntries.map((m) => ({ ...m })),
    sleep: { ...bundle.sleep },
  };

  const applyActivity = (item: {
    activityKey: string;
    completed?: boolean;
    actualTime?: string;
    durationMinutes?: number | null;
    notes?: string;
  }) => {
    const existing = next.activities.find(
      (a) => a.activityKey === item.activityKey
    );
    if (existing) {
      if (item.completed !== undefined) existing.completed = Boolean(item.completed);
      if (item.actualTime !== undefined) existing.actualTime = String(item.actualTime);
      if (item.durationMinutes !== undefined)
        existing.durationMinutes = item.durationMinutes;
      if (item.notes !== undefined) existing.notes = String(item.notes);
    }
  };

  const applyManualStudy = (item: {
    subjectId: string;
    category: StudyCategory;
    durationMinutes: number;
    notes?: string;
  }) => {
    const idx = next.manualStudyEntries.findIndex(
      (m) => m.subjectId === item.subjectId && m.category === item.category
    );
    if (idx >= 0) {
      next.manualStudyEntries[idx] = {
        ...next.manualStudyEntries[idx],
        durationMinutes: Math.max(0, Number(item.durationMinutes) || 0),
        notes: item.notes ?? next.manualStudyEntries[idx].notes,
      };
    } else if (subjects.some((s) => s.id === item.subjectId)) {
      next.manualStudyEntries.push({
        id: newClientUuid(),
        dailyRecordId: next.id,
        subjectId: item.subjectId,
        category: item.category,
        durationMinutes: Math.max(0, Number(item.durationMinutes) || 0),
        notes: item.notes ?? "",
      });
    }
  };

  const applySleep = (sleep: {
    eveningSleepMinutes?: number;
    nightSleepMinutes?: number;
    sleepingTime?: string;
    eveningSleepStart?: string;
    eveningSleepEnd?: string;
    nightSleepManualOverride?: boolean;
    notes?: string;
  }) => {
    if (sleep.eveningSleepStart !== undefined) {
      next.sleep.eveningSleepStart = String(sleep.eveningSleepStart);
    }
    if (sleep.eveningSleepEnd !== undefined) {
      next.sleep.eveningSleepEnd = String(sleep.eveningSleepEnd);
    }
    const autoEvening = calculateEveningSleepMinutes(
      next.sleep.eveningSleepStart,
      next.sleep.eveningSleepEnd
    );
    if (sleep.eveningSleepMinutes !== undefined) {
      next.sleep.eveningSleepMinutes = Math.max(
        0,
        Number(sleep.eveningSleepMinutes) || 0
      );
    } else if (autoEvening !== null) {
      next.sleep.eveningSleepMinutes = autoEvening;
    }
    if (sleep.nightSleepManualOverride !== undefined) {
      next.sleep.nightSleepManualOverride = Boolean(
        sleep.nightSleepManualOverride
      );
    }
    if (sleep.nightSleepMinutes !== undefined) {
      next.sleep.nightSleepMinutes = Math.max(
        0,
        Number(sleep.nightSleepMinutes) || 0
      );
    }
    if (sleep.sleepingTime !== undefined) {
      next.sleep.sleepingTime = String(sleep.sleepingTime);
    }
    if (sleep.notes !== undefined) {
      next.sleep.notes = String(sleep.notes);
    }
  };

  if (type === "batch") {
    if (Array.isArray(body.activities)) {
      for (const act of body.activities) {
        if (act && typeof act === "object" && "activityKey" in act) {
          applyActivity(
            act as {
              activityKey: string;
              completed?: boolean;
              actualTime?: string;
            }
          );
        }
      }
    }
    if (Array.isArray(body.manualStudy)) {
      for (const ms of body.manualStudy) {
        if (ms && typeof ms === "object" && "subjectId" in ms) {
          applyManualStudy(
            ms as {
              subjectId: string;
              category: StudyCategory;
              durationMinutes: number;
            }
          );
        }
      }
    }
    if (body.sleep && typeof body.sleep === "object") {
      applySleep(
        body.sleep as {
          eveningSleepMinutes?: number;
          nightSleepMinutes?: number;
          sleepingTime?: string;
          eveningSleepStart?: string;
          eveningSleepEnd?: string;
          nightSleepManualOverride?: boolean;
        }
      );
    }
    if (typeof body.notes === "string") {
      next.notes = body.notes;
    }
  } else if (type === "activity" && typeof body.activityKey === "string") {
    applyActivity({
      activityKey: body.activityKey,
      completed: body.completed as boolean | undefined,
      actualTime: body.actualTime as string | undefined,
      durationMinutes: body.durationMinutes as number | null | undefined,
      notes: body.notes as string | undefined,
    });
  } else if (
    type === "manual_study" &&
    typeof body.subjectId === "string" &&
    typeof body.category === "string"
  ) {
    applyManualStudy({
      subjectId: body.subjectId,
      category: body.category as StudyCategory,
      durationMinutes: Number(body.durationMinutes ?? 0),
      notes: body.notes as string | undefined,
    });
  } else if (type === "sleep") {
    applySleep({
      eveningSleepMinutes: body.eveningSleepMinutes as number | undefined,
      nightSleepMinutes: body.nightSleepMinutes as number | undefined,
      sleepingTime: body.sleepingTime as string | undefined,
      eveningSleepStart: body.eveningSleepStart as string | undefined,
      eveningSleepEnd: body.eveningSleepEnd as string | undefined,
      nightSleepManualOverride: body.nightSleepManualOverride as
        | boolean
        | undefined,
      notes: body.notes as string | undefined,
    });
  } else if (type === "notes") {
    next.notes = String(body.notes ?? "");
  }

  next.isSaved = true;
  if (!next.sleep.nightSleepManualOverride && next.previousDaySleepingTime) {
    const wakeTime =
      next.activities.find((a) => a.activityKey === "wake_up_time")
        ?.actualTime ?? "";
    const autoNight = calculateNightSleepMinutes(
      next.previousDaySleepingTime,
      wakeTime
    );
    if (autoNight !== null) {
      next.sleep.nightSleepMinutes = autoNight;
    }
  }

  return next;
}

export function applyOptimisticStudySessionToCaches(
  input: {
    clientSessionId?: string | null;
    termId: string;
    subjectId: string;
    chapterId?: string | null;
    taskId?: string | null;
    category: StudyCategory;
    source?: "timer" | "manual";
    startedAt: string;
    endedAt: string;
    activeDurationSeconds: number;
    pausedDurationSeconds?: number;
    notes?: string;
  },
  idOverride?: string,
  profileId = getOfflineProfileScopeId()
): StudySessionRecord {
  const nowIso = new Date().toISOString();
  const today = toColomboDateString();
  const session: StudySessionRecord = {
    id: idOverride || newClientUuid(),
    clientSessionId: input.clientSessionId ?? null,
    termId: input.termId,
    subjectId: input.subjectId,
    chapterId: input.chapterId ?? null,
    taskId: input.taskId ?? null,
    category: input.category,
    source: input.source ?? "timer",
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    activeDurationSeconds: Math.max(0, Math.round(input.activeDurationSeconds)),
    pausedDurationSeconds: Math.max(
      0,
      Math.round(input.pausedDurationSeconds ?? 0)
    ),
    notes: input.notes ?? "",
    createdAt: nowIso,
  };

  const academics = readCachedApiResponse<AcademicWorkspaceData>(
    "/api/academics",
    profileId
  );
  if (academics) {
    const deduped = academics.studySessions.filter(
      (s) =>
        !(
          session.clientSessionId &&
          s.clientSessionId === session.clientSessionId
        ) && s.id !== session.id
    );
    writeCachedApiResponse(
      "/api/academics",
      {
        ...academics,
        terms: activateTermInList(academics.terms, session.termId, today),
        studySessions: [session, ...deduped],
      },
      profileId
    );
  }

  const sessionsCache = readCachedApiResponse<StudySessionsCachePayload>(
    "/api/study-sessions",
    profileId
  );
  if (sessionsCache) {
    const deduped = sessionsCache.sessions.filter(
      (s) =>
        !(
          session.clientSessionId &&
          s.clientSessionId === session.clientSessionId
        ) && s.id !== session.id
    );
    writeCachedApiResponse(
      "/api/study-sessions",
      {
        ...sessionsCache,
        terms: activateTermInList(sessionsCache.terms, session.termId, today),
        sessions: [session, ...deduped],
      },
      profileId
    );
  }

  if (session.source === "timer") {
    const slices = sessionSlicesByDate(session);
    for (const urlPath of listCachedDailyTrackerKeys(profileId)) {
      const payload = readCachedApiResponse<DailyTrackerCachePayload>(
        urlPath,
        profileId
      );
      if (!payload) continue;
      const addSecs = (bundle: DailyRecordBundle): DailyRecordBundle => {
        const extra = slices[bundle.recordDate];
        if (!extra) return bundle;
        const map = { ...bundle.timerSecondsBySubjectCategory };
        const subjCats = {
          mcq: map[session.subjectId]?.mcq ?? 0,
          structure: map[session.subjectId]?.structure ?? 0,
          essay: map[session.subjectId]?.essay ?? 0,
          theory: map[session.subjectId]?.theory ?? 0,
        };
        subjCats[session.category] += extra;
        map[session.subjectId] = subjCats;
        return { ...bundle, timerSecondsBySubjectCategory: map };
      };
      const updatedPayload = recomputeDailyTrackerPayload(
        {
          ...payload,
          daily: addSecs(payload.daily),
          weekly: payload.weekly.map(addSecs),
        },
        academics?.studySessions ?? [session],
        academics?.subjects ?? payload.subjects
      );
      writeCachedApiResponse(urlPath, updatedPayload, profileId);
    }
  }

  rebuildDashboardSnapshot(profileId);
  return session;
}

function applyOptimisticMutation(
  profileId: string,
  params: {
    method: "POST" | "PATCH" | "PUT" | "DELETE";
    url: string;
    body: Record<string, unknown> | null;
    tempId?: string;
  }
): { status: number; data: unknown } {
  const { method, url, body = {}, tempId } = params;
  const pathname = url.split("?")[0];
  const nowIso = new Date().toISOString();
  const today = toColomboDateString();
  const academics = readCachedApiResponse<AcademicWorkspaceData>(
    "/api/academics",
    profileId
  );
  const tasksCache = readCachedApiResponse<TasksCachePayload>(
    "/api/tasks",
    profileId
  );

  // 1. /api/tasks & /api/tasks/[id]
  if (pathname === "/api/tasks" && method === "POST") {
    const status = ((body?.status as string) || "not_started") as TaskRecord["status"];
    const startDate =
      (body?.startDate as string | null | undefined) ??
      (status === "in_progress" ? today : null);
    const created: TaskRecord = {
      id: tempId || newClientUuid(),
      termId: String(body?.termId ?? ""),
      subjectId: String(body?.subjectId ?? ""),
      chapterId: (body?.chapterId as string | null | undefined) ?? null,
      practiceCategoryId:
        (body?.practiceCategoryId as string | null | undefined) ?? null,
      revisionChapterId: null,
      revisionStage: null,
      title: String(body?.title ?? "Task").trim(),
      description: String(body?.description ?? ""),
      priority: ((body?.priority as string) || "medium") as TaskRecord["priority"],
      startDate,
      dueDate: (body?.dueDate as string | null | undefined) ?? null,
      status,
      completedAt: status === "completed" ? nowIso : null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (academics) {
      writeCachedApiResponse(
        "/api/academics",
        {
          ...academics,
          terms: activateTermInList(academics.terms, created.termId, today),
          tasks: [created, ...academics.tasks],
        },
        profileId
      );
    }
    if (tasksCache) {
      writeCachedApiResponse(
        "/api/tasks",
        {
          ...tasksCache,
          terms: activateTermInList(tasksCache.terms, created.termId, today),
          tasks: [created, ...tasksCache.tasks],
        },
        profileId
      );
    }
    const sessionsCache = readCachedApiResponse<StudySessionsCachePayload>(
      "/api/study-sessions",
      profileId
    );
    if (sessionsCache) {
      writeCachedApiResponse(
        "/api/study-sessions",
        {
          ...sessionsCache,
          tasks: [created, ...sessionsCache.tasks],
        },
        profileId
      );
    }
    rebuildDashboardSnapshot(profileId);
    return { status: 201, data: created };
  }

  if (pathname.startsWith("/api/tasks/")) {
    const id = pathname.slice("/api/tasks/".length);
    if (method === "PATCH") {
      let updatedTask: TaskRecord | null = null;
      let prevTaskStatus: TaskRecord["status"] | null = null;
      const patchTask = (t: TaskRecord): TaskRecord => {
        if (t.id !== id) return t;
        prevTaskStatus = t.status;
        const nextStatus =
          (body?.status as TaskRecord["status"] | undefined) ?? t.status;
        let nextStartDate =
          body && "startDate" in body
            ? ((body.startDate as string | null) ?? null)
            : t.startDate;
        if (nextStatus === "in_progress" && !nextStartDate) {
          nextStartDate = today;
        }
        const nextCompletedAt =
          nextStatus === "completed"
            ? t.completedAt ?? nowIso
            : body?.status !== undefined
              ? null
              : t.completedAt;
        const merged: TaskRecord = {
          ...t,
          ...(body as Partial<TaskRecord>),
          status: nextStatus,
          startDate: nextStartDate,
          completedAt: nextCompletedAt,
          updatedAt: nowIso,
        };
        updatedTask = merged;
        return merged;
      };

      const maybeAppendNextRevision = (
        tasksList: TaskRecord[],
        chaptersList: ChapterRecord[]
      ): TaskRecord[] => {
        const u = updatedTask;
        if (
          !u ||
          u.status !== "completed" ||
          prevTaskStatus === "completed" ||
          !u.revisionChapterId ||
          (u.revisionStage !== 1 && u.revisionStage !== 2)
        ) {
          return tasksList;
        }
        const nextStage = (u.revisionStage + 1) as 2 | 3;
        if (
          tasksList.some(
            (t) =>
              t.revisionChapterId === u.revisionChapterId &&
              t.revisionStage === nextStage
          )
        ) {
          return tasksList;
        }
        const revChapter = chaptersList.find(
          (c) => c.id === u.revisionChapterId
        );
        const chName =
          revChapter?.name ??
          u.title.replace(/^3-4-7 Revision #\d+ \(Day \+\d+\):\s*/, "");
        const { title, description, offsetDays } =
          getRevisionStageTitleAndDescription(nextStage, chName, today);
        const nextRevTask: TaskRecord = {
          id: newClientUuid(),
          termId: u.termId,
          subjectId: u.subjectId,
          chapterId: u.revisionChapterId,
          practiceCategoryId: null,
          revisionChapterId: u.revisionChapterId,
          revisionStage: nextStage,
          title,
          description,
          priority: "high",
          startDate: null,
          dueDate: addDaysToDateString(today, offsetDays),
          status: "not_started",
          completedAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        return [nextRevTask, ...tasksList];
      };

      if (academics) {
        const patchedTasks = academics.tasks.map(patchTask);
        const nextTasks = maybeAppendNextRevision(
          patchedTasks,
          academics.chapters
        );
        const activatedTerms = updatedTask
          ? activateTermInList(academics.terms, (updatedTask as TaskRecord).termId, today)
          : academics.terms;
        writeCachedApiResponse(
          "/api/academics",
          { ...academics, terms: activatedTerms, tasks: nextTasks },
          profileId
        );
      }
      if (tasksCache) {
        const patchedTasks = tasksCache.tasks.map(patchTask);
        writeCachedApiResponse(
          "/api/tasks",
          {
            ...tasksCache,
            tasks: maybeAppendNextRevision(patchedTasks, tasksCache.chapters),
          },
          profileId
        );
      }
      rebuildDashboardSnapshot(profileId);
      return { status: 200, data: updatedTask ?? { id, ...body } };
    }
    if (method === "DELETE") {
      if (academics) {
        writeCachedApiResponse(
          "/api/academics",
          { ...academics, tasks: academics.tasks.filter((t) => t.id !== id) },
          profileId
        );
      }
      if (tasksCache) {
        writeCachedApiResponse(
          "/api/tasks",
          { ...tasksCache, tasks: tasksCache.tasks.filter((t) => t.id !== id) },
          profileId
        );
      }
      rebuildDashboardSnapshot(profileId);
      return { status: 200, data: { deleted: true } };
    }
  }

  // 2. /api/chapters & /api/chapters/[id]
  if (pathname === "/api/chapters" && method === "POST") {
    const existingCount =
      academics?.chapters.filter(
        (c) => c.termSubjectId === String(body?.termSubjectId ?? "")
      ).length ?? 0;
    const created: ChapterRecord = {
      id: tempId || newClientUuid(),
      termSubjectId: String(body?.termSubjectId ?? ""),
      sectionKey: ((body?.sectionKey as string) || "main") as ChapterRecord["sectionKey"],
      unitId: (body?.unitId as string | null | undefined) ?? null,
      parentChapterId:
        (body?.parentChapterId as string | null | undefined) ?? null,
      name: String(body?.name ?? "Chapter").trim(),
      learningStatus: "not_started",
      completedDate: null,
      notes: String(body?.notes ?? ""),
      targetDate: (body?.targetDate as string | null | undefined) ?? null,
      sortOrder: Number(body?.sortOrder ?? existingCount + 1),
      categoryCompletions: {},
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    if (academics) {
      writeCachedApiResponse(
        "/api/academics",
        { ...academics, chapters: [...academics.chapters, created] },
        profileId
      );
    }
    if (tasksCache) {
      writeCachedApiResponse(
        "/api/tasks",
        { ...tasksCache, chapters: [...tasksCache.chapters, created] },
        profileId
      );
    }
    rebuildDashboardSnapshot(profileId);
    return { status: 201, data: created };
  }

  if (pathname === "/api/chapters" && method === "PUT") {
    const orderedIds = Array.isArray(body?.orderedIds)
      ? (body.orderedIds as string[])
      : [];
    const orderMap = new Map(orderedIds.map((cid, idx) => [cid, idx + 1]));
    const reorder = (list: ChapterRecord[]) =>
      list.map((c) =>
        orderMap.has(c.id) ? { ...c, sortOrder: orderMap.get(c.id)! } : c
      );
    if (academics) {
      writeCachedApiResponse(
        "/api/academics",
        { ...academics, chapters: reorder(academics.chapters) },
        profileId
      );
    }
    if (tasksCache) {
      writeCachedApiResponse(
        "/api/tasks",
        { ...tasksCache, chapters: reorder(tasksCache.chapters) },
        profileId
      );
    }
    return { status: 200, data: { ok: true } };
  }

  if (pathname.startsWith("/api/chapters/")) {
    const id = pathname.slice("/api/chapters/".length);
    if (method === "PATCH") {
      let updatedChapter: ChapterRecord | null = null;
      const patchCh = (c: ChapterRecord): ChapterRecord => {
        if (c.id !== id) return c;
        const merged: ChapterRecord = {
          ...c,
          ...(body as Partial<ChapterRecord>),
          categoryCompletions:
            (body?.categoryCompletions as Record<string, boolean> | undefined) ??
            c.categoryCompletions,
          updatedAt: nowIso,
        };
        if (merged.learningStatus === "completed" && !merged.completedDate) {
          merged.completedDate = today;
        }
        updatedChapter = merged;
        return merged;
      };
      if (academics) {
        const nextChapters = academics.chapters.map(patchCh);
        let nextTasks = academics.tasks;
        if (body?.learningStatus === "completed") {
          nextTasks = nextTasks.map((t) =>
            t.chapterId === id &&
            !t.revisionChapterId &&
            t.status !== "completed"
              ? { ...t, status: "completed", completedAt: nowIso, updatedAt: nowIso }
              : t
          );
          if (
            updatedChapter &&
            !nextTasks.some(
              (t) => t.revisionChapterId === id && t.revisionStage === 1
            )
          ) {
            const chDone = updatedChapter as ChapterRecord;
            const ts = academics.termSubjects.find(
              (item) => item.id === chDone.termSubjectId
            );
            if (ts) {
              const compDate = chDone.completedDate || today;
              const { title, description, offsetDays } =
                getRevisionStageTitleAndDescription(1, chDone.name, compDate);
              nextTasks = [
                {
                  id: newClientUuid(),
                  termId: ts.termId,
                  subjectId: ts.subjectId,
                  chapterId: id,
                  practiceCategoryId: null,
                  revisionChapterId: id,
                  revisionStage: 1,
                  title,
                  description,
                  priority: "high",
                  startDate: null,
                  dueDate: addDaysToDateString(compDate, offsetDays),
                  status: "not_started",
                  completedAt: null,
                  createdAt: nowIso,
                  updatedAt: nowIso,
                },
                ...nextTasks,
              ];
            }
          }
        }
        writeCachedApiResponse(
          "/api/academics",
          { ...academics, chapters: nextChapters, tasks: nextTasks },
          profileId
        );
      }
      if (tasksCache) {
        writeCachedApiResponse(
          "/api/tasks",
          { ...tasksCache, chapters: tasksCache.chapters.map(patchCh) },
          profileId
        );
      }
      rebuildDashboardSnapshot(profileId);
      return { status: 200, data: updatedChapter ?? { id, ...body } };
    }
    if (method === "DELETE") {
      const filterCh = (list: ChapterRecord[]) =>
        list
          .filter((c) => c.id !== id)
          .map((c) =>
            c.parentChapterId === id ? { ...c, parentChapterId: null } : c
          );
      if (academics) {
        writeCachedApiResponse(
          "/api/academics",
          {
            ...academics,
            chapters: filterCh(academics.chapters),
            tasks: academics.tasks.map((t) =>
              t.chapterId === id ? { ...t, chapterId: null } : t
            ),
          },
          profileId
        );
      }
      if (tasksCache) {
        writeCachedApiResponse(
          "/api/tasks",
          { ...tasksCache, chapters: filterCh(tasksCache.chapters) },
          profileId
        );
      }
      rebuildDashboardSnapshot(profileId);
      return { status: 200, data: { deleted: true } };
    }
  }

  // 3. /api/chapter-units & /api/chapter-units/[id]
  if (pathname === "/api/chapter-units" && method === "POST") {
  const existingCount =
      (academics?.chapterUnits ?? []).filter(
        (u) => u.termSubjectId === String(body?.termSubjectId ?? "")
      ).length ?? 0;
    const created: ChapterUnitRecord = {
      id: tempId || newClientUuid(),
      termSubjectId: String(body?.termSubjectId ?? ""),
      sectionKey: ((body?.sectionKey as string) ||
        "main") as ChapterUnitRecord["sectionKey"],
      name: String(body?.name ?? "Unit").trim(),
      notes: String(body?.notes ?? ""),
      sortOrder: Number(body?.sortOrder ?? existingCount + 1),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    if (academics) {
      writeCachedApiResponse(
        "/api/academics",
        {
          ...academics,
          chapterUnits: [...(academics.chapterUnits ?? []), created],
        },
        profileId
      );
    }
    return { status: 201, data: created };
  }

  if (pathname === "/api/chapter-units" && method === "PUT") {
    const orderedIds = Array.isArray(body?.orderedIds)
      ? (body.orderedIds as string[])
      : [];
    const orderMap = new Map(orderedIds.map((uid, idx) => [uid, idx + 1]));
    if (academics) {
      writeCachedApiResponse(
        "/api/academics",
        {
          ...academics,
          chapterUnits: (academics.chapterUnits ?? []).map((u) =>
            orderMap.has(u.id) ? { ...u, sortOrder: orderMap.get(u.id)! } : u
          ),
        },
        profileId
      );
    }
    return { status: 200, data: { ok: true } };
  }

  if (pathname.startsWith("/api/chapter-units/")) {
    const id = pathname.slice("/api/chapter-units/".length);
    if (method === "PATCH") {
      let updatedUnit: ChapterUnitRecord | null = null;
      if (academics) {
        const nextUnits = (academics.chapterUnits ?? []).map((u) => {
          if (u.id !== id) return u;
          updatedUnit = { ...u, ...(body as Partial<ChapterUnitRecord>), updatedAt: nowIso };
          return updatedUnit;
        });
        writeCachedApiResponse(
          "/api/academics",
          { ...academics, chapterUnits: nextUnits },
          profileId
        );
      }
      return { status: 200, data: updatedUnit ?? { id, ...body } };
    }
    if (method === "DELETE") {
      if (academics) {
        writeCachedApiResponse(
          "/api/academics",
          {
            ...academics,
            chapterUnits: (academics.chapterUnits ?? []).filter(
              (u) => u.id !== id
            ),
            unitPaperEntries: (academics.unitPaperEntries ?? []).filter(
              (p) => p.unitId !== id
            ),
            chapters: academics.chapters.map((c) =>
              c.unitId === id ? { ...c, unitId: null } : c
            ),
          },
          profileId
        );
      }
      return { status: 200, data: { deleted: true } };
    }
  }

  // 3b. /api/unit-papers
  if (pathname === "/api/unit-papers" && (method === "PUT" || method === "PATCH")) {
    const incoming = Array.isArray(body?.entries)
      ? (body.entries as Array<Record<string, unknown>>)
      : body?.unitId
        ? [body as Record<string, unknown>]
        : [];
    const saved: UnitPaperEntryRecord[] = [];
    if (academics) {
      const nextEntries = [...(academics.unitPaperEntries ?? [])];
      for (const rawItem of incoming) {
        const unitId = String(rawItem.unitId ?? "");
        const paperType = rawItem.paperType as UnitPaperType;
        const rowIndex = Number(rawItem.rowIndex ?? 0);
        if (!unitId || !paperType || rowIndex < 1 || rowIndex > 20) continue;
        const idx = nextEntries.findIndex(
          (e) =>
            e.unitId === unitId &&
            e.paperType === paperType &&
            e.rowIndex === rowIndex
        );
        const prev = idx >= 0 ? nextEntries[idx] : null;
        const updated: UnitPaperEntryRecord = {
          id: prev?.id ?? newClientUuid(),
          unitId,
          paperType,
          rowIndex,
          paperYear:
            rawItem.paperYear !== undefined
              ? String(rawItem.paperYear)
              : (prev?.paperYear ?? ""),
          mcqDone:
            rawItem.mcqDone !== undefined
              ? Boolean(rawItem.mcqDone)
              : (prev?.mcqDone ?? false),
          mcqNumber:
            rawItem.mcqNumber !== undefined
              ? String(rawItem.mcqNumber)
              : (prev?.mcqNumber ?? ""),
          mcqNote:
            rawItem.mcqNote !== undefined
              ? String(rawItem.mcqNote)
              : (prev?.mcqNote ?? ""),
          structureDone:
            rawItem.structureDone !== undefined
              ? Boolean(rawItem.structureDone)
              : (prev?.structureDone ?? false),
          essayDone:
            rawItem.essayDone !== undefined
              ? Boolean(rawItem.essayDone)
              : (prev?.essayDone ?? false),
          notes:
            rawItem.notes !== undefined
              ? String(rawItem.notes)
              : (prev?.notes ?? ""),
          createdAt: prev?.createdAt ?? nowIso,
          updatedAt: nowIso,
        };
        if (idx >= 0) nextEntries[idx] = updated;
        else nextEntries.push(updated);
        saved.push(updated);
      }
      writeCachedApiResponse(
        "/api/academics",
        { ...academics, unitPaperEntries: nextEntries },
        profileId
      );
      rebuildDashboardSnapshot(profileId);
    }
    return { status: 200, data: { entries: saved } };
  }

  // 4. /api/practice-categories & /api/practice-categories/[id]
  if (pathname === "/api/practice-categories" && method === "POST") {
    const name = String(body?.name ?? "Category").trim();
    const created: PracticeCategoryRecord = {
      id: tempId || newClientUuid(),
      termSubjectId: String(body?.termSubjectId ?? ""),
      sectionKey: ((body?.sectionKey as string) ||
        "main") as PracticeCategoryRecord["sectionKey"],
      name,
      slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      sortOrder: (academics?.practiceCategories.length ?? 0) + 1,
    };
    if (academics) {
      writeCachedApiResponse(
        "/api/academics",
        {
          ...academics,
          practiceCategories: [...academics.practiceCategories, created],
        },
        profileId
      );
    }
    if (tasksCache) {
      writeCachedApiResponse(
        "/api/tasks",
        {
          ...tasksCache,
          practiceCategories: [...tasksCache.practiceCategories, created],
        },
        profileId
      );
    }
    return { status: 201, data: created };
  }

  if (pathname === "/api/practice-categories" && method === "PUT") {
    const orderedIds = Array.isArray(body?.orderedIds)
      ? (body.orderedIds as string[])
      : [];
    const orderMap = new Map(orderedIds.map((cid, idx) => [cid, idx + 1]));
    const reorderCats = (list: PracticeCategoryRecord[]) =>
      list.map((c) =>
        orderMap.has(c.id) ? { ...c, sortOrder: orderMap.get(c.id)! } : c
      );
    if (academics) {
      writeCachedApiResponse(
        "/api/academics",
        {
          ...academics,
          practiceCategories: reorderCats(academics.practiceCategories),
        },
        profileId
      );
    }
    if (tasksCache) {
      writeCachedApiResponse(
        "/api/tasks",
        {
          ...tasksCache,
          practiceCategories: reorderCats(tasksCache.practiceCategories),
        },
        profileId
      );
    }
    return { status: 200, data: { ok: true } };
  }

  if (pathname.startsWith("/api/practice-categories/")) {
    const id = pathname.slice("/api/practice-categories/".length);
    if (method === "PATCH") {
      let updatedCat: PracticeCategoryRecord | null = null;
      const patchCat = (c: PracticeCategoryRecord) => {
        if (c.id !== id) return c;
        updatedCat = { ...c, ...(body as Partial<PracticeCategoryRecord>) };
        return updatedCat;
      };
      if (academics) {
        writeCachedApiResponse(
          "/api/academics",
          {
            ...academics,
            practiceCategories: academics.practiceCategories.map(patchCat),
          },
          profileId
        );
      }
      if (tasksCache) {
        writeCachedApiResponse(
          "/api/tasks",
          {
            ...tasksCache,
            practiceCategories: tasksCache.practiceCategories.map(patchCat),
          },
          profileId
        );
      }
      return { status: 200, data: updatedCat ?? { id, ...body } };
    }
    if (method === "DELETE") {
      if (academics) {
        writeCachedApiResponse(
          "/api/academics",
          {
            ...academics,
            practiceCategories: academics.practiceCategories.filter(
              (c) => c.id !== id
            ),
          },
          profileId
        );
      }
      if (tasksCache) {
        writeCachedApiResponse(
          "/api/tasks",
          {
            ...tasksCache,
            practiceCategories: tasksCache.practiceCategories.filter(
              (c) => c.id !== id
            ),
          },
          profileId
        );
      }
      rebuildDashboardSnapshot(profileId);
      return { status: 200, data: { deleted: true } };
    }
  }

  // 5. /api/terms/[id]
  if (pathname.startsWith("/api/terms/") && method === "PATCH") {
    const id = pathname.slice("/api/terms/".length);
    let updatedTerm: TermRecord | null = null;
    const patchTerm = (t: TermRecord) => {
      if (t.id !== id) return t;
      updatedTerm = { ...t, ...(body as Partial<TermRecord>) };
      return updatedTerm;
    };
    if (academics) {
      writeCachedApiResponse(
        "/api/academics",
        { ...academics, terms: academics.terms.map(patchTerm) },
        profileId
      );
    }
    if (tasksCache) {
      writeCachedApiResponse(
        "/api/tasks",
        { ...tasksCache, terms: tasksCache.terms.map(patchTerm) },
        profileId
      );
    }
    rebuildDashboardSnapshot(profileId);
    return { status: 200, data: updatedTerm ?? { id, ...body } };
  }

  // 6. /api/daily-tracker
  if (pathname === "/api/daily-tracker" && method === "PATCH") {
    const date = String(body?.date || today);
    const sessions = academics?.studySessions ?? [];
    const fallbackPayload =
      readCachedApiResponse<DailyTrackerCachePayload>(
        `/api/daily-tracker?date=${date}&weekAnchor=${date}`,
        profileId
      ) ?? synthesizeDailyTrackerResponse(`/api/daily-tracker?date=${date}`, profileId);
    const subjects = academics?.subjects ?? fallbackPayload?.subjects ?? [];

    let resultingBundle: DailyRecordBundle | null = null;
    const keys = listCachedDailyTrackerKeys(profileId);
    const touchedUrls = new Set(keys);
    const primaryUrl = `/api/daily-tracker?date=${date}&weekAnchor=${date}`;
    if (!touchedUrls.has(primaryUrl) && fallbackPayload) {
      writeCachedApiResponse(primaryUrl, fallbackPayload, profileId);
      touchedUrls.add(primaryUrl);
    }

    const prevDate = addDaysToDateString(date, -1);
    const nextDate = addDaysToDateString(date, 1);
    const existingBundles = collectCachedDailyBundles(profileId);
    const prevSleepingTimeFromCache =
      existingBundles.get(prevDate)?.sleep?.sleepingTime ?? "";

    for (const urlPath of touchedUrls) {
      const payload = readCachedApiResponse<DailyTrackerCachePayload>(
        urlPath,
        profileId
      );
      if (!payload) continue;
      let changed = false;
      let nextDaily = payload.daily;
      if (payload.daily?.recordDate === date) {
        const seededDaily =
          prevSleepingTimeFromCache && !payload.daily.previousDaySleepingTime
            ? {
                ...payload.daily,
                previousDaySleepingTime: prevSleepingTimeFromCache,
              }
            : payload.daily;
        nextDaily = applyDailyTrackerUpdateToBundle(
          seededDaily,
          body ?? {},
          subjects
        );
        resultingBundle = nextDaily;
        changed = true;
      }
      const nextWeekly = payload.weekly.map((b) => {
        if (b.recordDate === date) {
          changed = true;
          const seededB =
            prevSleepingTimeFromCache && !b.previousDaySleepingTime
              ? { ...b, previousDaySleepingTime: prevSleepingTimeFromCache }
              : b;
          const updated = applyDailyTrackerUpdateToBundle(
            seededB,
            body ?? {},
            subjects
          );
          if (!resultingBundle) resultingBundle = updated;
          return updated;
        }
        return b;
      });

      // Propagate today's updated sleepingTime into tomorrow's cached nightSleepMinutes
      const updatedBedtimeToday = resultingBundle?.sleep?.sleepingTime;
      const syncTomorrow = (b: DailyRecordBundle): DailyRecordBundle => {
        if (b.recordDate !== nextDate || updatedBedtimeToday === undefined) {
          return b;
        }
        const wakeTime =
          b.activities.find((a) => a.activityKey === "wake_up_time")
            ?.actualTime ?? "";
        const autoNextNight = calculateNightSleepMinutes(
          updatedBedtimeToday,
          wakeTime
        );
        changed = true;
        return {
          ...b,
          previousDaySleepingTime: updatedBedtimeToday,
          sleep: {
            ...b.sleep,
            nightSleepMinutes:
              !b.sleep.nightSleepManualOverride && autoNextNight !== null
                ? autoNextNight
                : b.sleep.nightSleepMinutes,
          },
        };
      };

      const syncedDaily = syncTomorrow(nextDaily);
      const syncedWeekly = nextWeekly.map(syncTomorrow);

      if (changed) {
        writeCachedApiResponse(
          urlPath,
          recomputeDailyTrackerPayload(
            { ...payload, daily: syncedDaily, weekly: syncedWeekly },
            sessions,
            subjects
          ),
          profileId
        );
      }
    }

    if (!resultingBundle && fallbackPayload) {
      resultingBundle = applyDailyTrackerUpdateToBundle(
        fallbackPayload.daily,
        body ?? {},
        subjects
      );
    }
    rebuildDashboardSnapshot(profileId);
    return { status: 200, data: { daily: resultingBundle } };
  }

  // 7. /api/timetable & /api/timetable/[id]
  const timetableCache = readCachedApiResponse<TimetableCachePayload>(
    "/api/timetable",
    profileId
  );
  if (pathname === "/api/timetable" && method === "POST") {
    const created: TimetableSessionRecord = {
      id: tempId || newClientUuid(),
      dayOfWeek: Number(body?.dayOfWeek ?? 0),
      title: String(body?.title ?? "Study Slot"),
      activityType: ((body?.activityType as string) ||
        "study") as TimetableSessionRecord["activityType"],
      isStudySlot: Boolean(body?.isStudySlot ?? true),
      isRecurring: Boolean(body?.isRecurring ?? true),
      startTime: String(body?.startTime ?? "05:00"),
      endTime: String(body?.endTime ?? "06:30"),
      termId: (body?.termId as string | null | undefined) ?? null,
      subjectId: (body?.subjectId as string | null | undefined) ?? null,
      chapterId: (body?.chapterId as string | null | undefined) ?? null,
      notes: String(body?.notes ?? ""),
    };
    if (timetableCache) {
      writeCachedApiResponse(
        "/api/timetable",
        { ...timetableCache, slots: [...timetableCache.slots, created] },
        profileId
      );
    }
    rebuildDashboardSnapshot(profileId);
    return { status: 201, data: created };
  }

  if (pathname.startsWith("/api/timetable/")) {
    const id = pathname.slice("/api/timetable/".length);
    if (method === "PATCH") {
      let updated: TimetableSessionRecord | null = null;
      if (timetableCache) {
        const nextSlots = timetableCache.slots.map((s) => {
          if (s.id !== id) return s;
          updated = { ...s, ...(body as Partial<TimetableSessionRecord>) };
          return updated;
        });
        writeCachedApiResponse(
          "/api/timetable",
          { ...timetableCache, slots: nextSlots },
          profileId
        );
      }
      rebuildDashboardSnapshot(profileId);
      return { status: 200, data: updated ?? { id, ...body } };
    }
    if (method === "DELETE") {
      if (timetableCache) {
        writeCachedApiResponse(
          "/api/timetable",
          {
            ...timetableCache,
            slots: timetableCache.slots.filter((s) => s.id !== id),
          },
          profileId
        );
      }
      rebuildDashboardSnapshot(profileId);
      return { status: 200, data: { deleted: true } };
    }
  }

  // 8. /api/study-sessions & /api/study-sessions/[id]
  if (pathname === "/api/study-sessions" && method === "POST") {
    const created = applyOptimisticStudySessionToCaches(
      {
        clientSessionId: (body?.clientSessionId as string | null) ?? null,
        termId: String(body?.termId ?? ""),
        subjectId: String(body?.subjectId ?? ""),
        chapterId: (body?.chapterId as string | null | undefined) ?? null,
        taskId: (body?.taskId as string | null | undefined) ?? null,
        category: ((body?.category as string) || "theory") as StudyCategory,
        source: ((body?.source as string) || "manual") as "timer" | "manual",
        startedAt: String(body?.startedAt ?? nowIso),
        endedAt: String(body?.endedAt ?? nowIso),
        activeDurationSeconds: Number(body?.activeDurationSeconds ?? 0),
        pausedDurationSeconds: Number(body?.pausedDurationSeconds ?? 0),
        notes: String(body?.notes ?? ""),
      },
      tempId,
      profileId
    );
    return { status: 201, data: created };
  }

  if (pathname.startsWith("/api/study-sessions/")) {
    const id = pathname.slice("/api/study-sessions/".length);
    const sessionsCache = readCachedApiResponse<StudySessionsCachePayload>(
      "/api/study-sessions",
      profileId
    );
    if (method === "PATCH") {
      let updated: StudySessionRecord | null = null;
      const patchFn = (s: StudySessionRecord) => {
        if (s.id !== id) return s;
        updated = { ...s, ...(body as Partial<StudySessionRecord>) };
        return updated;
      };
      if (academics) {
        writeCachedApiResponse(
          "/api/academics",
          { ...academics, studySessions: academics.studySessions.map(patchFn) },
          profileId
        );
      }
      if (sessionsCache) {
        writeCachedApiResponse(
          "/api/study-sessions",
          { ...sessionsCache, sessions: sessionsCache.sessions.map(patchFn) },
          profileId
        );
      }
      rebuildDashboardSnapshot(profileId);
      return { status: 200, data: updated ?? { id, ...body } };
    }
    if (method === "DELETE") {
      if (academics) {
        writeCachedApiResponse(
          "/api/academics",
          {
            ...academics,
            studySessions: academics.studySessions.filter((s) => s.id !== id),
          },
          profileId
        );
      }
      if (sessionsCache) {
        writeCachedApiResponse(
          "/api/study-sessions",
          {
            ...sessionsCache,
            sessions: sessionsCache.sessions.filter((s) => s.id !== id),
          },
          profileId
        );
      }
      rebuildDashboardSnapshot(profileId);
      return { status: 200, data: { deleted: true } };
    }
  }

  // 9. /api/exams & /api/exams/[id]
  const examsCache = readCachedApiResponse<ExamsCachePayload>(
    "/api/exams",
    profileId
  );
  if (pathname === "/api/exams" && method === "POST") {
    const marksObtained = Number(body?.marksObtained ?? 0);
    const totalMarks = Number(body?.totalMarks ?? 100);
    const created: ExamRecord = {
      id: tempId || newClientUuid(),
      name: String(body?.name ?? "Examination"),
      examDate: String(body?.examDate ?? today),
      termId: String(body?.termId ?? ""),
      subjectId: String(body?.subjectId ?? ""),
      notes: String(body?.notes ?? ""),
      marksObtained,
      totalMarks,
      percentage:
        totalMarks > 0
          ? calculateExamPercentage(marksObtained, totalMarks)
          : 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    if (examsCache) {
      const nextExams = [created, ...examsCache.exams];
      writeCachedApiResponse(
        "/api/exams",
        {
          ...examsCache,
          exams: nextExams,
          subjectStats: computeExamAnalytics(nextExams, examsCache.subjects),
        },
        profileId
      );
    }
    rebuildDashboardSnapshot(profileId);
    return { status: 201, data: created };
  }

  if (pathname.startsWith("/api/exams/")) {
    const id = pathname.slice("/api/exams/".length);
    if (method === "PATCH") {
      let updated: ExamRecord | null = null;
      if (examsCache) {
        const nextExams = examsCache.exams.map((e) => {
          if (e.id !== id) return e;
          const marksObtained = Number(body?.marksObtained ?? e.marksObtained);
          const totalMarks = Number(body?.totalMarks ?? e.totalMarks);
          updated = {
            ...e,
            ...(body as Partial<ExamRecord>),
            marksObtained,
            totalMarks,
            percentage:
              totalMarks > 0
                ? calculateExamPercentage(marksObtained, totalMarks)
                : e.percentage,
            updatedAt: nowIso,
          };
          return updated;
        });
        writeCachedApiResponse(
          "/api/exams",
          {
            ...examsCache,
            exams: nextExams,
            subjectStats: computeExamAnalytics(nextExams, examsCache.subjects),
          },
          profileId
        );
      }
      rebuildDashboardSnapshot(profileId);
      return { status: 200, data: updated ?? { id, ...body } };
    }
    if (method === "DELETE") {
      if (examsCache) {
        const nextExams = examsCache.exams.filter((e) => e.id !== id);
        writeCachedApiResponse(
          "/api/exams",
          {
            ...examsCache,
            exams: nextExams,
            subjectStats: computeExamAnalytics(nextExams, examsCache.subjects),
          },
          profileId
        );
      }
      rebuildDashboardSnapshot(profileId);
      return { status: 200, data: { deleted: true } };
    }
  }

  // 10. /api/settings
  if (pathname === "/api/settings" && method === "PATCH") {
    const settingsCache = readCachedApiResponse<SettingsCachePayload>(
      "/api/settings",
      profileId
    );
    const updatedSettings: UserSettingsRecord = {
      ...(settingsCache?.settings ?? {
        id: profileId,
        theme: "dark",
        timezone: "Asia/Colombo",
        dailyStudyTargetMinutes: DEFAULT_DAILY_STUDY_TARGET_MINUTES,
        routineActivities: DEFAULT_ROUTINE_ACTIVITIES,
      }),
      ...(body as Partial<UserSettingsRecord>),
    };
    if (settingsCache) {
      writeCachedApiResponse(
        "/api/settings",
        { ...settingsCache, settings: updatedSettings },
        profileId
      );
    }
    rebuildDashboardSnapshot(profileId);
    return { status: 200, data: { settings: updatedSettings } };
  }

  // 11. /api/profile
  if (pathname === "/api/profile" && method === "PATCH") {
    const profileCache = readCachedApiResponse<ProfileCachePayload>(
      "/api/profile",
      profileId
    );
    const authCache = readCachedAuthState();
    const baseProfile = profileCache?.profile ?? authCache?.profile;
    const updatedProfile = baseProfile
      ? {
          ...baseProfile,
          ...(body as Partial<UserProfile>),
          updatedAt: nowIso,
        }
      : ({ id: profileId, ...body } as UserProfile);

    writeCachedApiResponse(
      "/api/profile",
      { profile: updatedProfile },
      profileId
    );
    if (authCache?.profile) {
      cacheAuthState({ ...authCache, profile: updatedProfile });
    }
    return { status: 200, data: { profile: updatedProfile } };
  }

  // 12. /api/notifications
  if (pathname === "/api/notifications" && method === "PATCH") {
    const notifCache = readCachedApiResponse<NotificationsCachePayload>(
      "/api/notifications",
      profileId
    );
    const updatedPrefs: NotificationPreferencesRecord = {
      ...(notifCache?.preferences ?? {
        id: profileId,
        timetableReminders: true,
        studySessionReminders: true,
        pendingTaskReminders: true,
        overdueTaskNotifications: true,
        examReminders: true,
        reminderLeadMinutes: 15,
      }),
      ...(body as Partial<NotificationPreferencesRecord>),
    };
    if (notifCache) {
      writeCachedApiResponse(
        "/api/notifications",
        { ...notifCache, preferences: updatedPrefs },
        profileId
      );
    }
    return { status: 200, data: { preferences: updatedPrefs } };
  }

  return { status: 200, data: { ok: true, offlineQueued: true } };
}

function replaceIdsInUrl(
  urlPath: string,
  idMap: Record<string, string>
): string {
  const [pathname, search] = urlPath.split("?");
  const replaced = pathname
    .split("/")
    .map((segment) => idMap[segment] ?? segment)
    .join("/");
  return search ? `${replaced}?${search}` : replaced;
}

function replaceIdsInValue(
  value: unknown,
  idMap: Record<string, string>
): unknown {
  if (typeof value === "string") {
    return idMap[value] ?? value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => replaceIdsInValue(item, idMap));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = replaceIdsInValue(v, idMap);
    }
    return out;
  }
  return value;
}

function isOfflineJsonMutationCandidate(
  method: string,
  urlPath: string
): boolean {
  const pathname = urlPath.split("?")[0];
  if (!pathname.startsWith("/api/")) return false;
  if (pathname.startsWith("/api/auth/") || pathname.startsWith("/api/push/")) {
    return false;
  }
  // POST /api/settings exports JSON, not a persisted mutation
  if (pathname === "/api/settings" && method === "POST") return false;
  return (
    method === "POST" ||
    method === "PATCH" ||
    method === "PUT" ||
    method === "DELETE"
  );
}

function isOfflineGetCacheCandidate(method: string, urlPath: string): boolean {
  const pathname = urlPath.split("?")[0];
  if (method !== "GET" || !pathname.startsWith("/api/")) return false;
  if (pathname.startsWith("/api/auth/")) return false;
  return true;
}

function synthesizeSettingsExport(profileId: string): Record<string, unknown> {
  const academics = readCachedApiResponse<AcademicWorkspaceData>(
    "/api/academics",
    profileId
  );
  const examsCache = readCachedApiResponse<ExamsCachePayload>(
    "/api/exams",
    profileId
  );
  const timetableCache = readCachedApiResponse<TimetableCachePayload>(
    "/api/timetable",
    profileId
  );
  const settingsCache = readCachedApiResponse<SettingsCachePayload>(
    "/api/settings",
    profileId
  );
  const profileCache = readCachedApiResponse<ProfileCachePayload>(
    "/api/profile",
    profileId
  );
  return {
    exportedOffline: true,
    exportedAt: new Date().toISOString(),
    profile: profileCache?.profile ?? readCachedAuthState()?.profile ?? null,
    settings: settingsCache?.settings ?? null,
    academics,
    exams: examsCache?.exams ?? [],
    timetable: timetableCache?.slots ?? [],
  };
}

export async function flushOfflineMutationQueue(
  profileId = getOfflineProfileScopeId()
): Promise<{ flushed: number; remaining: number; authRequired?: boolean }> {
  if (!hasWindow()) return { flushed: 0, remaining: 0 };
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return {
      flushed: 0,
      remaining: readOfflineMutationQueue(profileId).length,
    };
  }
  if (activeMutationFlush) return activeMutationFlush;

  activeMutationFlush = (async () => {
    const queue = readOfflineMutationQueue(profileId);
    if (queue.length === 0) return { flushed: 0, remaining: 0 };

    const idMap = readIdMap(profileId);
    const remaining: OfflineMutationItem[] = [];
    let flushed = 0;
    let authRequired = false;
    let stopped = false;

    for (let i = 0; i < queue.length; i += 1) {
      const item = queue[i];
      if (stopped) {
        remaining.push(item);
        continue;
      }

      const resolvedUrl = replaceIdsInUrl(item.url, idMap);
      const resolvedBody = item.body
        ? (replaceIdsInValue(item.body, idMap) as Record<string, unknown>)
        : null;

      try {
        const fetchFn = getNativeFetch();
        const res = await fetchFn(resolvedUrl, {
          method: item.method,
          headers: {
            "Content-Type": "application/json",
            [OFFLINE_DIRECT_HEADER]: "1",
          },
          body: resolvedBody !== null ? JSON.stringify(resolvedBody) : undefined,
        });

        if (res.status === 401 || res.status === 403) {
          authRequired = true;
          stopped = true;
          remaining.push(item);
          continue;
        }

        if (res.status >= 500) {
          stopped = true;
          remaining.push(item);
          continue;
        }

        if (res.status === 404 && item.method === "DELETE") {
          // Record already absent on server; treat DELETE as synced cleanly
          flushed += 1;
          continue;
        }

        if (res.ok) {
          try {
            const resJson = (await res.json()) as Record<string, unknown>;
            if (
              item.tempId &&
              resJson &&
              typeof resJson.id === "string" &&
              resJson.id.length > 0
            ) {
              idMap[item.tempId] = resJson.id;
              writeIdMap(profileId, idMap);
            }
          } catch {
            // Non-JSON or empty response is fine
          }
          flushed += 1;
          continue;
        }

        // Other 4xx validation errors shouldn't block later valid edits forever
        flushed += 1;
      } catch {
        stopped = true;
        remaining.push(item);
      }
    }

    writeOfflineMutationQueue(remaining, profileId);
    if (remaining.length === 0 && Object.keys(idMap).length > 0) {
      // Keep idMap minimal once queue drains, or prune if needed; keeping empty keeps storage tidy
      try {
        window.localStorage.removeItem(idMapKey(profileId));
      } catch {
        // Ignore
      }
    }
    if (flushed > 0) {
      dispatchOfflineEvent(OFFLINE_SYNCED_EVENT, { flushed, remaining: remaining.length });
    }
    return { flushed, remaining: remaining.length, authRequired };
  })().finally(() => {
    activeMutationFlush = null;
  });

  return activeMutationFlush;
}

export function installOfflineFetchInterceptor(options?: {
  forceReset?: boolean;
}): void {
  if (!hasWindow()) return;
  if (interceptorInstalled && !options?.forceReset) return;
  interceptorInstalled = true;
  nativeFetchRef = window.fetch.bind(window);
  const baseFetch = nativeFetchRef;

  window.fetch = async (
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> => {
    const rawUrl =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl, window.location.origin);
    } catch {
      return baseFetch(input, init);
    }

    if (parsedUrl.origin !== window.location.origin) {
      return baseFetch(input, init);
    }

    const urlPath = normalizeUrlPath(`${parsedUrl.pathname}${parsedUrl.search}`);
    const method = (
      init?.method ??
      (input instanceof Request ? input.method : "GET")
    ).toUpperCase();

    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined)
    );

    if (headers.get(OFFLINE_DIRECT_HEADER) === "1") {
      return baseFetch(input, init);
    }

    const profileId = getOfflineProfileScopeId();

    // Handle GET /api/* with transparent read-through cache + offline fallback
    if (isOfflineGetCacheCandidate(method, urlPath)) {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        const fallback = getOfflineGetFallback(urlPath, profileId);
        if (fallback !== null) {
          return new Response(JSON.stringify(fallback), {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "X-Study-Hub-Offline-Cache": "1",
            },
          });
        }
      }

      try {
        const res = await baseFetch(input, init);
        if (res.ok) {
          const text = await res.text();
          try {
            const parsed = JSON.parse(text);
            writeCachedApiResponse(urlPath, parsed, profileId);
          } catch {
            // Non-JSON response
          }
          return new Response(text, {
            status: res.status,
            statusText: res.statusText,
            headers: res.headers,
          });
        }
        return res;
      } catch (err) {
        if (isNetworkFailureError(err)) {
          const fallback = getOfflineGetFallback(urlPath, profileId);
          if (fallback !== null) {
            return new Response(JSON.stringify(fallback), {
              status: 200,
              headers: {
                "Content-Type": "application/json",
                "X-Study-Hub-Offline-Cache": "1",
              },
            });
          }
        }
        throw err;
      }
    }

    // Special read-export POST /api/settings when offline
    if (urlPath.split("?")[0] === "/api/settings" && method === "POST") {
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        return new Response(
          JSON.stringify(synthesizeSettingsExport(profileId)),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }
        );
      }
      try {
        return await baseFetch(input, init);
      } catch (err) {
        if (isNetworkFailureError(err)) {
          return new Response(
            JSON.stringify(synthesizeSettingsExport(profileId)),
            {
              status: 200,
              headers: { "Content-Type": "application/json" },
            }
          );
        }
        throw err;
      }
    }

    // Handle offline-queueable mutations
    if (isOfflineJsonMutationCandidate(method, urlPath)) {
      let parsedBody: Record<string, unknown> | null = null;
      if (typeof init?.body === "string" && init.body.trim().length > 0) {
        try {
          parsedBody = JSON.parse(init.body) as Record<string, unknown>;
        } catch {
          parsedBody = null;
        }
      }

      const enqueueAndRespond = (): Response => {
        const tempId = method === "POST" ? newClientUuid() : undefined;
        const queue = readOfflineMutationQueue(profileId);
        queue.push({
          id: newClientUuid(),
          profileId,
          method: method as OfflineMutationItem["method"],
          url: urlPath,
          body: parsedBody,
          tempId,
          createdAt: new Date().toISOString(),
        });
        writeOfflineMutationQueue(queue, profileId);

        const optimistic = applyOptimisticMutation(profileId, {
          method: method as OfflineMutationItem["method"],
          url: urlPath,
          body: parsedBody,
          tempId,
        });

        return new Response(JSON.stringify(optimistic.data), {
          status: optimistic.status,
          headers: {
            "Content-Type": "application/json",
            "X-Study-Hub-Offline-Queued": "1",
          },
        });
      };

      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        return enqueueAndRespond();
      }

      try {
        const res = await baseFetch(input, init);
        return res;
      } catch (err) {
        if (isNetworkFailureError(err)) {
          return enqueueAndRespond();
        }
        throw err;
      }
    }

    return baseFetch(input, init);
  };
}

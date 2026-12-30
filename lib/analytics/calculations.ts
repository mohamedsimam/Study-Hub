import {
  addDaysToDateString,
  COLOMBO_UTC_OFFSET_MS,
  colomboMidnightToUtcMs,
  getColomboWeekdayMondayFirst,
  getWeekDatesMondayFirst,
  splitSessionByColomboDate,
  toColomboDateString,
} from "@/lib/date/colombo";
import { ACTIVE_SUBJECT_SLUGS, type SubjectSlug } from "@/lib/constants/subjects";
import type {
  ChapterRecord,
  ChapterUnitRecord,
  DailyRecordBundle,
  ExamRecord,
  PracticeCategoryRecord,
  StudyCategory,
  StudySessionRecord,
  SubjectRecord,
  TaskRecord,
  TermRecord,
  TermSubjectRecord,
  TermSummary,
  TimetableSessionRecord,
  TimetableSlotSummary,
  UnitPaperEntryRecord,
  UnitPaperType,
} from "@/types";

export const PAST_PAPER_ROW_COUNT = 20;
export const TERM_PAPER_ROW_COUNT = 3;

export function getPaperTargetRowCount(paperType: UnitPaperType): number {
  return paperType === "past_paper"
    ? PAST_PAPER_ROW_COUNT
    : TERM_PAPER_ROW_COUNT;
}

function countCompletedPaperPartsForRow(entry: UnitPaperEntryRecord): number {
  const mcqPart =
    entry.mcqDone || entry.mcqNumber.trim().length > 0 ? 1 : 0;
  const structPart = entry.structureDone ? 1 : 0;
  const essayPart = entry.essayDone ? 1 : 0;
  return mcqPart + structPart + essayPart;
}

/**
 * Calculates Past Paper (20 years) or Term Paper (3 years) progress % across a set of units.
 * Each row tracks 3 milestones (MCQ, Structure, Essay). Returns 0 when there are no units.
 */
export function calculateUnitsPaperProgress(
  unitIds: string[],
  entries: UnitPaperEntryRecord[],
  paperType: UnitPaperType
): number {
  if (unitIds.length === 0) return 0;
  const unitSet = new Set(unitIds);
  const rowsPerUnit = getPaperTargetRowCount(paperType);
  const totalParts = unitIds.length * rowsPerUnit * 3;
  if (totalParts <= 0) return 0;

  let doneParts = 0;
  for (const entry of entries) {
    if (
      unitSet.has(entry.unitId) &&
      entry.paperType === paperType &&
      entry.rowIndex >= 1 &&
      entry.rowIndex <= rowsPerUnit
    ) {
      doneParts += countCompletedPaperPartsForRow(entry);
    }
  }
  return Math.min(100, Math.round((doneParts / totalParts) * 100));
}

export function emptySubjectNumbers(): Record<SubjectSlug, number> {
  return {
    physics: 0,
    chemistry: 0,
    "pure-mathematics": 0,
    "applied-mathematics": 0,
    "combined-mathematics": 0,
  };
}

export function getRevisionStageTitleAndDescription(
  stage: 1 | 2 | 3,
  chapterName: string,
  baseDate: string
): { title: string; description: string; offsetDays: number } {
  if (stage === 1) {
    return {
      title: `3-4-7 Revision #1 (Day +3): ${chapterName}`,
      description: `1st revision of "${chapterName}" — 3 days after finishing on ${baseDate}. Revise this chapter completely.`,
      offsetDays: 3,
    };
  }
  if (stage === 2) {
    return {
      title: `3-4-7 Revision #2 (Day +4): ${chapterName}`,
      description: `2nd revision of "${chapterName}" — 4 days after completing Revision #1 on ${baseDate}.`,
      offsetDays: 4,
    };
  }
  return {
    title: `3-4-7 Revision #3 (Day +7): ${chapterName}`,
    description: `3rd revision of "${chapterName}" — 7 days after completing Revision #2 on ${baseDate}.`,
    offsetDays: 7,
  };
}

export function isTaskOverdue(task: TaskRecord, todayDate: string): boolean {
  if (task.status === "completed") return false;
  if (!task.dueDate) return false;
  return task.dueDate < todayDate;
}

/**
 * Calculates chapter progress strictly from actual completed practice categories and chapter tasks.
 * Empty chapters (0 categories checked & 0 tasks) always return 0 — never fake completion.
 */
export function calculateChapterProgress(
  chapter: ChapterRecord,
  categories: PracticeCategoryRecord[],
  chapterTasks: TaskRecord[]
): number {
  const catTotal = categories.length;
  const catDone = categories.filter(
    (cat) => chapter.categoryCompletions?.[cat.id] === true
  ).length;

  const taskTotal = chapterTasks.length;
  const taskDone = chapterTasks.filter((t) => t.status === "completed").length;

  const totalUnits = catTotal + taskTotal;
  if (totalUnits === 0) return 0;

  const doneUnits = catDone + taskDone;
  return Math.round((doneUnits / totalUnits) * 100);
}

/**
 * Calculates effective chapter progress:
 * - If a parent chapter has subchapters, its progress is averaged from its subchapters
 *   (because practice checkboxes are tracked on the subchapters).
 * - Otherwise, progress comes from its checked practice categories and linked tasks.
 */
export function calculateChapterOrParentProgress(
  chapter: ChapterRecord,
  allChaptersInScope: ChapterRecord[],
  categories: PracticeCategoryRecord[],
  allTasks: TaskRecord[]
): number {
  const subchapters = allChaptersInScope.filter(
    (c) => c.parentChapterId === chapter.id
  );
  if (subchapters.length > 0) {
    const subSum = subchapters.reduce((acc, sub) => {
      const subCats = categories.filter((c) => c.sectionKey === sub.sectionKey);
      const subTasks = allTasks.filter((t) => t.chapterId === sub.id);
      return acc + calculateChapterProgress(sub, subCats, subTasks);
    }, 0);
    return Math.round(subSum / subchapters.length);
  }
  const chCats = categories.filter((c) => c.sectionKey === chapter.sectionKey);
  const chTasks = allTasks.filter((t) => t.chapterId === chapter.id);
  return calculateChapterProgress(chapter, chCats, chTasks);
}

/**
 * Calculates progress for a single TermSubject (or section) from its chapters.
 * When a parent chapter has subchapters, scores only leaf chapters (subchapters and
 * childless chapters) so parent rows without practice checkboxes do not pull progress down.
 * Returns 0 when there are no chapters.
 */
export function calculateChaptersGroupProgress(
  chapters: ChapterRecord[],
  categories: PracticeCategoryRecord[],
  tasks: TaskRecord[]
): number {
  if (chapters.length === 0) return 0;
  const parentsWithSubs = new Set(
    chapters
      .map((c) => c.parentChapterId)
      .filter((id): id is string => Boolean(id))
  );
  const scoredChapters = chapters.filter((c) => !parentsWithSubs.has(c.id));
  if (scoredChapters.length === 0) return 0;
  const sum = scoredChapters.reduce((acc, ch) => {
    const chCats = categories.filter((c) => c.sectionKey === ch.sectionKey);
    const chTasks = tasks.filter((t) => t.chapterId === ch.id);
    return acc + calculateChapterProgress(ch, chCats, chTasks);
  }, 0);
  return Math.round(sum / scoredChapters.length);
}

/**
 * Builds accurate TermSummary cards for all 6 terms from real chapters, tasks, and study sessions.
 */
export function buildTermSummaries(params: {
  terms: TermRecord[];
  subjects: SubjectRecord[];
  termSubjects: TermSubjectRecord[];
  chapterUnits?: ChapterUnitRecord[];
  unitPaperEntries?: UnitPaperEntryRecord[];
  chapters: ChapterRecord[];
  categories: PracticeCategoryRecord[];
  tasks: TaskRecord[];
  sessions: StudySessionRecord[];
  todayDate: string;
}): TermSummary[] {
  const {
    terms,
    subjects,
    termSubjects,
    chapterUnits = [],
    unitPaperEntries = [],
    chapters,
    categories,
    tasks,
    sessions,
    todayDate,
  } = params;

  const activeSubjects = subjects.filter((s) =>
    ACTIVE_SUBJECT_SLUGS.includes(s.slug as (typeof ACTIVE_SUBJECT_SLUGS)[number])
  );
  const scoredSubjects = activeSubjects.length > 0 ? activeSubjects : subjects;

  return [...terms]
    .sort((a, b) => a.termNumber - b.termNumber)
    .map((term) => {
      const tSubjects = termSubjects.filter((ts) => ts.termId === term.id);
      const tSubjectIds = new Set(tSubjects.map((ts) => ts.id));
      const termChapters = chapters.filter((c) =>
        tSubjectIds.has(c.termSubjectId)
      );
      const termTasks = tasks.filter((t) => t.termId === term.id);
      const completedTasks = termTasks.filter(
        (t) => t.status === "completed"
      ).length;
      const pendingTasks = termTasks.length - completedTasks;
      const overdueTasks = termTasks.filter((t) =>
        isTaskOverdue(t, todayDate)
      ).length;

      const subjectProgresses = scoredSubjects.map((subj) => {
        const ts = tSubjects.find((item) => item.subjectId === subj.id);
        if (!ts) return 0;
        const tsChapters = termChapters.filter(
          (c) => c.termSubjectId === ts.id
        );
        const tsCats = categories.filter((c) => c.termSubjectId === ts.id);
        return calculateChaptersGroupProgress(tsChapters, tsCats, termTasks);
      });

      const hasAnyWork = termChapters.length > 0 || termTasks.length > 0;
      let progressPercent = 0;
      if (hasAnyWork) {
        if (termChapters.length > 0 && scoredSubjects.length > 0) {
          progressPercent = Math.round(
            subjectProgresses.reduce((a, b) => a + b, 0) / scoredSubjects.length
          );
        } else if (termTasks.length > 0) {
          progressPercent = Math.round(
            (completedTasks / termTasks.length) * 100
          );
        }
      }

      const totalSeconds = sessions
        .filter((s) => s.termId === term.id)
        .reduce((acc, s) => acc + s.activeDurationSeconds, 0);

      const termUnitIds = chapterUnits
        .filter((u) => tSubjectIds.has(u.termSubjectId))
        .map((u) => u.id);
      const pastPaperProgressPercent = calculateUnitsPaperProgress(
        termUnitIds,
        unitPaperEntries,
        "past_paper"
      );
      const termPaperProgressPercent = calculateUnitsPaperProgress(
        termUnitIds,
        unitPaperEntries,
        "term_paper"
      );

      return {
        id: term.id,
        termNumber: term.termNumber,
        name: term.name,
        status: term.status,
        startDate: term.startDate,
        completionDate: term.completionDate,
        targetStartDate: term.targetStartDate,
        targetEndDate: term.targetEndDate,
        activatedAt: term.activatedAt,
        progressPercent,
        pastPaperProgressPercent,
        termPaperProgressPercent,
        chapterCount: termChapters.length,
        totalTasks: termTasks.length,
        completedTasks,
        pendingTasks,
        overdueTasks,
        studyHours: Number((totalSeconds / 3600).toFixed(2)),
      };
    });
}

function parseHhMmToMinutes(timeStr: string): number {
  const [h, m] = timeStr.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Finds the current active timetable slot and next upcoming slot in Asia/Colombo.
 * Handles overnight slots (e.g. 22:00 -> 00:30) accurately.
 */
export function getCurrentAndNextTimetableSlots(params: {
  sessions: TimetableSessionRecord[];
  subjects: SubjectRecord[];
  chapters: ChapterRecord[];
  nowMs?: number;
}): {
  currentSlot: TimetableSlotSummary | null;
  nextSlot: TimetableSlotSummary | null;
} {
  const { sessions, subjects, chapters, nowMs = Date.now() } = params;
  const colomboNow = new Date(nowMs + COLOMBO_UTC_OFFSET_MS);
  const todayStr = toColomboDateString(nowMs);
  const todayDow = getColomboWeekdayMondayFirst(todayStr);
  const prevDow = (todayDow + 6) % 7;
  const nowMinutes =
    colomboNow.getUTCHours() * 60 + colomboNow.getUTCMinutes();

  const subjectMap = new Map(subjects.map((s) => [s.id, s.name]));
  const chapterMap = new Map(chapters.map((c) => [c.id, c.name]));

  const toSummary = (slot: TimetableSessionRecord): TimetableSlotSummary => ({
    id: slot.id,
    title: slot.title,
    startTime: slot.startTime.slice(0, 5),
    endTime: slot.endTime.slice(0, 5),
    activityType: slot.activityType,
    isStudySlot: slot.isStudySlot,
    subjectName: slot.subjectId ? (subjectMap.get(slot.subjectId) ?? null) : null,
    chapterName: slot.chapterId ? (chapterMap.get(slot.chapterId) ?? null) : null,
  });

  const yesterdayOvernight = sessions.find((s) => {
    if (s.dayOfWeek !== prevDow) return false;
    const start = parseHhMmToMinutes(s.startTime);
    const end = parseHhMmToMinutes(s.endTime);
    return end <= start && nowMinutes < end;
  });

  const todaySlots = sessions
    .filter((s) => s.dayOfWeek === todayDow)
    .sort(
      (a, b) =>
        parseHhMmToMinutes(a.startTime) - parseHhMmToMinutes(b.startTime)
    );

  let currentRaw: TimetableSessionRecord | null = yesterdayOvernight ?? null;

  if (!currentRaw) {
    currentRaw =
      todaySlots.find((s) => {
        const start = parseHhMmToMinutes(s.startTime);
        const end = parseHhMmToMinutes(s.endTime);
        if (end > start) {
          return nowMinutes >= start && nowMinutes < end;
        }
        return nowMinutes >= start;
      }) ?? null;
  }

  let nextRaw: TimetableSessionRecord | null =
    todaySlots.find((s) => {
      const start = parseHhMmToMinutes(s.startTime);
      return start > nowMinutes && s.id !== currentRaw?.id;
    }) ?? null;

  if (!nextRaw) {
    const tomorrowDow = (todayDow + 1) % 7;
    const tomorrowSlots = sessions
      .filter((s) => s.dayOfWeek === tomorrowDow)
      .sort(
        (a, b) =>
          parseHhMmToMinutes(a.startTime) - parseHhMmToMinutes(b.startTime)
      );
    nextRaw = tomorrowSlots[0] ?? null;
  }

  return {
    currentSlot: currentRaw ? toSummary(currentRaw) : null,
    nextSlot: nextRaw ? toSummary(nextRaw) : null,
  };
}

export interface DailyStudyBreakdown {
  date: string;
  totalSeconds: number;
  timerSeconds: number;
  manualSeconds: number;
  bySubject: Record<SubjectSlug, number>;
  byCategory: Record<StudyCategory, number>;
  sessionCount: number;
}

/**
 * Aggregates study seconds per calendar date (Asia/Colombo) combining:
 * 1) `study_sessions` (split accurately across midnight boundaries)
 * 2) `daily_study_entries` (manual entries, never double-counted with timer sessions)
 */
export function aggregateStudyByDate(params: {
  sessions: StudySessionRecord[];
  manualDailyEntries: Array<{
    date: string;
    subjectId: string;
    category: StudyCategory;
    durationMinutes: number;
  }>;
  subjects: SubjectRecord[];
}): Map<string, DailyStudyBreakdown> {
  const { sessions, manualDailyEntries, subjects } = params;
  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const map = new Map<string, DailyStudyBreakdown>();

  const ensureDay = (date: string): DailyStudyBreakdown => {
    let entry = map.get(date);
    if (!entry) {
      entry = {
        date,
        totalSeconds: 0,
        timerSeconds: 0,
        manualSeconds: 0,
        bySubject: emptySubjectNumbers(),
        byCategory: {
          mcq: 0,
          structure: 0,
          essay: 0,
          theory: 0,
        },
        sessionCount: 0,
      };
      map.set(date, entry);
    }
    return entry;
  };

  const addSubjectSeconds = (day: DailyStudyBreakdown, slug: SubjectSlug, sec: number) => {
    day.bySubject[slug] = (day.bySubject[slug] ?? 0) + sec;
    if (slug === "pure-mathematics" || slug === "applied-mathematics") {
      day.bySubject["combined-mathematics"] += sec;
    }
  };

  for (const session of sessions) {
    const startMs = new Date(session.startedAt).getTime();
    const endMs = new Date(session.endedAt).getTime();
    const subj = subjectById.get(session.subjectId);
    const segments = splitSessionByColomboDate(
      startMs,
      endMs,
      session.activeDurationSeconds
    );

    const countedDatesForSession = new Set<string>();
    for (const seg of segments) {
      const day = ensureDay(seg.date);
      day.totalSeconds += seg.seconds;
      if (session.source === "timer") {
        day.timerSeconds += seg.seconds;
      } else {
        day.manualSeconds += seg.seconds;
      }
      if (subj) {
        addSubjectSeconds(day, subj.slug, seg.seconds);
      }
      day.byCategory[session.category] += seg.seconds;
      if (!countedDatesForSession.has(seg.date)) {
        day.sessionCount += 1;
        countedDatesForSession.add(seg.date);
      }
    }
  }

  for (const manual of manualDailyEntries) {
    if (manual.durationMinutes <= 0) continue;
    const sec = manual.durationMinutes * 60;
    const day = ensureDay(manual.date);
    const subj = subjectById.get(manual.subjectId);
    day.totalSeconds += sec;
    day.manualSeconds += sec;
    if (subj) {
      addSubjectSeconds(day, subj.slug, sec);
    }
    day.byCategory[manual.category] += sec;
  }

  return map;
}

export interface WeeklySummaryMetrics {
  weekDates: string[];
  totalStudyHours: number;
  averageStudyHoursPerDay: number; // Strictly divided by 7 calendar days
  hoursBySubject: Record<SubjectSlug, number>;
  routineCompletionPercent: number;
  totalSleepHours: number;
}

export function computeWeeklyTrackerMetrics(params: {
  anchorDate: string;
  dailyBundles: DailyRecordBundle[];
  studyByDate: Map<string, DailyStudyBreakdown>;
}): WeeklySummaryMetrics {
  const { anchorDate, dailyBundles, studyByDate } = params;
  const weekDates = getWeekDatesMondayFirst(anchorDate);
  const bundleMap = new Map(dailyBundles.map((b) => [b.recordDate, b]));

  let totalSeconds = 0;
  const subjectSeconds = emptySubjectNumbers();
  let routineTotalSlots = 0;
  let routineCompletedSlots = 0;
  let totalSleepMinutes = 0;

  for (const date of weekDates) {
    const dayStudy = studyByDate.get(date);
    if (dayStudy) {
      totalSeconds += dayStudy.totalSeconds;
      subjectSeconds.physics += dayStudy.bySubject.physics;
      subjectSeconds.chemistry += dayStudy.bySubject.chemistry;
      subjectSeconds["pure-mathematics"] += dayStudy.bySubject["pure-mathematics"];
      subjectSeconds["applied-mathematics"] += dayStudy.bySubject["applied-mathematics"];
      subjectSeconds["combined-mathematics"] +=
        dayStudy.bySubject["combined-mathematics"];
    }

    const bundle = bundleMap.get(date);
    if (bundle) {
      const checkable = bundle.activities.filter((a) => !a.isTimeEntry);
      routineTotalSlots += checkable.length;
      routineCompletedSlots += checkable.filter((a) => a.completed).length;
      totalSleepMinutes +=
        bundle.sleep.nightSleepMinutes + bundle.sleep.eveningSleepMinutes;
    }
  }

  const totalStudyHours = Number((totalSeconds / 3600).toFixed(2));
  const averageStudyHoursPerDay = Number((totalSeconds / 3600 / 7).toFixed(2));

  return {
    weekDates,
    totalStudyHours,
    averageStudyHoursPerDay,
    hoursBySubject: {
      physics: Number((subjectSeconds.physics / 3600).toFixed(2)),
      chemistry: Number((subjectSeconds.chemistry / 3600).toFixed(2)),
      "pure-mathematics": Number((subjectSeconds["pure-mathematics"] / 3600).toFixed(2)),
      "applied-mathematics": Number(
        (subjectSeconds["applied-mathematics"] / 3600).toFixed(2)
      ),
      "combined-mathematics": Number(
        (subjectSeconds["combined-mathematics"] / 3600).toFixed(2)
      ),
    },
    routineCompletionPercent:
      routineTotalSlots > 0
        ? Math.round((routineCompletedSlots / routineTotalSlots) * 100)
        : 0,
    totalSleepHours: Number((totalSleepMinutes / 60).toFixed(2)),
  };
}

export interface DateRangeAnalyticsResult {
  startDate: string;
  endDate: string;
  dayCount: number;
  totalHours: number;
  averageDailyHours: number;
  sessionCount: number;
  activeDaysCount: number;
  bySubject: Record<SubjectSlug, number>;
  byCategory: Record<StudyCategory, number>;
  dailySeries: Array<{
    date: string;
    label: string;
    totalHours: number;
    physics: number;
    chemistry: number;
    pureMaths: number;
    appliedMaths: number;
    combinedMaths: number;
  }>;
}

export function computeDateRangeAnalytics(params: {
  startDate: string;
  endDate: string;
  studyByDate: Map<string, DailyStudyBreakdown>;
}): DateRangeAnalyticsResult {
  const { startDate, endDate, studyByDate } = params;
  const dates: string[] = [];
  let cursor = startDate;
  let guard = 0;
  while (cursor <= endDate && guard < 800) {
    dates.push(cursor);
    cursor = addDaysToDateString(cursor, 1);
    guard += 1;
  }

  let totalSeconds = 0;
  let sessionCount = 0;
  let activeDaysCount = 0;
  const subSec = emptySubjectNumbers();
  const catSec: Record<StudyCategory, number> = {
    mcq: 0,
    structure: 0,
    essay: 0,
    theory: 0,
  };

  const dailySeries = dates.map((date) => {
    const d = studyByDate.get(date);
    if (d && d.totalSeconds > 0) {
      activeDaysCount += 1;
      totalSeconds += d.totalSeconds;
      sessionCount += d.sessionCount;
      subSec.physics += d.bySubject.physics;
      subSec.chemistry += d.bySubject.chemistry;
      subSec["pure-mathematics"] += d.bySubject["pure-mathematics"];
      subSec["applied-mathematics"] += d.bySubject["applied-mathematics"];
      subSec["combined-mathematics"] += d.bySubject["combined-mathematics"];
      catSec.mcq += d.byCategory.mcq;
      catSec.structure += d.byCategory.structure;
      catSec.essay += d.byCategory.essay;
      catSec.theory += d.byCategory.theory;
    }

    return {
      date,
      label: date.slice(5),
      totalHours: d ? Number((d.totalSeconds / 3600).toFixed(2)) : 0,
      physics: d ? Number((d.bySubject.physics / 3600).toFixed(2)) : 0,
      chemistry: d ? Number((d.bySubject.chemistry / 3600).toFixed(2)) : 0,
      pureMaths: d
        ? Number((d.bySubject["pure-mathematics"] / 3600).toFixed(2))
        : 0,
      appliedMaths: d
        ? Number((d.bySubject["applied-mathematics"] / 3600).toFixed(2))
        : 0,
      combinedMaths: d
        ? Number((d.bySubject["combined-mathematics"] / 3600).toFixed(2))
        : 0,
    };
  });

  const dayCount = Math.max(1, dates.length);
  return {
    startDate,
    endDate,
    dayCount,
    totalHours: Number((totalSeconds / 3600).toFixed(2)),
    averageDailyHours: Number((totalSeconds / 3600 / dayCount).toFixed(2)),
    sessionCount,
    activeDaysCount,
    bySubject: {
      physics: Number((subSec.physics / 3600).toFixed(2)),
      chemistry: Number((subSec.chemistry / 3600).toFixed(2)),
      "pure-mathematics": Number((subSec["pure-mathematics"] / 3600).toFixed(2)),
      "applied-mathematics": Number(
        (subSec["applied-mathematics"] / 3600).toFixed(2)
      ),
      "combined-mathematics": Number(
        (subSec["combined-mathematics"] / 3600).toFixed(2)
      ),
    },
    byCategory: {
      mcq: Number((catSec.mcq / 3600).toFixed(2)),
      structure: Number((catSec.structure / 3600).toFixed(2)),
      essay: Number((catSec.essay / 3600).toFixed(2)),
      theory: Number((catSec.theory / 3600).toFixed(2)),
    },
    dailySeries,
  };
}

export interface StudyTimeBucketSummary {
  key: string;
  label: string;
  rangeLabel: string;
  hours: number;
  sessionCount: number;
}

export interface SubjectStudyDetail {
  slug: SubjectSlug;
  name: string;
  totalHours: number;
  timerHours: number;
  manualHours: number;
  sessionCount: number;
  sharePercent: number;
  byCategory: Record<StudyCategory, number>;
}

export interface DetailedStudySessionLog {
  id: string;
  date: string;
  startClock: string;
  endClock: string;
  subjectSlug: SubjectSlug;
  subjectName: string;
  termName: string;
  chapterName: string;
  category: StudyCategory;
  source: "timer" | "manual";
  activeMinutes: number;
  pausedMinutes: number;
  notes: string;
}

export interface DetailedStudyAnalyticsResult {
  timerHours: number;
  manualHours: number;
  totalPausedMinutes: number;
  rolling7DayAvgHours: number;
  todayHours: number;
  targetHitDaysCount: number;
  zeroStudyDaysCount: number;
  currentStreakDays: number;
  longestStreakDays: number;
  averageSessionMinutes: number;
  longestSessionMinutes: number;
  usualStartTime: string | null;
  earliestStartTime: string | null;
  usualEndTime: string | null;
  latestEndTime: string | null;
  peakTimeWindow: string | null;
  bestDay: { date: string; hours: number } | null;
  timeOfDayBuckets: StudyTimeBucketSummary[];
  subjectBreakdowns: SubjectStudyDetail[];
  sessionLogs: DetailedStudySessionLog[];
  dailyStatusSeries: Array<{
    date: string;
    label: string;
    totalHours: number;
    timerHours: number;
    manualHours: number;
    physics: number;
    chemistry: number;
    pureMaths: number;
    appliedMaths: number;
    combinedMaths: number;
    sessionCount: number;
    status: "target_met" | "partial" | "none";
  }>;
}

function formatColomboHhMmFromMs(ms: number): string {
  const shifted = new Date(ms + COLOMBO_UTC_OFFSET_MS);
  const h = shifted.getUTCHours();
  const m = shifted.getUTCMinutes();
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function getColomboMinuteOfDay(ms: number): number {
  const shifted = new Date(ms + COLOMBO_UTC_OFFSET_MS);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

const TIME_BUCKETS_DEF = [
  { key: "early_morning", label: "Early Morning", rangeLabel: "04:00–08:00", startH: 4, endH: 8 },
  { key: "morning", label: "Morning", rangeLabel: "08:00–12:00", startH: 8, endH: 12 },
  { key: "afternoon", label: "Afternoon", rangeLabel: "12:00–16:00", startH: 12, endH: 16 },
  { key: "evening", label: "Evening", rangeLabel: "16:00–20:00", startH: 16, endH: 20 },
  { key: "night", label: "Night", rangeLabel: "20:00–00:00", startH: 20, endH: 24 },
  { key: "late_night", label: "Late Night", rangeLabel: "00:00–04:00", startH: 0, endH: 4 },
] as const;

export function computeDetailedStudyAnalytics(params: {
  startDate: string;
  endDate: string;
  todayDate: string;
  dailyTargetHours: number;
  sessions: StudySessionRecord[];
  manualDailyEntries: Array<{
    date: string;
    subjectId: string;
    category: StudyCategory;
    durationMinutes: number;
  }>;
  subjects: SubjectRecord[];
  terms: TermRecord[];
  chapters: ChapterRecord[];
  studyByDate: Map<string, DailyStudyBreakdown>;
}): DetailedStudyAnalyticsResult {
  const {
    startDate,
    endDate,
    todayDate,
    dailyTargetHours,
    sessions,
    manualDailyEntries,
    subjects,
    terms,
    chapters,
    studyByDate,
  } = params;

  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const termById = new Map(terms.map((t) => [t.id, t]));
  const chapterById = new Map(chapters.map((c) => [c.id, c]));

  // Ordered date range
  const dates: string[] = [];
  let cursor = startDate;
  let guard = 0;
  while (cursor <= endDate && guard < 1500) {
    dates.push(cursor);
    cursor = addDaysToDateString(cursor, 1);
    guard += 1;
  }

  let totalTimerSec = 0;
  let totalManualSec = 0;
  let targetHitDaysCount = 0;
  let zeroStudyDaysCount = 0;
  let bestDay: { date: string; hours: number } | null = null;

  const dailyStatusSeries = dates.map((date) => {
    const d = studyByDate.get(date);
    const totalHours = d ? Number((d.totalSeconds / 3600).toFixed(2)) : 0;
    const timerHours = d ? Number((d.timerSeconds / 3600).toFixed(2)) : 0;
    const manualHours = d ? Number((d.manualSeconds / 3600).toFixed(2)) : 0;

    if (d) {
      totalTimerSec += d.timerSeconds;
      totalManualSec += d.manualSeconds;
    }

    let status: "target_met" | "partial" | "none" = "none";
    if (totalHours > 0) {
      if (dailyTargetHours > 0 && totalHours >= dailyTargetHours) {
        status = "target_met";
        targetHitDaysCount += 1;
      } else {
        status = "partial";
      }
      if (!bestDay || totalHours > bestDay.hours) {
        bestDay = { date, hours: totalHours };
      }
    } else {
      zeroStudyDaysCount += 1;
    }

    return {
      date,
      label: date.slice(5),
      totalHours,
      timerHours,
      manualHours,
      physics: d ? Number((d.bySubject.physics / 3600).toFixed(2)) : 0,
      chemistry: d ? Number((d.bySubject.chemistry / 3600).toFixed(2)) : 0,
      pureMaths: d
        ? Number((d.bySubject["pure-mathematics"] / 3600).toFixed(2))
        : 0,
      appliedMaths: d
        ? Number((d.bySubject["applied-mathematics"] / 3600).toFixed(2))
        : 0,
      combinedMaths: d
        ? Number((d.bySubject["combined-mathematics"] / 3600).toFixed(2))
        : 0,
      sessionCount: d?.sessionCount ?? 0,
      status,
    };
  });

  // Streaks across all historical study days up to todayDate
  let currentStreakDays = 0;
  let streakCursor = todayDate;
  for (let i = 0; i < 400; i += 1) {
    const dayEntry = studyByDate.get(streakCursor);
    if (dayEntry && dayEntry.totalSeconds > 0) {
      currentStreakDays += 1;
      streakCursor = addDaysToDateString(streakCursor, -1);
    } else if (i === 0) {
      // Allow checking from yesterday if user hasn't started studying yet today
      streakCursor = addDaysToDateString(streakCursor, -1);
    } else {
      break;
    }
  }

  let longestStreakDays = 0;
  let run = 0;
  const activeDatesSorted = Array.from(studyByDate.entries())
    .filter(([, v]) => v.totalSeconds > 0)
    .map(([d]) => d)
    .sort();
  let prevActive: string | null = null;
  for (const d of activeDatesSorted) {
    if (prevActive && addDaysToDateString(prevActive, 1) === d) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > longestStreakDays) longestStreakDays = run;
    prevActive = d;
  }

  // Rolling 7-day average ending todayDate
  let rolling7Sec = 0;
  for (let i = 0; i < 7; i += 1) {
    const d = addDaysToDateString(todayDate, -i);
    rolling7Sec += studyByDate.get(d)?.totalSeconds ?? 0;
  }
  const rolling7DayAvgHours = Number((rolling7Sec / 3600 / 7).toFixed(2));
  const todayHours = Number(
    ((studyByDate.get(todayDate)?.totalSeconds ?? 0) / 3600).toFixed(2)
  );

  // Per-subject & per-category detailed stats inside [startDate..endDate]
  const subjSlugsOrder: SubjectSlug[] = [
    "physics",
    "chemistry",
    "combined-mathematics",
    "pure-mathematics",
    "applied-mathematics",
  ];
  const emptyCatSec = () => ({ mcq: 0, structure: 0, essay: 0, theory: 0 });
  const statsBySlug = new Map<
    SubjectSlug,
    {
      timerSec: number;
      manualSec: number;
      sessionCount: number;
      catSec: Record<StudyCategory, number>;
    }
  >();
  for (const slug of subjSlugsOrder) {
    statsBySlug.set(slug, {
      timerSec: 0,
      manualSec: 0,
      sessionCount: 0,
      catSec: emptyCatSec(),
    });
  }

  const addSubjStat = (
    slug: SubjectSlug,
    source: "timer" | "manual",
    category: StudyCategory,
    sec: number,
    countSession: boolean
  ) => {
    const applyTo = (targetSlug: SubjectSlug) => {
      const box = statsBySlug.get(targetSlug);
      if (!box) return;
      if (source === "timer") box.timerSec += sec;
      else box.manualSec += sec;
      box.catSec[category] += sec;
      if (countSession) box.sessionCount += 1;
    };
    applyTo(slug);
    if (slug === "pure-mathematics" || slug === "applied-mathematics") {
      applyTo("combined-mathematics");
    }
  };

  // Time-of-day buckets + session clock stats within [startDate..endDate]
  const bucketSec = new Map<string, number>();
  const bucketSessionIds = new Map<string, Set<string>>();
  for (const b of TIME_BUCKETS_DEF) {
    bucketSec.set(b.key, 0);
    bucketSessionIds.set(b.key, new Set());
  }

  let totalPausedSec = 0;
  let rangeSessionCount = 0;
  let longestSessionSeconds = 0;
  const startMinutesList: number[] = [];
  const endMinutesList: number[] = [];
  const sessionLogs: DetailedStudySessionLog[] = [];

  for (const session of sessions) {
    const startMs = new Date(session.startedAt).getTime();
    const endMs = new Date(session.endedAt).getTime();
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;

    const slices = splitSessionByColomboDate(
      startMs,
      endMs,
      session.activeDurationSeconds
    );
    const inRangeSlices = slices.filter(
      (s) => s.date >= startDate && s.date <= endDate
    );
    if (inRangeSlices.length === 0) continue;

    const subj = subjectById.get(session.subjectId);
    const inRangeSeconds = inRangeSlices.reduce((sum, s) => sum + s.seconds, 0);

    if (subj) {
      addSubjStat(subj.slug, session.source, session.category, inRangeSeconds, true);
    }

    rangeSessionCount += 1;
    totalPausedSec += session.pausedDurationSeconds ?? 0;
    if (session.activeDurationSeconds > longestSessionSeconds) {
      longestSessionSeconds = session.activeDurationSeconds;
    }

    startMinutesList.push(getColomboMinuteOfDay(startMs));
    endMinutesList.push(getColomboMinuteOfDay(endMs));

    // Allocate active duration across Colombo time-of-day windows
    const spanMs = Math.max(1, endMs - startMs);
    for (const sSlice of inRangeSlices) {
      const sliceDateStartMs = colomboMidnightToUtcMs(sSlice.date);
      for (const b of TIME_BUCKETS_DEF) {
        const wStart = sliceDateStartMs + b.startH * 3600_000;
        const wEnd = sliceDateStartMs + b.endH * 3600_000;
        const overlap = Math.max(
          0,
          Math.min(endMs, wEnd) - Math.max(startMs, wStart)
        );
        if (overlap > 0) {
          const allocSec = Math.round(
            (overlap / spanMs) * session.activeDurationSeconds
          );
          bucketSec.set(b.key, (bucketSec.get(b.key) ?? 0) + allocSec);
          bucketSessionIds.get(b.key)?.add(session.id);
        }
      }
    }

    sessionLogs.push({
      id: session.id,
      date: inRangeSlices[0].date,
      startClock: formatColomboHhMmFromMs(startMs),
      endClock: formatColomboHhMmFromMs(endMs),
      subjectSlug: subj?.slug ?? "physics",
      subjectName: subj?.name ?? "Subject",
      termName: termById.get(session.termId)?.name ?? "Term",
      chapterName: session.chapterId
        ? (chapterById.get(session.chapterId)?.name ?? "General")
        : "General",
      category: session.category,
      source: session.source,
      activeMinutes: Math.round(session.activeDurationSeconds / 60),
      pausedMinutes: Math.round((session.pausedDurationSeconds ?? 0) / 60),
      notes: session.notes ?? "",
    });
  }

  for (const manual of manualDailyEntries) {
    if (
      manual.durationMinutes <= 0 ||
      manual.date < startDate ||
      manual.date > endDate
    ) {
      continue;
    }
    const subj = subjectById.get(manual.subjectId);
    if (subj) {
      addSubjStat(
        subj.slug,
        "manual",
        manual.category,
        manual.durationMinutes * 60,
        false
      );
    }
  }

  const grandStudySec = totalTimerSec + totalManualSec;
  const subjectNameMap: Record<SubjectSlug, string> = {
    physics: "Physics",
    chemistry: "Chemistry",
    "combined-mathematics": "Combined Mathematics (Overall)",
    "pure-mathematics": "Pure Mathematics",
    "applied-mathematics": "Applied Mathematics",
  };

  const subjectBreakdowns: SubjectStudyDetail[] = subjSlugsOrder.map((slug) => {
    const box = statsBySlug.get(slug)!;
    const totalSec = box.timerSec + box.manualSec;
    return {
      slug,
      name: subjectNameMap[slug],
      totalHours: Number((totalSec / 3600).toFixed(2)),
      timerHours: Number((box.timerSec / 3600).toFixed(2)),
      manualHours: Number((box.manualSec / 3600).toFixed(2)),
      sessionCount: box.sessionCount,
      sharePercent:
        grandStudySec > 0 ? Math.round((totalSec / grandStudySec) * 100) : 0,
      byCategory: {
        mcq: Number((box.catSec.mcq / 3600).toFixed(2)),
        structure: Number((box.catSec.structure / 3600).toFixed(2)),
        essay: Number((box.catSec.essay / 3600).toFixed(2)),
        theory: Number((box.catSec.theory / 3600).toFixed(2)),
      },
    };
  });

  const timeOfDayBuckets: StudyTimeBucketSummary[] = TIME_BUCKETS_DEF.map(
    (b) => ({
      key: b.key,
      label: b.label,
      rangeLabel: b.rangeLabel,
      hours: Number(((bucketSec.get(b.key) ?? 0) / 3600).toFixed(2)),
      sessionCount: bucketSessionIds.get(b.key)?.size ?? 0,
    })
  );

  const sortedBuckets = [...timeOfDayBuckets]
    .filter((b) => b.hours > 0)
    .sort((a, b) => b.hours - a.hours);
  const peakTimeWindow = sortedBuckets[0]
    ? `${sortedBuckets[0].label} (${sortedBuckets[0].rangeLabel})`
    : null;

  const formatMinClock = (mins: number) => {
    const n = ((Math.round(mins) % 1440) + 1440) % 1440;
    return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
  };

  const sortedStarts = [...startMinutesList].sort((a, b) => a - b);
  const sortedEnds = [...endMinutesList].sort((a, b) => a - b);
  const totalSessionsActiveSec = sessionLogs.reduce(
    (s, l) => s + l.activeMinutes * 60,
    0
  );

  return {
    timerHours: Number((totalTimerSec / 3600).toFixed(2)),
    manualHours: Number((totalManualSec / 3600).toFixed(2)),
    totalPausedMinutes: Math.round(totalPausedSec / 60),
    rolling7DayAvgHours,
    todayHours,
    targetHitDaysCount,
    zeroStudyDaysCount,
    currentStreakDays,
    longestStreakDays,
    averageSessionMinutes:
      rangeSessionCount > 0
        ? Math.round(totalSessionsActiveSec / 60 / rangeSessionCount)
        : 0,
    longestSessionMinutes: Math.round(longestSessionSeconds / 60),
    usualStartTime:
      startMinutesList.length > 0
        ? formatMinClock(
            startMinutesList.reduce((a, b) => a + b, 0) /
              startMinutesList.length
          )
        : null,
    earliestStartTime:
      sortedStarts.length > 0 ? formatMinClock(sortedStarts[0]) : null,
    usualEndTime:
      endMinutesList.length > 0
        ? formatMinClock(
            endMinutesList.reduce((a, b) => a + b, 0) / endMinutesList.length
          )
        : null,
    latestEndTime:
      sortedEnds.length > 0
        ? formatMinClock(sortedEnds[sortedEnds.length - 1])
        : null,
    peakTimeWindow,
    bestDay,
    timeOfDayBuckets,
    subjectBreakdowns,
    sessionLogs: sessionLogs.sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.startClock.localeCompare(a.startClock)
    ),
    dailyStatusSeries,
  };
}

export interface SubjectExamStats {
  subjectSlug: SubjectSlug;
  subjectName: string;
  count: number;
  averagePercentage: number;
  highestPercentage: number;
  lowestPercentage: number;
  highestMarksLabel: string | null;
  lowestMarksLabel: string | null;
  exams: ExamRecord[];
}

export function computeExamAnalytics(
  exams: ExamRecord[],
  subjects: SubjectRecord[]
): SubjectExamStats[] {
  return subjects.map((subj) => {
    const subExams = exams
      .filter((e) => e.subjectId === subj.id)
      .sort((a, b) => a.examDate.localeCompare(b.examDate));

    if (subExams.length === 0) {
      return {
        subjectSlug: subj.slug,
        subjectName: subj.name,
        count: 0,
        averagePercentage: 0,
        highestPercentage: 0,
        lowestPercentage: 0,
        highestMarksLabel: null,
        lowestMarksLabel: null,
        exams: [],
      };
    }

    const avg =
      subExams.reduce((sum, e) => sum + e.percentage, 0) / subExams.length;
    const sortedByPct = [...subExams].sort(
      (a, b) => a.percentage - b.percentage
    );
    const lowest = sortedByPct[0];
    const highest = sortedByPct[sortedByPct.length - 1];

    return {
      subjectSlug: subj.slug,
      subjectName: subj.name,
      count: subExams.length,
      averagePercentage: Number(avg.toFixed(2)),
      highestPercentage: highest.percentage,
      lowestPercentage: lowest.percentage,
      highestMarksLabel: `${highest.marksObtained}/${highest.totalMarks}`,
      lowestMarksLabel: `${lowest.marksObtained}/${lowest.totalMarks}`,
      exams: subExams,
    };
  });
}

export function calculateExamPercentage(
  marksObtained: number,
  totalMarks: number
): number {
  if (!Number.isFinite(marksObtained) || !Number.isFinite(totalMarks)) {
    throw new Error("Marks must be valid finite numbers.");
  }
  if (totalMarks <= 0) {
    throw new Error("Total marks must be greater than zero.");
  }
  if (marksObtained < 0 || marksObtained > totalMarks) {
    throw new Error("Marks obtained must be between 0 and total marks.");
  }
  return Number(((marksObtained / totalMarks) * 100).toFixed(2));
}

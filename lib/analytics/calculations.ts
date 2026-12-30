import {
  addDaysToDateString,
  COLOMBO_UTC_OFFSET_MS,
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
 * Calculates progress for a single TermSubject (or section) from its chapters.
 * Returns 0 when there are no chapters.
 */
export function calculateChaptersGroupProgress(
  chapters: ChapterRecord[],
  categories: PracticeCategoryRecord[],
  tasks: TaskRecord[]
): number {
  if (chapters.length === 0) return 0;
  const sum = chapters.reduce((acc, ch) => {
    const chCats = categories.filter((c) => c.sectionKey === ch.sectionKey);
    const chTasks = tasks.filter((t) => t.chapterId === ch.id);
    return acc + calculateChapterProgress(ch, chCats, chTasks);
  }, 0);
  return Math.round(sum / chapters.length);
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

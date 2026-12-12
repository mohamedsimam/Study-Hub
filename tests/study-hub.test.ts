import { afterAll, describe, expect, it, beforeEach } from "vitest";
import fs from "fs/promises";
import path from "path";
import {
  aggregateStudyByDate,
  buildTermSummaries,
  calculateChapterProgress,
  calculateExamPercentage,
  computeDateRangeAnalytics,
  computeWeeklyTrackerMetrics,
  getCurrentAndNextTimetableSlots,
  isTaskOverdue,
} from "@/lib/analytics/calculations";
import {
  COLOMBO_UTC_OFFSET_MS,
  TARGET_EXAM_TIMESTAMP_MS,
  getCountdownToTarget,
  getWeekDatesMondayFirst,
  splitSessionByColomboDate,
  toColomboDateString,
} from "@/lib/date/colombo";
import { computeElapsedActiveSeconds } from "@/lib/timer/elapsed";
import { LocalStudyHubRepository } from "@/lib/db/local-store";

describe("Asia/Colombo Date & Live Countdown Calculations", () => {
  it("computes exact dynamic countdown to August 1, 2028 12:00 AM Asia/Colombo", () => {
    // 1 day, 2 hours, 3 minutes, 4 seconds before target
    const offsetMs = ((1 * 24 + 2) * 3600 + 3 * 60 + 4) * 1000;
    const sampleNow = TARGET_EXAM_TIMESTAMP_MS - offsetMs;
    const parts = getCountdownToTarget(sampleNow);
    expect(parts.days).toBe(1);
    expect(parts.hours).toBe(2);
    expect(parts.minutes).toBe(3);
    expect(parts.seconds).toBe(4);
    expect(parts.isComplete).toBe(false);

    const reached = getCountdownToTarget(TARGET_EXAM_TIMESTAMP_MS);
    expect(reached.isComplete).toBe(true);
    expect(reached.days).toBe(0);
  });

  it("splits midnight-crossing sessions accurately between Asia/Colombo dates", () => {
    // 2026-12-11 23:30 Asia/Colombo -> 2026-12-12 00:30 Asia/Colombo (60 min = 3600s)
    const startMs =
      Date.UTC(2026, 11, 11, 23, 30, 0) - COLOMBO_UTC_OFFSET_MS;
    const endMs =
      Date.UTC(2026, 11, 12, 0, 30, 0) - COLOMBO_UTC_OFFSET_MS;

    const segments = splitSessionByColomboDate(startMs, endMs, 3600);
    expect(segments).toEqual([
      { date: "2026-12-11", seconds: 1800 },
      { date: "2026-12-12", seconds: 1800 },
    ]);
  });
});

describe("Timer Active Duration & Pause Exclusion", () => {
  it("excludes paused duration accurately and supports refresh recovery", () => {
    const start = 1_700_000_000_000;
    const state = {
      clientSessionId: "sess-1",
      status: "running" as const,
      startedAtMs: start,
      pausedAtMs: null,
      accumulatedPausedMs: 120_000, // 2 mins paused previously
      termId: "t1",
      subjectId: "s1",
      chapterId: "",
      taskId: "",
      category: "theory" as const,
      notes: "",
    };
    // 10 mins total elapsed -> 8 mins active (480s), 2 mins paused (120s)
    const res = computeElapsedActiveSeconds(state, start + 600_000);
    expect(res.activeSeconds).toBe(480);
    expect(res.pausedSeconds).toBe(120);
  });
});

describe("Exam Percentage Validation & Calculations", () => {
  it("calculates exact percentage and rejects invalid marks", () => {
    expect(calculateExamPercentage(78, 100)).toBe(78);
    expect(calculateExamPercentage(37.5, 50)).toBe(75);
    expect(() => calculateExamPercentage(-1, 100)).toThrow();
    expect(() => calculateExamPercentage(105, 100)).toThrow();
    expect(() => calculateExamPercentage(50, 0)).toThrow();
  });
});

describe("Timetable Slot Detection (Including Overnight Slot)", () => {
  it("detects overnight Night Study 22:00 -> 00:30 accurately", () => {
    // Friday 2026-12-11 22:15 Asia/Colombo
    const fridayNight =
      Date.UTC(2026, 11, 11, 22, 15, 0) - COLOMBO_UTC_OFFSET_MS;
    const { currentSlot } = getCurrentAndNextTimetableSlots({
      sessions: [
        {
          id: "slot-1",
          dayOfWeek: 4, // Friday
          title: "Night Study",
          activityType: "study",
          isStudySlot: true,
          isRecurring: true,
          startTime: "22:00",
          endTime: "00:30",
          termId: null,
          subjectId: null,
          chapterId: null,
          notes: "",
        },
      ],
      subjects: [],
      chapters: [],
      nowMs: fridayNight,
    });
    expect(currentSlot?.title).toBe("Night Study");
  });
});

describe("LocalRepository End-to-End Integration (Daily Preservation, Terms, Tasks, Analytics)", () => {
  const dataFile = path.join(process.cwd(), "data", "study-hub-test.json");

  beforeEach(async () => {
    process.env.STUDY_HUB_DATA_FILE = dataFile;
    await fs.rm(dataFile, { force: true });
  });

  afterAll(async () => {
    delete process.env.STUDY_HUB_DATA_FILE;
    await fs.rm(dataFile, { force: true });
  });

  it("preserves independent daily records and prevents duplicate session saves", async () => {
    const repo = new LocalStudyHubRepository();
    const ws = await repo.getAcademicWorkspace();
    const physics = ws.subjects.find((s) => s.slug === "physics")!;
    const term1 = ws.terms.find((t) => t.termNumber === 1)!;

    // Day 1: Dec 11
    await repo.updateDailyActivity({
      date: "2026-12-11",
      activityKey: "subah",
      completed: true,
    });
    await repo.upsertDailyManualStudy({
      date: "2026-12-11",
      subjectId: physics.id,
      category: "mcq",
      durationMinutes: 90,
    });

    // Day 2: Dec 12 starts fresh!
    const dec12 = await repo.getDailyRecord("2026-12-12");
    expect(
      dec12.activities.find((a) => a.activityKey === "subah")?.completed
    ).toBe(false);
    expect(dec12.manualStudyEntries.length).toBe(0);

    // Day 1 remains intact
    const dec11 = await repo.getDailyRecord("2026-12-11");
    expect(
      dec11.activities.find((a) => a.activityKey === "subah")?.completed
    ).toBe(true);
    expect(dec11.manualStudyEntries[0]?.durationMinutes).toBe(90);

    // Weekly average strictly divides by 7 days
    const weekDates = getWeekDatesMondayFirst("2026-12-11");
    const weekly = await repo.getWeeklyRecords(weekDates);
    const studyByDate = aggregateStudyByDate({
      sessions: [],
      manualDailyEntries: [
        {
          date: "2026-12-11",
          subjectId: physics.id,
          category: "mcq",
          durationMinutes: 90,
        },
      ],
      subjects: ws.subjects,
    });
    const metrics = computeWeeklyTrackerMetrics({
      anchorDate: "2026-12-11",
      dailyBundles: weekly,
      studyByDate,
    });
    expect(metrics.totalStudyHours).toBe(1.5);
    expect(metrics.averageStudyHoursPerDay).toBe(Number((1.5 / 7).toFixed(2)));

    // Duplicate timer session prevention + automatic term activation (once)
    const clientSessionId = "unique-timer-uuid-123";
    const s1 = await repo.createStudySession({
      clientSessionId,
      termId: term1.id,
      subjectId: physics.id,
      category: "theory",
      source: "timer",
      startedAt: "2026-12-11T10:00:00.000Z",
      endedAt: "2026-12-11T11:00:00.000Z",
      activeDurationSeconds: 3600,
      pausedDurationSeconds: 120,
    });
    const s2 = await repo.createStudySession({
      clientSessionId,
      termId: term1.id,
      subjectId: physics.id,
      category: "theory",
      source: "timer",
      startedAt: "2026-12-11T10:00:00.000Z",
      endedAt: "2026-12-11T11:00:00.000Z",
      activeDurationSeconds: 3600,
    });
    expect(s1.id).toBe(s2.id);

    const wsAfter = await repo.getAcademicWorkspace();
    const term1After = wsAfter.terms.find((t) => t.termNumber === 1)!;
    expect(term1After.status).toBe("active");
    expect(term1After.startDate).toBe(toColomboDateString());
    const originalActivatedAt = term1After.activatedAt;

    // Second session does not reset original activatedAt
    await repo.createStudySession({
      termId: term1.id,
      subjectId: physics.id,
      category: "mcq",
      source: "timer",
      startedAt: "2026-12-12T10:00:00.000Z",
      endedAt: "2026-12-12T10:30:00.000Z",
      activeDurationSeconds: 1800,
    });
    const wsAfter2 = await repo.getAcademicWorkspace();
    expect(
      wsAfter2.terms.find((t) => t.termNumber === 1)!.activatedAt
    ).toBe(originalActivatedAt);
  });

  it("computes real chapter/term progress (0% when empty) and overdue tasks", async () => {
    const repo = new LocalStudyHubRepository();
    const ws = await repo.getAcademicWorkspace();
    const physics = ws.subjects.find((s) => s.slug === "physics")!;
    const term1 = ws.terms.find((t) => t.termNumber === 1)!;
    const ts = ws.termSubjects.find(
      (item) => item.termId === term1.id && item.subjectId === physics.id
    )!;

    // Create empty chapter -> progress must be 0%, never fake
    const chapter = await repo.createChapter({
      termSubjectId: ts.id,
      sectionKey: "main",
      name: "Mechanics — Kinematics",
    });
    const cats = ws.practiceCategories.filter(
      (c) => c.termSubjectId === ts.id && c.sectionKey === "main"
    );
    expect(calculateChapterProgress(chapter, cats, [])).toBe(0);

    // Check 1 of 5 default categories -> 20%
    const updatedCh = await repo.updateChapter(chapter.id, {
      categoryCompletions: { [cats[0].id]: true },
    });
    expect(calculateChapterProgress(updatedCh, cats, [])).toBe(20);

    // Create task with past due date -> automatically overdue
    const pastTask = await repo.createTask({
      termId: term1.id,
      subjectId: physics.id,
      chapterId: chapter.id,
      title: "Finish Kinematics Sheet",
      dueDate: "2026-12-01",
    });
    expect(isTaskOverdue(pastTask, "2026-12-11")).toBe(true);

    const term2 = ws.terms.find((t) => t.termNumber === 2)!;
    const parked = await repo.createTask({
      termId: term2.id,
      subjectId: physics.id,
      title: "Unread notes",
      status: "not_started",
    });
    const beforeStart = await repo.getAcademicWorkspace();
    expect(
      beforeStart.terms.find((t) => t.termNumber === 2)!.status
    ).toBe("not_started");
    await repo.updateTask(parked.id, { status: "in_progress" });
    const afterStart = await repo.getAcademicWorkspace();
    const startedTerm = afterStart.terms.find((t) => t.termNumber === 2)!;
    expect(startedTerm.status).toBe("active");
    expect(startedTerm.activatedAt).toBeTruthy();
    await repo.updateTask(parked.id, { status: "in_progress" });
    const afterSecond = await repo.getAcademicWorkspace();
    expect(
      afterSecond.terms.find((t) => t.termNumber === 2)!.activatedAt
    ).toBe(startedTerm.activatedAt);

    // Term summary reflects real tasks & chapters
    const wsNow = await repo.getAcademicWorkspace();
    const summaries = buildTermSummaries({
      terms: wsNow.terms,
      subjects: wsNow.subjects,
      termSubjects: wsNow.termSubjects,
      chapters: wsNow.chapters,
      categories: wsNow.practiceCategories,
      tasks: wsNow.tasks,
      sessions: wsNow.studySessions,
      todayDate: "2026-12-11",
    });
    const t1Sum = summaries.find((s) => s.termNumber === 1)!;
    expect(t1Sum.chapterCount).toBe(1);
    expect(t1Sum.overdueTasks).toBe(1);
    expect(t1Sum.progressPercent).toBeGreaterThan(0);

    // Range analytics
    const studyByDate = aggregateStudyByDate({
      sessions: wsNow.studySessions,
      manualDailyEntries: [],
      subjects: wsNow.subjects,
    });
    const range = computeDateRangeAnalytics({
      startDate: "2026-12-10",
      endDate: "2026-12-12",
      studyByDate,
    });
    expect(range.dayCount).toBe(3);
    expect(range.totalHours).toBe(0);
  });
});


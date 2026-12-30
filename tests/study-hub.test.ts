import { afterAll, describe, expect, it, beforeEach } from "vitest";
import fs from "fs/promises";
import path from "path";
import {
  aggregateStudyByDate,
  buildTermSummaries,
  calculateChapterOrParentProgress,
  calculateChapterProgress,
  calculateChaptersGroupProgress,
  calculateExamPercentage,
  calculateUnitsPaperProgress,
  computeDateRangeAnalytics,
  computeDetailedStudyAnalytics,
  computeWeeklyTrackerMetrics,
  getCurrentAndNextTimetableSlots,
  isTaskOverdue,
} from "@/lib/analytics/calculations";
import {
  addDaysToDateString,
  COLOMBO_UTC_OFFSET_MS,
  TARGET_EXAM_TIMESTAMP_MS,
  getCountdownToTarget,
  getWeekDatesMondayFirst,
  splitSessionByColomboDate,
  toColomboDateString,
} from "@/lib/date/colombo";
import {
  closeCurrentSegment,
  collectSaveableSegments,
  computeElapsedActiveSeconds,
  createIdleTimerState,
  normalizePersistedTimerState,
} from "@/lib/timer/elapsed";
import {
  applyOptimisticStudySessionToCaches,
  flushOfflineMutationQueue,
  getOfflineProfileScopeId,
  installOfflineFetchInterceptor,
  OFFLINE_DIRECT_HEADER,
  readCachedApiResponse,
  readOfflineMutationQueue,
} from "@/lib/offline/api-bridge";
import {
  cacheAuthState,
  flushQueuedStudySessions,
  readPendingStudySessions,
  saveStudySessionsWithOfflineFallback,
} from "@/lib/offline/sync";
import {
  calculateEveningSleepMinutes,
  calculateNightSleepMinutes,
  classifySleepMinutes,
  computeSleepAnalytics,
} from "@/lib/sleep/calculations";
import { LocalStudyHubRepository } from "@/lib/db/local-store";
import type { AcademicWorkspaceData } from "@/lib/db/repository";
import type { ChapterRecord, PracticeCategoryRecord } from "@/types";

async function createSampleProfile(
  repo: LocalStudyHubRepository,
  suffix: string
) {
  return repo.signupProfile({
    email: `student.${suffix}@example.com`,
    password: "password123",
    fullName: `Student ${suffix}`,
    address: "123 Galle Road, Colombo",
    phoneNo: "0771234567",
    zipCode: "00300",
    school: "Royal College",
    gender: "Male",
    dateOfBirth: "2009-05-15",
    nic: `2009123456${suffix}`,
  });
}

describe("Asia/Colombo Date & Live Countdown Calculations", () => {
  it("computes exact dynamic countdown to August 1, 2028 12:00 AM Asia/Colombo", () => {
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
    const state = createIdleTimerState({
      clientSessionId: "sess-1",
      status: "running",
      startedAtMs: start,
      pausedAtMs: null,
      accumulatedPausedMs: 120_000,
      termId: "t1",
      subjectId: "s1",
      chapterId: "",
      taskId: "",
      category: "theory",
      notes: "",
      segmentStartedAtMs: start,
    });
    const res = computeElapsedActiveSeconds(state, start + 600_000);
    expect(res.activeSeconds).toBe(480);
    expect(res.pausedSeconds).toBe(120);
  });

  it("splits laps with independent category and chapter while excluding pause time", () => {
    const start = 1_700_000_000_000;
    const running = createIdleTimerState({
      clientSessionId: "sess-laps",
      status: "running",
      startedAtMs: start,
      pausedAtMs: null,
      accumulatedPausedMs: 0,
      termId: "t1",
      subjectId: "s1",
      chapterId: "ch-1",
      category: "theory",
      segmentStartedAtMs: start,
      segmentAccumulatedPausedMs: 0,
    });

    const afterFirst = closeCurrentSegment(running, start + 180_000);
    expect(afterFirst.closed?.activeDurationSeconds).toBe(180);
    expect(afterFirst.closed?.category).toBe("theory");
    expect(afterFirst.closed?.chapterId).toBe("ch-1");

    const nextLap = {
      ...afterFirst.state,
      category: "mcq" as const,
      chapterId: "ch-2",
    };
    const paused = {
      ...nextLap,
      status: "paused" as const,
      pausedAtMs: start + 240_000,
      accumulatedPausedMs: 0,
      segmentAccumulatedPausedMs: 0,
    };
    const segments = collectSaveableSegments(paused, start + 300_000);
    expect(segments).toHaveLength(2);
    expect(segments[0].category).toBe("theory");
    expect(segments[1].category).toBe("mcq");
    expect(segments[1].chapterId).toBe("ch-2");
    expect(segments[1].activeDurationSeconds).toBe(60);
    expect(segments[1].pausedDurationSeconds).toBe(60);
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
    const fridayNight =
      Date.UTC(2026, 11, 11, 22, 15, 0) - COLOMBO_UTC_OFFSET_MS;
    const { currentSlot } = getCurrentAndNextTimetableSlots({
      sessions: [
        {
          id: "slot-1",
          dayOfWeek: 4,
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

  it("reports a clear Supabase setup message instead of failing with mkdir /var/task/data on Netlify", async () => {
    const repo = new LocalStudyHubRepository();
    const prevDataFile = process.env.STUDY_HUB_DATA_FILE;
    const prevNetlify = process.env.NETLIFY;
    delete process.env.STUDY_HUB_DATA_FILE;
    process.env.NETLIFY = "true";
    try {
      await expect(
        repo.authenticateProfile("missing@example.com", "password123")
      ).rejects.toThrow(/Supabase database environment variables/i);
    } finally {
      if (prevDataFile !== undefined) {
        process.env.STUDY_HUB_DATA_FILE = prevDataFile;
      }
      if (prevNetlify === undefined) {
        delete process.env.NETLIFY;
      } else {
        process.env.NETLIFY = prevNetlify;
      }
    }
  });
});

describe("LocalRepository Multi-Profile Auth & End-to-End Integration", () => {
  const dataFile = path.join(process.cwd(), "data", "study-hub-test.json");

  beforeEach(async () => {
    process.env.STUDY_HUB_DATA_FILE = dataFile;
    await fs.rm(dataFile, { force: true });
  });

  afterAll(async () => {
    delete process.env.STUDY_HUB_DATA_FILE;
    await fs.rm(dataFile, { force: true });
  });

  it("authenticates profiles, updates profile details, and isolates records per user", async () => {
    const repo = new LocalStudyHubRepository();
    const userA = await createSampleProfile(repo, "01");
    const userB = await createSampleProfile(repo, "02");

    expect(
      await repo.authenticateProfile(userA.email, "password123")
    ).not.toBeNull();
    expect(await repo.authenticateProfile(userA.email, "wrongpass")).toBeNull();

    const updatedA = await repo.updateProfile(userA.id, {
      school: "Ananda College",
      gender: "Female",
    });
    expect(updatedA.school).toBe("Ananda College");
    expect(updatedA.gender).toBe("Female");

    const wsA = await repo.getAcademicWorkspace(userA.id);
    const physics = wsA.subjects.find((s) => s.slug === "physics")!;
    const termA = wsA.terms.find((t) => t.termNumber === 1)!;

    await repo.createTask(userA.id, {
      termId: termA.id,
      subjectId: physics.id,
      title: "Private Task User A",
    });
    await repo.createExam(userA.id, {
      name: "Physics Term Test",
      examDate: "2026-12-10",
      termId: termA.id,
      subjectId: physics.id,
      marksObtained: 88,
      totalMarks: 100,
    });

    const tasksB = await repo.listTasks(userB.id);
    const examsB = await repo.listExams(userB.id);
    expect(tasksB).toHaveLength(0);
    expect(examsB).toHaveLength(0);
  });

  it("preserves independent daily records and prevents duplicate session saves", async () => {
    const repo = new LocalStudyHubRepository();
    const user = await createSampleProfile(repo, "03");
    const ws = await repo.getAcademicWorkspace(user.id);
    const physics = ws.subjects.find((s) => s.slug === "physics")!;
    const term1 = ws.terms.find((t) => t.termNumber === 1)!;

    await repo.updateDailyActivity(user.id, {
      date: "2026-12-11",
      activityKey: "subah",
      completed: true,
    });
    await repo.upsertDailyManualStudy(user.id, {
      date: "2026-12-11",
      subjectId: physics.id,
      category: "mcq",
      durationMinutes: 90,
    });

    const dec12 = await repo.getDailyRecord(user.id, "2026-12-12");
    expect(
      dec12.activities.find((a) => a.activityKey === "subah")?.completed
    ).toBe(false);
    expect(dec12.manualStudyEntries.length).toBe(0);

    const dec11 = await repo.getDailyRecord(user.id, "2026-12-11");
    expect(
      dec11.activities.find((a) => a.activityKey === "subah")?.completed
    ).toBe(true);
    expect(dec11.manualStudyEntries[0]?.durationMinutes).toBe(90);

    const weekDates = getWeekDatesMondayFirst("2026-12-11");
    const weekly = await repo.getWeeklyRecords(user.id, weekDates);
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

    const clientSessionId = "unique-timer-uuid-123";
    const s1 = await repo.createStudySession(user.id, {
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
    const s2 = await repo.createStudySession(user.id, {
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

    const wsAfter = await repo.getAcademicWorkspace(user.id);
    const term1After = wsAfter.terms.find((t) => t.termNumber === 1)!;
    expect(term1After.status).toBe("active");
    expect(term1After.startDate).toBe(toColomboDateString());
    const originalActivatedAt = term1After.activatedAt;

    await repo.createStudySession(user.id, {
      termId: term1.id,
      subjectId: physics.id,
      category: "mcq",
      source: "timer",
      startedAt: "2026-12-12T10:00:00.000Z",
      endedAt: "2026-12-12T10:30:00.000Z",
      activeDurationSeconds: 1800,
    });
    const wsAfter2 = await repo.getAcademicWorkspace(user.id);
    expect(
      wsAfter2.terms.find((t) => t.termNumber === 1)!.activatedAt
    ).toBe(originalActivatedAt);
  });

  it("computes real chapter/term progress (0% when empty) and overdue tasks", async () => {
    const repo = new LocalStudyHubRepository();
    const user = await createSampleProfile(repo, "04");
    const ws = await repo.getAcademicWorkspace(user.id);
    const physics = ws.subjects.find((s) => s.slug === "physics")!;
    const term1 = ws.terms.find((t) => t.termNumber === 1)!;
    const ts = ws.termSubjects.find(
      (item) => item.termId === term1.id && item.subjectId === physics.id
    )!;

    const chapter = await repo.createChapter(user.id, {
      termSubjectId: ts.id,
      sectionKey: "main",
      name: "Mechanics — Kinematics",
    });
    const cats = ws.practiceCategories.filter(
      (c) => c.termSubjectId === ts.id && c.sectionKey === "main"
    );
    expect(calculateChapterProgress(chapter, cats, [])).toBe(0);

    const updatedCh = await repo.updateChapter(user.id, chapter.id, {
      categoryCompletions: { [cats[0].id]: true },
    });
    expect(calculateChapterProgress(updatedCh, cats, [])).toBe(20);

    const pastTask = await repo.createTask(user.id, {
      termId: term1.id,
      subjectId: physics.id,
      chapterId: chapter.id,
      title: "Finish Kinematics Sheet",
      dueDate: "2026-12-01",
    });
    expect(isTaskOverdue(pastTask, "2026-12-11")).toBe(true);

    const term2 = ws.terms.find((t) => t.termNumber === 2)!;
    const parked = await repo.createTask(user.id, {
      termId: term2.id,
      subjectId: physics.id,
      title: "Unread notes",
      status: "not_started",
    });
    const beforeStart = await repo.getAcademicWorkspace(user.id);
    expect(
      beforeStart.terms.find((t) => t.termNumber === 2)!.status
    ).toBe("not_started");
    await repo.updateTask(user.id, parked.id, { status: "in_progress" });
    const afterStart = await repo.getAcademicWorkspace(user.id);
    const startedTerm = afterStart.terms.find((t) => t.termNumber === 2)!;
    expect(startedTerm.status).toBe("active");
    expect(startedTerm.activatedAt).toBeTruthy();
    await repo.updateTask(user.id, parked.id, { status: "in_progress" });
    const afterSecond = await repo.getAcademicWorkspace(user.id);
    expect(
      afterSecond.terms.find((t) => t.termNumber === 2)!.activatedAt
    ).toBe(startedTerm.activatedAt);

    const wsNow = await repo.getAcademicWorkspace(user.id);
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

  it("supports Pure & Applied Maths split, Daily batch save, Units/Subchapters, and 3-4-7 Spaced Repetition", async () => {
    const repo = new LocalStudyHubRepository();
    const user = await createSampleProfile(repo, "05");
    const ws = await repo.getAcademicWorkspace(user.id);

    // 1. Combined Maths split into Pure Mathematics & Applied Mathematics + Sir's Practice Q
    const slugs = ws.subjects.map((s) => s.slug);
    expect(slugs).toContain("pure-mathematics");
    expect(slugs).toContain("applied-mathematics");
    expect(slugs).not.toContain("combined-mathematics");

    const pureMaths = ws.subjects.find((s) => s.slug === "pure-mathematics")!;
    const appliedMaths = ws.subjects.find(
      (s) => s.slug === "applied-mathematics"
    )!;
    const term1 = ws.terms.find((t) => t.termNumber === 1)!;
    const pureTs = ws.termSubjects.find(
      (ts) => ts.termId === term1.id && ts.subjectId === pureMaths.id
    )!;
    const pureCats = ws.practiceCategories.filter(
      (c) => c.termSubjectId === pureTs.id
    );
    expect(pureCats.some((c) => c.name === "Sir's Practice Q")).toBe(true);

    // 2. Daily Tracker batch save persists routine, manual study for both maths parts, sleep & notes
    const batchBundle = await repo.saveDailyRecordBatch(user.id, {
      date: "2026-12-14",
      activities: [
        { activityKey: "wake_up_time", actualTime: "04:45" },
        { activityKey: "subah", completed: true },
      ],
      manualStudy: [
        { subjectId: pureMaths.id, category: "mcq", durationMinutes: 45 },
        { subjectId: appliedMaths.id, category: "theory", durationMinutes: 60 },
      ],
      sleep: {
        eveningSleepMinutes: 30,
        nightSleepMinutes: 390,
        sleepingTime: "23:30",
      },
      notes: "Completed Pure Maths Sir's Practice Q",
    });
    expect(
      batchBundle.activities.find((a) => a.activityKey === "wake_up_time")
        ?.actualTime
    ).toBe("04:45");
    expect(
      batchBundle.manualStudyEntries.find((m) => m.subjectId === pureMaths.id)
        ?.durationMinutes
    ).toBe(45);
    expect(
      batchBundle.manualStudyEntries.find((m) => m.subjectId === appliedMaths.id)
        ?.durationMinutes
    ).toBe(60);
    expect(batchBundle.sleep.sleepingTime).toBe("23:30");
    expect(batchBundle.notes).toBe("Completed Pure Maths Sir's Practice Q");

    // 3. Unit -> Chapter -> Subchapter hierarchy & reordering
    const unit1 = await repo.createChapterUnit(user.id, {
      termSubjectId: pureTs.id,
      sectionKey: "main",
      name: "Unit 01 — Algebra",
    });
    const unit2 = await repo.createChapterUnit(user.id, {
      termSubjectId: pureTs.id,
      sectionKey: "main",
      name: "Unit 02 — Calculus",
    });
    await repo.reorderChapterUnits(user.id, [unit2.id, unit1.id]);
    const wsUnits = await repo.getAcademicWorkspace(user.id);
    expect(wsUnits.chapterUnits[0].id).toBe(unit2.id);

    const ch1 = await repo.createChapter(user.id, {
      termSubjectId: pureTs.id,
      sectionKey: "main",
      unitId: unit1.id,
      name: "Quadratic Equations",
    });
    const sub1 = await repo.createChapter(user.id, {
      termSubjectId: pureTs.id,
      sectionKey: "main",
      unitId: unit1.id,
      parentChapterId: ch1.id,
      name: "Discriminant & Roots",
    });
    expect(sub1.parentChapterId).toBe(ch1.id);
    expect(sub1.unitId).toBe(unit1.id);

    // Sequential & concurrent categoryCompletionsPatch merges multiple checkbox ticks cleanly
    await Promise.all([
      repo.updateChapter(user.id, ch1.id, {
        categoryCompletionsPatch: { [pureCats[0].id]: true },
      }),
      repo.updateChapter(user.id, ch1.id, {
        categoryCompletionsPatch: { [pureCats[1].id]: true },
      }),
      repo.updateChapter(user.id, ch1.id, {
        categoryCompletionsPatch: { [pureCats[2].id]: true },
      }),
    ]);
    const wsAfterTicks = await repo.getAcademicWorkspace(user.id);
    const tickedCh = wsAfterTicks.chapters.find((c) => c.id === ch1.id)!;
    expect(tickedCh.categoryCompletions[pureCats[0].id]).toBe(true);
    expect(tickedCh.categoryCompletions[pureCats[1].id]).toBe(true);
    expect(tickedCh.categoryCompletions[pureCats[2].id]).toBe(true);

    // 4. 3-4-7 Spaced Repetition Learning Method
    const completedOn = "2026-12-10";
    const completedCh = await repo.updateChapter(user.id, ch1.id, {
      learningStatus: "completed",
      completedDate: completedOn,
    });
    expect(completedCh.completedDate).toBe("2026-12-10");

    let tasks = await repo.listTasks(user.id);
    const rev1 = tasks.find(
      (t) => t.revisionChapterId === ch1.id && t.revisionStage === 1
    );
    expect(rev1).toBeDefined();
    expect(rev1!.dueDate).toBe("2026-12-13"); // +3 days

    // Completing Revision #1 schedules Revision #2 (+4 days from completion day)
    await repo.updateTask(user.id, rev1!.id, { status: "completed" });
    // Completing again should never duplicate Stage 2
    await repo.updateTask(user.id, rev1!.id, { status: "completed" });

    const today = toColomboDateString();
    tasks = await repo.listTasks(user.id);
    const rev2List = tasks.filter(
      (t) => t.revisionChapterId === ch1.id && t.revisionStage === 2
    );
    expect(rev2List).toHaveLength(1);
    expect(rev2List[0].dueDate).toBe(addDaysToDateString(today, 4));

    // Completing Revision #2 schedules Revision #3 (+7 days from completion day)
    await repo.updateTask(user.id, rev2List[0].id, { status: "completed" });
    tasks = await repo.listTasks(user.id);
    const rev3 = tasks.find(
      (t) => t.revisionChapterId === ch1.id && t.revisionStage === 3
    );
    expect(rev3).toBeDefined();
    expect(rev3!.dueDate).toBe(addDaysToDateString(today, 7));

    // Deleting unit cascades chapters & subchapters cleanly
    await repo.deleteChapterUnit(user.id, unit1.id);
    const wsAfterDelete = await repo.getAcademicWorkspace(user.id);
    expect(
      wsAfterDelete.chapters.some((c) => c.id === ch1.id || c.id === sub1.id)
    ).toBe(false);
  });
});

describe("Task Start Dates, Auto-Activation & Chapter Completion Sync", () => {
  const dataFile = path.join(
    process.cwd(),
    "data",
    "study-hub-test-startdates.json"
  );

  beforeEach(async () => {
    process.env.STUDY_HUB_DATA_FILE = dataFile;
    await fs.rm(dataFile, { force: true });
  });

  afterAll(async () => {
    delete process.env.STUDY_HUB_DATA_FILE;
    await fs.rm(dataFile, { force: true });
  });

  it("persists start dates and auto-activates tasks whose start date has arrived", async () => {
    const repo = new LocalStudyHubRepository();
    const user = await createSampleProfile(repo, "06");
    const ws = await repo.getAcademicWorkspace(user.id);
    const physics = ws.subjects.find((s) => s.slug === "physics")!;
    const term1 = ws.terms.find((t) => t.termNumber === 1)!;
    const term2 = ws.terms.find((t) => t.termNumber === 2)!;
    const today = toColomboDateString();
    const future = addDaysToDateString(today, 5);

    // Future start date: saved as not_started and stays that way on reads.
    const futureTask = await repo.createTask(user.id, {
      termId: term1.id,
      subjectId: physics.id,
      title: "Future start task",
      startDate: future,
      dueDate: addDaysToDateString(future, 2),
    });
    expect(futureTask.startDate).toBe(future);
    expect(futureTask.status).toBe("not_started");
    const wsAfterFuture = await repo.getAcademicWorkspace(user.id);
    expect(
      wsAfterFuture.tasks.find((t) => t.id === futureTask.id)!.status
    ).toBe("not_started");

    // Start date already due at creation: activates immediately (status + term).
    const dueNow = await repo.createTask(user.id, {
      termId: term2.id,
      subjectId: physics.id,
      title: "Start today task",
      startDate: today,
    });
    expect(dueNow.startDate).toBe(today);
    expect(dueNow.status).toBe("in_progress");
    const wsAfterDueNow = await repo.getAcademicWorkspace(user.id);
    expect(
      wsAfterDueNow.terms.find((t) => t.termNumber === 2)!.status
    ).toBe("active");

    // Explicit not_started with a past start date: flipped on the next read
    // (lazy auto-activation) and the change is persisted to disk.
    const backdated = await repo.createTask(user.id, {
      termId: term1.id,
      subjectId: physics.id,
      title: "Backdated task",
      startDate: addDaysToDateString(today, -3),
      status: "not_started",
    });
    expect(backdated.status).toBe("not_started");
    const tasksAfterRead = await repo.listTasks(user.id);
    expect(
      tasksAfterRead.find((t) => t.id === backdated.id)!.status
    ).toBe("in_progress");
    const raw = JSON.parse(await fs.readFile(dataFile, "utf8")) as {
      tasks: Array<{ id: string; status: string; startDate: string | null }>;
    };
    expect(raw.tasks.find((t) => t.id === backdated.id)!.status).toBe(
      "in_progress"
    );
    const wsAfterBackdated = await repo.getAcademicWorkspace(user.id);
    expect(
      wsAfterBackdated.terms.find((t) => t.termNumber === 1)!.status
    ).toBe("active");

    // updateTask round-trips startDate.
    const newStart = addDaysToDateString(today, 1);
    const updated = await repo.updateTask(user.id, futureTask.id, {
      startDate: newStart,
    });
    expect(updated.startDate).toBe(newStart);
    const cleared = await repo.updateTask(user.id, futureTask.id, {
      startDate: null,
    });
    expect(cleared.startDate).toBeNull();

    // Tasks without a start date are never auto-activated.
    const plain = await repo.createTask(user.id, {
      termId: term1.id,
      subjectId: physics.id,
      title: "No start date",
      status: "not_started",
    });
    const tasksFinal = await repo.listTasks(user.id);
    expect(tasksFinal.find((t) => t.id === plain.id)!.status).toBe(
      "not_started"
    );
    expect(plain.startDate).toBeNull();
  });

  it("auto-completes linked non-revision tasks when a chapter is completed", async () => {
    const repo = new LocalStudyHubRepository();
    const user = await createSampleProfile(repo, "07");
    const ws = await repo.getAcademicWorkspace(user.id);
    const physics = ws.subjects.find((s) => s.slug === "physics")!;
    const term1 = ws.terms.find((t) => t.termNumber === 1)!;
    const ts = ws.termSubjects.find(
      (item) => item.termId === term1.id && item.subjectId === physics.id
    )!;

    const chapter = await repo.createChapter(user.id, {
      termSubjectId: ts.id,
      sectionKey: "main",
      name: "Waves — Oscillations",
    });
    const otherChapter = await repo.createChapter(user.id, {
      termSubjectId: ts.id,
      sectionKey: "main",
      name: "Optics",
    });

    const linked = await repo.createTask(user.id, {
      termId: term1.id,
      subjectId: physics.id,
      chapterId: chapter.id,
      title: "Chapter work",
      status: "in_progress",
    });
    const unlinked = await repo.createTask(user.id, {
      termId: term1.id,
      subjectId: physics.id,
      chapterId: otherChapter.id,
      title: "Other chapter work",
      status: "in_progress",
    });
    const general = await repo.createTask(user.id, {
      termId: term1.id,
      subjectId: physics.id,
      title: "General task",
      status: "in_progress",
    });

    const completedOn = toColomboDateString();
    const done = await repo.updateChapter(user.id, chapter.id, {
      learningStatus: "completed",
      completedDate: completedOn,
    });
    expect(done.learningStatus).toBe("completed");
    expect(done.completedDate).toBe(completedOn);

    let tasks = await repo.listTasks(user.id);
    const linkedAfter = tasks.find((t) => t.id === linked.id)!;
    expect(linkedAfter.status).toBe("completed");
    expect(linkedAfter.completedAt).toBeTruthy();
    expect(tasks.find((t) => t.id === unlinked.id)!.status).toBe("in_progress");
    expect(tasks.find((t) => t.id === general.id)!.status).toBe("in_progress");

    // 3-4-7 Stage 1 task is created for the chapter but is NOT auto-completed.
    const rev1 = tasks.find(
      (t) => t.revisionChapterId === chapter.id && t.revisionStage === 1
    );
    expect(rev1).toBeDefined();
    expect(rev1!.status).toBe("not_started");
    expect(rev1!.startDate).toBeNull();

    // Re-completing is idempotent: no duplicate Stage 1, linked stays completed.
    await repo.updateChapter(user.id, chapter.id, {
      learningStatus: "completed",
      completedDate: completedOn,
    });
    tasks = await repo.listTasks(user.id);
    expect(
      tasks.filter(
        (t) => t.revisionChapterId === chapter.id && t.revisionStage === 1
      )
    ).toHaveLength(1);
    expect(tasks.find((t) => t.id === linked.id)!.status).toBe("completed");
    expect(tasks.find((t) => t.id === linked.id)!.completedAt).toBe(
      linkedAfter.completedAt
    );
  });
});

function installMockBrowserEnvironment(initialOnline: boolean) {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    get length() {
      return store.size;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };

  let online = initialOnline;
  const dispatchedEvents: string[] = [];

  const mockWindow: {
    location: { origin: string };
    localStorage: typeof mockLocalStorage;
    dispatchEvent: (evt: Event) => boolean;
    fetch: typeof window.fetch;
  } = {
    location: { origin: "https://studyhub.test" },
    localStorage: mockLocalStorage,
    dispatchEvent(evt: Event) {
      dispatchedEvents.push(evt.type);
      return true;
    },
    fetch: (async () => new Response("{}", { status: 500 })) as typeof window.fetch,
  };

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: mockWindow,
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      get onLine() {
        return online;
      },
    },
  });

  return {
    mockWindow,
    dispatchedEvents,
    setOnline(next: boolean) {
      online = next;
    },
  };
}

describe("Offline Full-App Bridge & Stopwatch Lap Persistence", () => {
  afterAll(() => {
    delete (globalThis as Record<string, unknown>).window;
    delete (globalThis as Record<string, unknown>).navigator;
  });

  it("records multi-lap segments with category/chapter switches while excluding pause gaps", () => {
    const t0 = 1_700_000_000_000;
    const base = createIdleTimerState({
      clientSessionId: "sess-lap-1",
      status: "running",
      termId: "term-1",
      subjectId: "subj-physics",
      chapterId: "ch-mechanics",
      category: "theory",
      startedAtMs: t0,
      segmentStartedAtMs: t0,
      lapDraftCategory: "theory",
      lapDraftChapterId: "ch-mechanics",
    });

    // Normalize persisted state after simulated offline reload
    const restored = normalizePersistedTimerState(JSON.parse(JSON.stringify(base)));
    expect(restored).not.toBeNull();

    // Pause for 2 minutes after 5 minutes of active study on Lap 1
    const pausedAt = t0 + 300_000;
    const resumedAt = pausedAt + 120_000;
    const pausedState = {
      ...restored!,
      status: "paused" as const,
      pausedAtMs: pausedAt,
    };
    expect(computeElapsedActiveSeconds(pausedState, resumedAt)).toEqual({
      activeSeconds: 300,
      pausedSeconds: 120,
    });

    // Continue onto Lap 2: switches category -> mcq and chapter -> ch-waves
    const lapSwitchAt = resumedAt;
    const closed1 = closeCurrentSegment(pausedState, lapSwitchAt);
    expect(closed1.closed?.activeDurationSeconds).toBe(300);
    expect(closed1.closed?.pausedDurationSeconds).toBe(120);
    expect(closed1.closed?.category).toBe("theory");
    expect(closed1.closed?.chapterId).toBe("ch-mechanics");

    const lap2Running = {
      ...closed1.state,
      status: "running" as const,
      pausedAtMs: null,
      category: "mcq" as const,
      chapterId: "ch-waves",
      lapDraftOpen: false,
      lapDraftCategory: "mcq" as const,
      lapDraftChapterId: "ch-waves",
    };

    const stopAt = lapSwitchAt + 180_000;
    const segments = collectSaveableSegments(lap2Running, stopAt);
    expect(segments).toHaveLength(2);
    expect(segments[0]).toMatchObject({
      category: "theory",
      chapterId: "ch-mechanics",
      activeDurationSeconds: 300,
      pausedDurationSeconds: 120,
    });
    expect(segments[1]).toMatchObject({
      category: "mcq",
      chapterId: "ch-waves",
      activeDurationSeconds: 180,
      pausedDurationSeconds: 0,
    });
  });

  it("queues study sessions offline, updates local caches optimistically, and flushes cleanly without duplication", async () => {
    const env = installMockBrowserEnvironment(false);
    cacheAuthState({
      pinEnabled: false,
      authorized: true,
      authenticated: true,
      profile: {
        id: "prof-1",
        email: "a@b.com",
        fullName: "Offline Tester",
        address: "Colombo",
        phoneNo: "0770000000",
        zipCode: "00100",
        school: "Royal College",
        gender: "Male",
        dateOfBirth: "2008-01-01",
        nic: "200800100001",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });

    const postedIds: string[] = [];
    const sawDirectHeader: string[] = [];
    (globalThis as Record<string, unknown>).fetch = async (
      _url: RequestInfo | URL,
      init?: RequestInit
    ) => {
      const headers = new Headers(init?.headers);
      sawDirectHeader.push(headers.get(OFFLINE_DIRECT_HEADER) ?? "");
      const body = JSON.parse(String(init?.body || "{}")) as {
        clientSessionId: string;
      };
      postedIds.push(body.clientSessionId);
      return new Response(JSON.stringify({ id: "server-ss-1", ...body }), {
        status: 201,
      });
    };
    env.mockWindow.fetch = globalThis.fetch;

    const status = await saveStudySessionsWithOfflineFallback([
      {
        clientSessionId: "offline-lap-1",
        termId: "term-1",
        subjectId: "subj-1",
        chapterId: null,
        taskId: null,
        category: "mcq",
        source: "timer",
        startedAt: "2026-12-30T04:00:00.000Z",
        endedAt: "2026-12-30T04:15:00.000Z",
        activeDurationSeconds: 900,
        pausedDurationSeconds: 0,
        notes: "Offline test",
      },
    ]);

    expect(status).toBe("queued");
    expect(readPendingStudySessions()).toHaveLength(1);
    expect(postedIds).toHaveLength(0);

    // Reconnect and flush
    env.setOnline(true);
    const flush1 = await flushQueuedStudySessions();
    expect(flush1).toEqual({ flushed: 1, remaining: 0 });
    expect(postedIds).toEqual(["offline-lap-1"]);
    expect(sawDirectHeader).toEqual(["1"]);
    expect(readPendingStudySessions()).toHaveLength(0);

    // Subsequent flush is a no-op
    const flush2 = await flushQueuedStudySessions();
    expect(flush2).toEqual({ flushed: 0, remaining: 0 });
    expect(postedIds).toHaveLength(1);
  });

  it("caches GET reads, applies offline optimistic mutations across modules, and replays temp IDs in FIFO order on reconnect", async () => {
    const env = installMockBrowserEnvironment(true);
    cacheAuthState({
      pinEnabled: false,
      authorized: true,
      authenticated: true,
      profile: {
        id: "prof-offline-full",
        email: "student@studyhub.test",
        fullName: "Full Offline User",
        address: "Colombo",
        phoneNo: "0771112222",
        zipCode: "00100",
        school: "Ananda College",
        gender: "Male",
        dateOfBirth: "2008-05-05",
        nic: "200805500001",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });

    const syncedCalls: Array<{
      method: string;
      url: string;
      body: Record<string, unknown> | null;
      direct: string | null;
    }> = [];

    const initialAcademics = {
      subjects: [
        {
          id: "subj-phy",
          slug: "physics",
          name: "Physics",
          colorHex: "#3b82f6",
          sortOrder: 1,
        },
      ],
      terms: [
        {
          id: "term-1",
          academicYearId: "ay-1",
          termNumber: 1,
          name: "Term 1",
          status: "not_started",
          startDate: null,
          completionDate: null,
          targetStartDate: null,
          targetEndDate: null,
          activatedAt: null,
        },
      ],
      termSubjects: [
        { id: "ts-1", termId: "term-1", subjectId: "subj-phy" },
      ],
      practiceCategories: [],
      chapterUnits: [],
      chapters: [],
      tasks: [],
      studySessions: [],
    };

    const mockFetch = async (
      input: RequestInfo | URL,
      init?: RequestInit
    ): Promise<Response> => {
      const url = String(input);
      const method = (init?.method || "GET").toUpperCase();
      const headers = new Headers(init?.headers);
      if (method === "GET" && url === "/api/academics") {
        return new Response(JSON.stringify(initialAcademics), { status: 200 });
      }
      if (method === "GET" && url === "/api/tasks") {
        return new Response(
          JSON.stringify({
            tasks: [],
            terms: initialAcademics.terms,
            subjects: initialAcademics.subjects,
            termSubjects: initialAcademics.termSubjects,
            chapters: [],
            practiceCategories: [],
          }),
          { status: 200 }
        );
      }

      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : null;
      syncedCalls.push({
        method,
        url,
        body,
        direct: headers.get(OFFLINE_DIRECT_HEADER),
      });
      if (method === "POST" && url === "/api/chapter-units") {
        return new Response(
          JSON.stringify({ id: "srv-unit-99", ...(body ?? {}) }),
          { status: 201 }
        );
      }
      if (method === "POST" && url === "/api/chapters") {
        return new Response(
          JSON.stringify({ id: "srv-chap-88", ...(body ?? {}) }),
          { status: 201 }
        );
      }
      if (method === "POST" && url === "/api/tasks") {
        return new Response(
          JSON.stringify({ id: "srv-task-77", ...(body ?? {}) }),
          { status: 201 }
        );
      }
      return new Response(JSON.stringify({ ok: true, ...(body ?? {}) }), {
        status: 200,
      });
    };

    env.mockWindow.fetch = mockFetch as typeof window.fetch;
    globalThis.fetch = env.mockWindow.fetch;
    installOfflineFetchInterceptor({ forceReset: true });

    // 1. Prime GET caches while online
    const onlineAcad = await window.fetch("/api/academics");
    expect(onlineAcad.ok).toBe(true);
    const onlineTasks = await window.fetch("/api/tasks");
    expect(onlineTasks.ok).toBe(true);

    // 2. Go offline: perform chained mutations (Create Unit -> Create Chapter in that Unit -> Create Task in that Chapter -> Patch Daily Tracker)
    env.setOnline(false);

    const unitRes = await window.fetch("/api/chapter-units", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        termSubjectId: "ts-1",
        sectionKey: "main",
        name: "Mechanics",
      }),
    });
    expect(unitRes.status).toBe(201);
    const tempUnit = (await unitRes.json()) as { id: string; name: string };
    expect(tempUnit.id).toBeTruthy();

    const chapRes = await window.fetch("/api/chapters", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        termSubjectId: "ts-1",
        sectionKey: "main",
        unitId: tempUnit.id,
        name: "Kinematics",
      }),
    });
    expect(chapRes.status).toBe(201);
    const tempChap = (await chapRes.json()) as { id: string; unitId: string };
    expect(tempChap.unitId).toBe(tempUnit.id);

    const taskRes = await window.fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        termId: "term-1",
        subjectId: "subj-phy",
        chapterId: tempChap.id,
        title: "Solve past papers",
        priority: "high",
      }),
    });
    expect(taskRes.status).toBe(201);
    const tempTask = (await taskRes.json()) as { id: string; chapterId: string };

    const dailyRes = await window.fetch("/api/daily-tracker", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "activity",
        date: "2026-12-30",
        activityKey: "subah",
        completed: true,
      }),
    });
    expect(dailyRes.status).toBe(200);

    // Offline GET reads reflect all newly added data immediately (even after simulated reload)
    const offlineAcadRes = await window.fetch("/api/academics");
    const offlineAcadJson = (await offlineAcadRes.json()) as typeof initialAcademics & {
      chapterUnits: Array<{ id: string; name: string }>;
      chapters: Array<{ id: string; name: string }>;
      tasks: Array<{ id: string; title: string }>;
    };
    expect(offlineAcadJson.chapterUnits).toHaveLength(1);
    expect(offlineAcadJson.chapters).toHaveLength(1);
    expect(offlineAcadJson.tasks).toHaveLength(1);
    expect(offlineAcadJson.terms[0].status).toBe("active");

    const offlineDailyRes = await window.fetch(
      "/api/daily-tracker?date=2026-12-30&weekAnchor=2026-12-30"
    );
    expect(offlineDailyRes.status).toBe(200);
    const offlineDailyJson = (await offlineDailyRes.json()) as {
      daily: { activities: Array<{ activityKey: string; completed: boolean }> };
    };
    expect(
      offlineDailyJson.daily.activities.find((a) => a.activityKey === "subah")
        ?.completed
    ).toBe(true);

    // Also verify offline optimistic study session updates cached academics
    applyOptimisticStudySessionToCaches(
      {
        clientSessionId: "css-1",
        termId: "term-1",
        subjectId: "subj-phy",
        chapterId: tempChap.id,
        category: "mcq",
        source: "timer",
        startedAt: "2026-12-30T05:00:00.000Z",
        endedAt: "2026-12-30T05:30:00.000Z",
        activeDurationSeconds: 1800,
      },
      undefined,
      getOfflineProfileScopeId()
    );
    expect(
      readCachedApiResponse<{ studySessions: unknown[] }>("/api/academics")
        ?.studySessions
    ).toHaveLength(1);

    // Synthesized offline analytics uses the offline session immediately
    const offlineAnalyticsRes = await window.fetch(
      "/api/analytics?mode=daily&anchor=2026-12-30"
    );
    expect(offlineAnalyticsRes.status).toBe(200);
    const offlineAnalytics = (await offlineAnalyticsRes.json()) as {
      current: { totalHours: number };
    };
    expect(offlineAnalytics.current.totalHours).toBe(0.5);

    expect(readOfflineMutationQueue()).toHaveLength(4);
    expect(syncedCalls).toHaveLength(0);

    // 3. Reconnect: FIFO replay substitutes server-assigned IDs into dependent mutations!
    env.setOnline(true);
    const flushRes = await flushOfflineMutationQueue();
    expect(flushRes).toEqual({
      flushed: 4,
      remaining: 0,
      authRequired: false,
    });
    expect(readOfflineMutationQueue()).toHaveLength(0);
    expect(syncedCalls.map((c) => `${c.method} ${c.url}`)).toEqual([
      "POST /api/chapter-units",
      "POST /api/chapters",
      "POST /api/tasks",
      "PATCH /api/daily-tracker",
    ]);
    // Chapter received real unitId from Unit POST response; Task received real chapterId from Chapter POST response
    expect(syncedCalls[1].body?.unitId).toBe("srv-unit-99");
    expect(syncedCalls[2].body?.chapterId).toBe("srv-chap-88");
    expect(tempTask.id).toBeTruthy();
    expect(syncedCalls.every((c) => c.direct === "1")).toBe(true);
  });
});

describe("Sleep Auto-Calculation, Daily Saved State & Sleep Analytics (6h Target)", () => {
  const sleepDataFile = path.join(
    process.cwd(),
    "data",
    "study-hub-sleep-test.json"
  );

  beforeEach(async () => {
    process.env.STUDY_HUB_DATA_FILE = sleepDataFile;
    await fs.rm(sleepDataFile, { force: true });
  });

  afterAll(async () => {
    delete process.env.STUDY_HUB_DATA_FILE;
    await fs.rm(sleepDataFile, { force: true });
  });

  it("calculates night sleep across midnight and post-midnight bedtimes plus evening sleep span", () => {
    expect(calculateNightSleepMinutes("23:00", "05:00")).toBe(360);
    expect(calculateNightSleepMinutes("22:30", "05:15")).toBe(405);
    expect(calculateNightSleepMinutes("00:30", "05:30")).toBe(300);
    expect(calculateNightSleepMinutes("23:00", "")).toBeNull();
    expect(calculateEveningSleepMinutes("14:15", "15:00")).toBe(45);
    expect(classifySleepMinutes(360)).toBe("optimal");
    expect(classifySleepMinutes(361)).toBe("harm_excess");
    expect(classifySleepMinutes(359)).toBe("deficit");
    expect(classifySleepMinutes(0)).toBe("unlogged");
  });

  it("auto-saves night sleep under tomorrow's record, respects manual override, and computes 6h sleep analytics", async () => {
    const repo = new LocalStudyHubRepository();
    const user = await createSampleProfile(repo, "sleep01");

    // Day 1: fresh record is initially not saved
    const day1Fresh = await repo.getDailyRecord(user.id, "2026-12-28");
    expect(day1Fresh.isSaved).toBe(false);

    // Save Day 1 bedtime at 23:00 + activity ticks
    const day1Saved = await repo.saveDailyRecordBatch(user.id, {
      date: "2026-12-28",
      isSaved: true,
      activities: [
        { activityKey: "subah", completed: true, actualTime: "05:10" },
        { activityKey: "luhar", completed: false, actualTime: "" },
      ],
      sleep: {
        sleepingTime: "23:00",
        eveningSleepStart: "14:30",
        eveningSleepEnd: "15:00",
      },
    });
    expect(day1Saved.isSaved).toBe(true);
    expect(
      day1Saved.activities.find((a) => a.activityKey === "subah")?.completed
    ).toBe(true);
    expect(
      day1Saved.activities.find((a) => a.activityKey === "subah")?.actualTime
    ).toBe("05:10");
    expect(day1Saved.sleep.eveningSleepMinutes).toBe(30);
    expect(day1Saved.sleep.eveningSleepStart).toBe("14:30");
    expect(day1Saved.sleep.eveningSleepEnd).toBe("15:00");

    // Day 2: entering wake_up_time 05:00 automatically calculates Day 2 nightSleep = 360 min (6h)
    const day2Saved = await repo.updateDailyActivity(user.id, {
      date: "2026-12-29",
      activityKey: "wake_up_time",
      actualTime: "05:00",
    });
    expect(day2Saved.previousDaySleepingTime).toBe("23:00");
    expect(day2Saved.sleep.nightSleepMinutes).toBe(360);

    // Updating Day 1's sleepingTime later to 22:30 automatically updates Day 2's night sleep to 390 min!
    await repo.updateDailySleep(user.id, {
      date: "2026-12-28",
      sleepingTime: "22:30",
    });
    const day2Refreshed = await repo.getDailyRecord(user.id, "2026-12-29");
    expect(day2Refreshed.sleep.nightSleepMinutes).toBe(390);

    // Manual override on Day 2 prevents auto recalculation until reset
    await repo.updateDailySleep(user.id, {
      date: "2026-12-29",
      nightSleepMinutes: 330,
      nightSleepManualOverride: true,
    });
    await repo.updateDailySleep(user.id, {
      date: "2026-12-28",
      sleepingTime: "23:30",
    });
    const day2Manual = await repo.getDailyRecord(user.id, "2026-12-29");
    expect(day2Manual.sleep.nightSleepMinutes).toBe(330);
    expect(day2Manual.sleep.nightSleepManualOverride).toBe(true);

    // Day 3: exact 6h total (315 night from 00:30->05:45 + 45 evening = 360m)
    await repo.updateDailySleep(user.id, {
      date: "2026-12-29",
      sleepingTime: "00:30",
    });
    await repo.saveDailyRecordBatch(user.id, {
      date: "2026-12-30",
      isSaved: true,
      activities: [
        { activityKey: "wake_up_time", completed: true, actualTime: "05:45" },
      ],
      sleep: {
        eveningSleepStart: "15:00",
        eveningSleepEnd: "15:45",
        nightSleepManualOverride: false,
      },
    });
    const day3 = await repo.getDailyRecord(user.id, "2026-12-30");
    expect(day3.sleep.nightSleepMinutes).toBe(315);
    expect(day3.sleep.eveningSleepMinutes).toBe(45);

    const records = await repo.getSleepAnalyticsRecords(user.id);
    const summary = computeSleepAnalytics({
      allRecords: records,
      startDate: "2026-12-28",
      endDate: "2026-12-30",
      todayDate: "2026-12-30",
    });

    expect(summary.loggedDaysCount).toBe(3);
    // Day 28: 30m (deficit), Day 29: 330m (deficit), Day 30: 360m (optimal)
    expect(summary.optimalDaysCount).toBe(1);
    expect(summary.deficitDaysCount).toBe(2);
    expect(summary.harmExcessDaysCount).toBe(0);
    // Bedtimes 23:30 (23.5h) & 00:30 (24.5h) -> circular average = 00:00!
    expect(summary.averageBedtime).toBe("00:00");
    // Wake times 05:00 (300m) & 05:45 (345m) -> 322.5m rounded = 323m = 05:23
    expect(summary.averageWakeTime).toBe("05:23");
  });
});

describe("Combined Maths Exam Option, Overall Study Analytics & Offline 3-4-7 Revision Flow", () => {
  const mathsDataFile = path.join(
    process.cwd(),
    "data",
    "study-hub-combined-test.json"
  );

  beforeEach(async () => {
    process.env.STUDY_HUB_DATA_FILE = mathsDataFile;
    await fs.rm(mathsDataFile, { force: true });
  });

  afterAll(async () => {
    delete process.env.STUDY_HUB_DATA_FILE;
    await fs.rm(mathsDataFile, { force: true });
  });

  it("keeps Pure/Applied Maths separate for entry while supporting Combined Maths exams and overall Study Analytics", async () => {
    const repo = new LocalStudyHubRepository();
    const user = await createSampleProfile(repo, "cm01");

    const workspace = await repo.getAcademicWorkspace(user.id);
    expect(workspace.subjects.map((s) => s.slug)).toEqual([
      "physics",
      "chemistry",
      "pure-mathematics",
      "applied-mathematics",
    ]);

    const examSubjects = await repo.listExamSubjects();
    expect(examSubjects.map((s) => s.slug)).toContain("combined-mathematics");
    const combinedSubj = examSubjects.find(
      (s) => s.slug === "combined-mathematics"
    )!;
    const pureSubj = workspace.subjects.find(
      (s) => s.slug === "pure-mathematics"
    )!;
    const appliedSubj = workspace.subjects.find(
      (s) => s.slug === "applied-mathematics"
    )!;
    const term1 = workspace.terms.find((t) => t.termNumber === 1)!;

    // Create Term Exam under Combined Mathematics
    const termExam = await repo.createExam(user.id, {
      name: "Term 1 Evaluation - Combined Maths",
      examDate: "2026-12-30",
      termId: term1.id,
      subjectId: combinedSubj.id,
      marksObtained: 84,
      totalMarks: 100,
    });
    expect(termExam.subjectId).toBe(combinedSubj.id);
    expect(termExam.percentage).toBe(84);

    // Dashboard resolves Combined Maths upcoming exam name accurately
    const snap = await repo.getDashboardSnapshot(user.id);
    const listedExam = snap.upcomingExams.find((e) => e.id === termExam.id);
    expect(listedExam?.subjectSlug).toBe("combined-mathematics");
    expect(listedExam?.subjectName).toBe("Combined Mathematics");

    // Record Pure & Applied study separately, verify Combined Maths overall equals Pure + Applied
    await repo.createStudySession(user.id, {
      clientSessionId: "cm-pure-1",
      termId: term1.id,
      subjectId: pureSubj.id,
      category: "theory",
      source: "timer",
      startedAt: "2026-12-30T01:00:00.000Z",
      endedAt: "2026-12-30T02:30:00.000Z",
      activeDurationSeconds: 5400, // 1.5h
    });
    await repo.createStudySession(user.id, {
      clientSessionId: "cm-applied-1",
      termId: term1.id,
      subjectId: appliedSubj.id,
      category: "mcq",
      source: "timer",
      startedAt: "2026-12-30T03:00:00.000Z",
      endedAt: "2026-12-30T04:00:00.000Z",
      activeDurationSeconds: 3600, // 1.0h
    });

    const sessions = await repo.listStudySessions(user.id);
    const byDate = aggregateStudyByDate({
      sessions,
      manualDailyEntries: [],
      subjects: workspace.subjects,
    });
    const range = computeDateRangeAnalytics({
      startDate: "2026-12-30",
      endDate: "2026-12-30",
      studyByDate: byDate,
    });
    expect(range.bySubject["pure-mathematics"]).toBe(1.5);
    expect(range.bySubject["applied-mathematics"]).toBe(1);
    expect(range.bySubject["combined-mathematics"]).toBe(2.5);
  });

  it("advances 3-4-7 revision stages (Day +3 -> Day +4 -> Day +7 -> Closed) offline too", async () => {
    const env = installMockBrowserEnvironment(true);
    cacheAuthState({
      pinEnabled: false,
      authorized: true,
      authenticated: true,
      profile: {
        id: "prof-347-offline",
        email: "rev@studyhub.test",
        fullName: "Revision Tester",
        address: "Colombo",
        phoneNo: "0771112233",
        zipCode: "00100",
        school: "Royal College",
        gender: "Male",
        dateOfBirth: "2008-01-01",
        nic: "200800100009",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });

    const seededTasks = {
      tasks: [
        {
          id: "rev-stage-1",
          termId: "t1",
          subjectId: "s1",
          chapterId: "ch-1",
          practiceCategoryId: null,
          revisionChapterId: "ch-1",
          revisionStage: 1,
          title: "3-4-7 Revision #1 (Day +3): Waves",
          description: "Stage 1",
          priority: "high",
          startDate: null,
          dueDate: toColomboDateString(),
          status: "not_started",
          completedAt: null,
          createdAt: "2026-12-27T00:00:00.000Z",
          updatedAt: "2026-12-27T00:00:00.000Z",
        },
      ],
      terms: [
        {
          id: "t1",
          academicYearId: "ay1",
          termNumber: 1,
          name: "Term 1",
          status: "active",
          startDate: "2026-12-01",
          completionDate: null,
          targetStartDate: null,
          targetEndDate: null,
          activatedAt: "2026-12-01T00:00:00.000Z",
        },
      ],
      subjects: [
        {
          id: "s1",
          slug: "physics",
          name: "Physics",
          colorHex: "#3b82f6",
          sortOrder: 1,
        },
      ],
      termSubjects: [{ id: "ts1", termId: "t1", subjectId: "s1" }],
      chapters: [
        {
          id: "ch-1",
          termSubjectId: "ts1",
          sectionKey: "main",
          unitId: null,
          parentChapterId: null,
          name: "Waves",
          learningStatus: "completed",
          completedDate: "2026-12-27",
          notes: "",
          targetDate: null,
          sortOrder: 1,
          categoryCompletions: {},
          createdAt: "2026-12-20T00:00:00.000Z",
          updatedAt: "2026-12-27T00:00:00.000Z",
        },
      ],
      practiceCategories: [],
    };

    const mockFetch = async (input: RequestInfo | URL): Promise<Response> => {
      if (String(input) === "/api/tasks") {
        return new Response(JSON.stringify(seededTasks), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    env.mockWindow.fetch = mockFetch as typeof window.fetch;
    globalThis.fetch = env.mockWindow.fetch;
    installOfflineFetchInterceptor({ forceReset: true });

    await window.fetch("/api/tasks");
    env.setOnline(false);

    // Complete Stage 1 offline -> Stage 1 moves to completed, Stage 2 (+4d) is created
    await window.fetch("/api/tasks/rev-stage-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed" }),
    });

    const after1 = (await (await window.fetch("/api/tasks")).json()) as typeof seededTasks;
    expect(after1.tasks.find((t) => t.id === "rev-stage-1")?.status).toBe("completed");
    const rev2 = after1.tasks.find((t) => t.revisionStage === 2);
    expect(rev2).toBeDefined();
    expect(rev2?.status).toBe("not_started");
    expect(rev2?.dueDate).toBe(addDaysToDateString(toColomboDateString(), 4));

    // Complete Stage 2 offline -> Stage 3 (+7d) is created
    await window.fetch(`/api/tasks/${rev2!.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed" }),
    });
    const after2 = (await (await window.fetch("/api/tasks")).json()) as typeof seededTasks;
    const rev3 = after2.tasks.find((t) => t.revisionStage === 3);
    expect(rev3).toBeDefined();
    expect(rev3?.dueDate).toBe(addDaysToDateString(toColomboDateString(), 7));

    // Complete Stage 3 offline -> Cycle closed (no Stage 4)
    await window.fetch(`/api/tasks/${rev3!.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed" }),
    });
    const after3 = (await (await window.fetch("/api/tasks")).json()) as typeof seededTasks;
    expect(after3.tasks).toHaveLength(3);
    expect(after3.tasks.every((t) => t.status === "completed")).toBe(true);
  });
});

describe("Unit Past Papers (20 Years) & Term Papers (3 Years) Progress Tracking", () => {
  const unitPaperDataFile = path.join(
    process.cwd(),
    "data",
    "study-hub-unit-papers-test.json"
  );

  beforeEach(async () => {
    process.env.STUDY_HUB_DATA_FILE = unitPaperDataFile;
    await fs.rm(unitPaperDataFile, { force: true });
  });

  afterAll(async () => {
    delete process.env.STUDY_HUB_DATA_FILE;
    await fs.rm(unitPaperDataFile, { force: true });
  });

  it("persists unit 20-year past papers and 3-year term papers and calculates term progress percentages accurately", async () => {
    const repo = new LocalStudyHubRepository();
    const user = await createSampleProfile(repo, "papers01");
    const ws = await repo.getAcademicWorkspace(user.id);
    const term1 = ws.terms.find((t) => t.termNumber === 1)!;
    const term2 = ws.terms.find((t) => t.termNumber === 2)!;
    const physics = ws.subjects.find((s) => s.slug === "physics")!;
    const ts1 = ws.termSubjects.find(
      (item) => item.termId === term1.id && item.subjectId === physics.id
    )!;

    // Without units, Term paper progress must stay 0%
    const initialDash = await repo.getDashboardSnapshot(user.id);
    const initialT1 = initialDash.terms.find((t) => t.id === term1.id)!;
    expect(initialT1.pastPaperProgressPercent).toBe(0);
    expect(initialT1.termPaperProgressPercent).toBe(0);

    const unit1 = await repo.createChapterUnit(user.id, {
      termSubjectId: ts1.id,
      sectionKey: "main",
      name: "Unit 01 — Mechanics",
    });

    // Save Past Paper rows (out of 20) & all 3 Term Paper rows (all 3 parts done => 100%)
    await repo.upsertUnitPaperEntries(user.id, [
      {
        unitId: unit1.id,
        paperType: "past_paper",
        rowIndex: 1,
        paperYear: "2024",
        mcqDone: true,
        mcqNumber: "1-50",
        mcqNote: "Scored 46/50",
        structureDone: true,
        essayDone: true,
        notes: "Revised Q7",
      },
      {
        unitId: unit1.id,
        paperType: "past_paper",
        rowIndex: 20,
        paperYear: "2005",
        mcqNumber: "1-40",
        mcqNote: "Need timed practice",
        structureDone: true,
        essayDone: false,
        notes: "Redo Essay Q3",
      },
      {
        unitId: unit1.id,
        paperType: "term_paper",
        rowIndex: 1,
        paperYear: "2025 T1",
        mcqDone: true,
        mcqNumber: "1-25",
        mcqNote: "Royal Term 1",
        structureDone: true,
        essayDone: true,
        notes: "Full paper completed",
      },
      {
        unitId: unit1.id,
        paperType: "term_paper",
        rowIndex: 2,
        paperYear: "2024 T1",
        mcqDone: true,
        mcqNumber: "1-25",
        structureDone: true,
        essayDone: true,
      },
      {
        unitId: unit1.id,
        paperType: "term_paper",
        rowIndex: 3,
        paperYear: "2023 T1",
        mcqDone: true,
        mcqNumber: "1-25",
        structureDone: true,
        essayDone: true,
      },
    ]);

    const wsUpdated = await repo.getAcademicWorkspace(user.id);
    expect(wsUpdated.unitPaperEntries).toHaveLength(5);

    // Past Papers: 5 completed parts out of (1 unit * 20 rows * 3 parts = 60) => Math.round(5/60 * 100) = 8%
    expect(
      calculateUnitsPaperProgress(
        [unit1.id],
        wsUpdated.unitPaperEntries,
        "past_paper"
      )
    ).toBe(8);
    // Term Papers: 9 completed parts out of (1 unit * 3 rows * 3 parts = 9) => 100%
    expect(
      calculateUnitsPaperProgress(
        [unit1.id],
        wsUpdated.unitPaperEntries,
        "term_paper"
      )
    ).toBe(100);

    const dash = await repo.getDashboardSnapshot(user.id);
    const t1Summary = dash.terms.find((t) => t.id === term1.id)!;
    const t2Summary = dash.terms.find((t) => t.id === term2.id)!;
    expect(t1Summary.pastPaperProgressPercent).toBe(8);
    expect(t1Summary.termPaperProgressPercent).toBe(100);
    expect(t2Summary.pastPaperProgressPercent).toBe(0);
    expect(t2Summary.termPaperProgressPercent).toBe(0);

    // Deleting unit cleans up unit paper entries
    await repo.deleteChapterUnit(user.id, unit1.id);
    const wsAfterDelete = await repo.getAcademicWorkspace(user.id);
    expect(wsAfterDelete.unitPaperEntries).toHaveLength(0);
  });

  it("analyzes individual Pure & Applied Maths, Combined Maths overall, and study time-of-day windows accurately", async () => {
    const repo = new LocalStudyHubRepository();
    const user = await createSampleProfile(repo, "analytics01");
    const ws = await repo.getAcademicWorkspace(user.id);
    const term1 = ws.terms.find((t) => t.termNumber === 1)!;
    const physics = ws.subjects.find((s) => s.slug === "physics")!;
    const pure = ws.subjects.find((s) => s.slug === "pure-mathematics")!;
    const applied = ws.subjects.find((s) => s.slug === "applied-mathematics")!;

    // Morning Colombo session (05:30–07:00 IST = 00:00–01:30 UTC) in Pure Maths + 10m pause
    await repo.createStudySession(user.id, {
      clientSessionId: "an-pure-1",
      termId: term1.id,
      subjectId: pure.id,
      category: "theory",
      source: "timer",
      startedAt: "2026-12-29T00:00:00.000Z",
      endedAt: "2026-12-29T01:40:00.000Z",
      activeDurationSeconds: 5400, // 1.5h
      pausedDurationSeconds: 600, // 10m
    });

    // Afternoon Colombo session (14:00–15:00 IST = 08:30–09:30 UTC) in Applied Maths
    await repo.createStudySession(user.id, {
      clientSessionId: "an-applied-1",
      termId: term1.id,
      subjectId: applied.id,
      category: "mcq",
      source: "timer",
      startedAt: "2026-12-30T08:30:00.000Z",
      endedAt: "2026-12-30T09:30:00.000Z",
      activeDurationSeconds: 3600, // 1.0h
      pausedDurationSeconds: 0,
    });

    // Manual daily tracker entry for Physics on Dec 30: 30m essay
    await repo.upsertDailyManualStudy(user.id, {
      date: "2026-12-30",
      subjectId: physics.id,
      category: "essay",
      durationMinutes: 30,
    });

    const sessions = await repo.listStudySessions(user.id);
    const manualDailyEntries = [
      {
        date: "2026-12-30",
        subjectId: physics.id,
        category: "essay" as const,
        durationMinutes: 30,
      },
    ];
    const studyByDate = aggregateStudyByDate({
      sessions,
      manualDailyEntries,
      subjects: ws.subjects,
    });

    const details = computeDetailedStudyAnalytics({
      startDate: "2026-12-29",
      endDate: "2026-12-30",
      todayDate: "2026-12-30",
      dailyTargetHours: 1.5,
      sessions,
      manualDailyEntries,
      subjects: ws.subjects,
      terms: ws.terms,
      chapters: ws.chapters,
      studyByDate,
    });

    expect(details.timerHours).toBe(2.5);
    expect(details.manualHours).toBe(0.5);
    expect(details.totalPausedMinutes).toBe(10);
    expect(details.currentStreakDays).toBe(2);
    expect(details.targetHitDaysCount).toBe(2); // 1.5h on Dec 29, 1.5h on Dec 30 >= 1.5h target

    const bySlug = new Map(details.subjectBreakdowns.map((b) => [b.slug, b]));
    expect(bySlug.get("pure-mathematics")?.totalHours).toBe(1.5);
    expect(bySlug.get("pure-mathematics")?.byCategory.theory).toBe(1.5);
    expect(bySlug.get("applied-mathematics")?.totalHours).toBe(1);
    expect(bySlug.get("applied-mathematics")?.byCategory.mcq).toBe(1);
    expect(bySlug.get("combined-mathematics")?.totalHours).toBe(2.5);
    expect(bySlug.get("combined-mathematics")?.byCategory.theory).toBe(1.5);
    expect(bySlug.get("combined-mathematics")?.byCategory.mcq).toBe(1);
    expect(bySlug.get("physics")?.manualHours).toBe(0.5);
    expect(bySlug.get("physics")?.byCategory.essay).toBe(0.5);

    const earlyBucket = details.timeOfDayBuckets.find(
      (b) => b.key === "early_morning"
    );
    const afternoonBucket = details.timeOfDayBuckets.find(
      (b) => b.key === "afternoon"
    );
    expect(earlyBucket?.hours).toBe(1.5);
    expect(afternoonBucket?.hours).toBe(1);
    expect(details.sessionLogs).toHaveLength(2);
    expect(details.sessionLogs[0].startClock).toBe("14:00");
    expect(details.sessionLogs[0].endClock).toBe("15:00");
  });
});

describe("Practice Category Customization, Subchapter Progress Rollup & Offline 3-4-7", () => {
  const dataFile = path.join(
    process.cwd(),
    "data",
    "test-practice-subchapters.json"
  );
  let repo: LocalStudyHubRepository;

  beforeEach(async () => {
    process.env.STUDY_HUB_DATA_FILE = dataFile;
    await fs.rm(dataFile, { force: true });
    repo = new LocalStudyHubRepository();
  });

  afterAll(async () => {
    await fs.rm(dataFile, { force: true });
    delete process.env.STUDY_HUB_DATA_FILE;
  });

  it("creates, renames, reorders, and deletes practice columns and rolls up subchapter progress without double-counting parent rows", async () => {
  const user = await createSampleProfile(repo, "terms-custom");

    const ws0 = await repo.getAcademicWorkspace(user.id);
    const term1 = ws0.terms.find((t) => t.termNumber === 1)!;
    const physics = ws0.subjects.find((s) => s.slug === "physics")!;
    const physTs = ws0.termSubjects.find(
      (ts) => ts.termId === term1.id && ts.subjectId === physics.id
    )!;

    // 1. Practice Category Create -> Rename -> Reorder -> Delete
    const customCol = await repo.createPracticeCategory(user.id, {
      termSubjectId: physTs.id,
      sectionKey: "main",
      name: "Summary Notes",
    });
    expect(customCol.name).toBe("Summary Notes");

    const renamed = await repo.updatePracticeCategory(user.id, customCol.id, {
      name: "Quick Notes",
    });
    expect(renamed.name).toBe("Quick Notes");

    const wsAfterRename = await repo.getAcademicWorkspace(user.id);
    const physCats = wsAfterRename.practiceCategories
      .filter((c) => c.termSubjectId === physTs.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    expect(physCats.some((c) => c.name === "Quick Notes")).toBe(true);

    const movedToFront = [
      customCol.id,
      ...physCats.filter((c) => c.id !== customCol.id).map((c) => c.id),
    ];
    await repo.reorderPracticeCategories(user.id, movedToFront);
    const wsReordered = await repo.getAcademicWorkspace(user.id);
    const physCatsReordered = wsReordered.practiceCategories
      .filter((c) => c.termSubjectId === physTs.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    expect(physCatsReordered[0].id).toBe(customCol.id);

    await repo.deletePracticeCategory(user.id, customCol.id);
    const wsAfterDelCat = await repo.getAcademicWorkspace(user.id);
    const remainingCats = wsAfterDelCat.practiceCategories.filter(
      (c) => c.termSubjectId === physTs.id
    );
    expect(remainingCats.some((c) => c.id === customCol.id)).toBe(false);

    // 2. Parent chapter with subchapters delegates progress to its subchapters (no parent practice checkboxes needed)
    const unit = await repo.createChapterUnit(user.id, {
      termSubjectId: physTs.id,
      sectionKey: "main",
      name: "Unit 01 — Mechanics",
    });
    const parentCh = await repo.createChapter(user.id, {
      termSubjectId: physTs.id,
      sectionKey: "main",
      unitId: unit.id,
      name: "Kinematics",
    });
    const subA = await repo.createChapter(user.id, {
      termSubjectId: physTs.id,
      sectionKey: "main",
      unitId: unit.id,
      parentChapterId: parentCh.id,
      name: "1D Motion",
    });
    const subB = await repo.createChapter(user.id, {
      termSubjectId: physTs.id,
      sectionKey: "main",
      unitId: unit.id,
      parentChapterId: parentCh.id,
      name: "Projectile Motion",
    });

    const fullChecked: Record<string, boolean> = {};
    for (const c of remainingCats) {
      fullChecked[c.id] = true;
    }
    await repo.updateChapter(user.id, subA.id, {
      categoryCompletionsPatch: fullChecked,
    });

    const wsSub = await repo.getAcademicWorkspace(user.id);
    const unitPool = wsSub.chapters.filter((c) => c.unitId === unit.id);
    const parentFromWs = unitPool.find((c) => c.id === parentCh.id)!;

    // subA is 100%, subB is 0% -> parent & unit progress both equal 50% even though parentCh has no practice ticks!
    expect(
      calculateChapterOrParentProgress(
        parentFromWs,
        unitPool,
        remainingCats,
        wsSub.tasks
      )
    ).toBe(50);
    expect(
      calculateChaptersGroupProgress(unitPool, remainingCats, wsSub.tasks)
    ).toBe(50);

    // Tick all columns on subB -> 100% on parent & unit
    await repo.updateChapter(user.id, subB.id, {
      categoryCompletionsPatch: fullChecked,
    });
    const wsSubFull = await repo.getAcademicWorkspace(user.id);
    const unitPoolFull = wsSubFull.chapters.filter((c) => c.unitId === unit.id);
    expect(
      calculateChaptersGroupProgress(
        unitPoolFull,
        remainingCats,
        wsSubFull.tasks
      )
    ).toBe(100);
  });

  it("handles offline practice column reordering and real-time 3-4-7 progression cleanly", async () => {
    const env = installMockBrowserEnvironment(true);
    const profileId = "offline-term-347-profile";
    cacheAuthState({
      pinEnabled: false,
      authorized: true,
      authenticated: true,
      profile: {
        id: profileId,
        email: "offline347@studyhub.test",
        fullName: "Offline 347 User",
        address: "Colombo",
        phoneNo: "0771112222",
        zipCode: "00100",
        school: "Ananda College",
        gender: "Male",
        dateOfBirth: "2008-05-05",
        nic: "200805500001",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });

    const cat1: PracticeCategoryRecord = {
      id: "cat-1",
      termSubjectId: "ts-1",
      sectionKey: "main",
      name: "Theory",
      slug: "theory",
      sortOrder: 1,
    };
    const cat2: PracticeCategoryRecord = {
      id: "cat-2",
      termSubjectId: "ts-1",
      sectionKey: "main",
      name: "Past Papers",
      slug: "past-papers",
      sortOrder: 2,
    };
    const ch: ChapterRecord = {
      id: "ch-1",
      termSubjectId: "ts-1",
      sectionKey: "main",
      unitId: null,
      parentChapterId: null,
      name: "Wave Optics",
      learningStatus: "not_started",
      completedDate: null,
      notes: "",
      targetDate: null,
      sortOrder: 1,
      categoryCompletions: {},
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    };
    const initialAcad = {
      subjects: [],
      terms: [
        {
          id: "term-1",
          academicYearId: "ay-1",
          termNumber: 1,
          name: "Term 1",
          status: "not_started",
          activatedAt: null,
          startDate: null,
          completionDate: null,
          targetStartDate: null,
          targetEndDate: null,
          sortOrder: 1,
        },
      ],
      termSubjects: [
        { id: "ts-1", termId: "term-1", subjectId: "subj-phys" },
      ],
      practiceCategories: [cat1, cat2],
      chapterUnits: [],
      unitPaperEntries: [],
      chapters: [ch],
      tasks: [],
      studySessions: [],
    };

    const mockFetch = async (input: RequestInfo | URL): Promise<Response> => {
      const url = String(input);
      if (url === "/api/academics") {
        return new Response(JSON.stringify(initialAcad), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    };

    env.mockWindow.fetch = mockFetch as typeof window.fetch;
    globalThis.fetch = env.mockWindow.fetch;
    installOfflineFetchInterceptor({ forceReset: true });

    // Seed cache online, then mutate offline
    await window.fetch("/api/academics");
    env.setOnline(false);

    const reorderRes = await window.fetch("/api/practice-categories", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderedIds: ["cat-2", "cat-1"] }),
    });
    expect(reorderRes.status).toBe(200);

    // Complete chapter -> Revision #1 (+3d)
    await window.fetch("/api/chapters/ch-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        learningStatus: "completed",
        completedDate: "2026-12-01",
      }),
    });

    let cached = readCachedApiResponse<AcademicWorkspaceData>(
      "/api/academics",
      profileId
    )!;
    expect(
      cached.practiceCategories.find((c) => c.id === "cat-2")?.sortOrder
    ).toBe(1);
    const rev1 = cached.tasks.find(
      (t) => t.revisionChapterId === "ch-1" && t.revisionStage === 1
    )!;
    expect(rev1).toBeDefined();
    expect(rev1.dueDate).toBe("2026-12-04");

    // Complete Revision #1 -> moves to completed history & generates Revision #2 (+4d)
    await window.fetch(`/api/tasks/${rev1.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed" }),
    });
    cached = readCachedApiResponse<AcademicWorkspaceData>(
      "/api/academics",
      profileId
    )!;
    const rev2 = cached.tasks.find(
      (t) => t.revisionChapterId === "ch-1" && t.revisionStage === 2
    )!;
    expect(rev2).toBeDefined();
    expect(rev2.status).toBe("not_started");

    // Complete Revision #2 -> moves to completed history & generates Revision #3 (+7d)
    await window.fetch(`/api/tasks/${rev2.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed" }),
    });
    cached = readCachedApiResponse<AcademicWorkspaceData>(
      "/api/academics",
      profileId
    )!;
    const rev3 = cached.tasks.find(
      (t) => t.revisionChapterId === "ch-1" && t.revisionStage === 3
    )!;
    expect(rev3).toBeDefined();

    // Complete Revision #3 -> all 3 revisions now reside in completed history, 0 active left
    await window.fetch(`/api/tasks/${rev3.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "completed" }),
    });
    cached = readCachedApiResponse<AcademicWorkspaceData>(
      "/api/academics",
      profileId
    )!;
    expect(cached.tasks.filter((t) => t.status !== "completed")).toHaveLength(
      0
    );
    expect(cached.tasks.filter((t) => t.status === "completed")).toHaveLength(
      3
    );
  });
});

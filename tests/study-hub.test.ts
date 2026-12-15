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
  addDaysToDateString,
  COLOMBO_UTC_OFFSET_MS,
  TARGET_EXAM_TIMESTAMP_MS,
  getCountdownToTarget,
  getWeekDatesMondayFirst,
  splitSessionByColomboDate,
  toColomboDateString,
} from "@/lib/date/colombo";
import { computeElapsedActiveSeconds } from "@/lib/timer/elapsed";
import { LocalStudyHubRepository } from "@/lib/db/local-store";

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
    const state = {
      clientSessionId: "sess-1",
      status: "running" as const,
      startedAtMs: start,
      pausedAtMs: null,
      accumulatedPausedMs: 120_000,
      termId: "t1",
      subjectId: "s1",
      chapterId: "",
      taskId: "",
      category: "theory" as const,
      notes: "",
    };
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

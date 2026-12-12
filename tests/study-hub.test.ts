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
});

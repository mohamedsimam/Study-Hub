import type { SleepAnalyticsDayInput } from "@/lib/sleep/calculations";
import type {
  ChapterLearningStatus,
  ChapterRecord,
  ChapterUnitRecord,
  CreateProfileInput,
  DailyRecordBundle,
  DashboardSnapshot,
  ExamRecord,
  NotificationPreferencesRecord,
  PracticeCategoryRecord,
  PushSubscriptionRecord,
  RevisionStage,
  RoutineActivityTemplate,
  SectionKey,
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

export interface AcademicWorkspaceData {
  subjects: SubjectRecord[];
  terms: TermRecord[];
  termSubjects: TermSubjectRecord[];
  practiceCategories: PracticeCategoryRecord[];
  chapterUnits: ChapterUnitRecord[];
  unitPaperEntries: UnitPaperEntryRecord[];
  chapters: ChapterRecord[];
  tasks: TaskRecord[];
  studySessions: StudySessionRecord[];
}

export interface DailyBatchUpdateInput {
  date: string;
  activities?: Array<{
    activityKey: string;
    completed?: boolean;
    actualTime?: string;
  }>;
  manualStudy?: Array<{
    subjectId: string;
    category: StudyCategory;
    durationMinutes: number;
  }>;
  sleep?: {
    eveningSleepMinutes?: number;
    nightSleepMinutes?: number;
    sleepingTime?: string;
    eveningSleepStart?: string;
    eveningSleepEnd?: string;
    nightSleepManualOverride?: boolean;
  };
  isSaved?: boolean;
  notes?: string;
}

export interface StudyHubRepository {
  readonly mode: "supabase" | "local";

  // Profiles & Authentication
  signupProfile(input: CreateProfileInput): Promise<UserProfile>;
  authenticateProfile(
    email: string,
    password: string
  ): Promise<UserProfile | null>;
  getProfileById(profileId: string): Promise<UserProfile | null>;
  updateProfile(
    profileId: string,
    patch: UpdateProfileInput
  ): Promise<UserProfile>;

  // Subjects & Dashboard & Academic Workspace
  listSubjects(): Promise<SubjectRecord[]>;
  listExamSubjects(): Promise<SubjectRecord[]>;
  getDashboardSnapshot(profileId: string): Promise<DashboardSnapshot>;
  getAcademicWorkspace(profileId: string): Promise<AcademicWorkspaceData>;

  // Terms
  updateTerm(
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
  ): Promise<TermRecord>;

  // Practice Categories
  createPracticeCategory(
    profileId: string,
    input: {
      termSubjectId: string;
      sectionKey?: SectionKey;
      name: string;
    }
  ): Promise<PracticeCategoryRecord>;
  updatePracticeCategory(
    profileId: string,
    id: string,
    patch: { name?: string; sortOrder?: number }
  ): Promise<PracticeCategoryRecord>;
  reorderPracticeCategories(
    profileId: string,
    orderedIds: string[]
  ): Promise<void>;
  deletePracticeCategory(profileId: string, id: string): Promise<void>;

  // Chapter Units (TermSubject -> Unit -> Chapter -> Subchapter)
  createChapterUnit(
    profileId: string,
    input: {
      termSubjectId: string;
      sectionKey?: SectionKey;
      name: string;
      notes?: string;
    }
  ): Promise<ChapterUnitRecord>;
  updateChapterUnit(
    profileId: string,
    id: string,
    patch: { name?: string; notes?: string; sortOrder?: number }
  ): Promise<ChapterUnitRecord>;
  reorderChapterUnits(profileId: string, orderedIds: string[]): Promise<void>;
  deleteChapterUnit(profileId: string, id: string): Promise<void>;
  upsertUnitPaperEntries(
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
  ): Promise<UnitPaperEntryRecord[]>;

  // Chapters & Subchapters
  createChapter(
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
  ): Promise<ChapterRecord>;
  updateChapter(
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
  ): Promise<ChapterRecord>;
  reorderChapters(profileId: string, orderedIds: string[]): Promise<void>;
  deleteChapter(profileId: string, id: string): Promise<void>;

  // Tasks
  listTasks(profileId: string): Promise<TaskRecord[]>;
  createTask(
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
  ): Promise<TaskRecord>;
  updateTask(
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
  ): Promise<TaskRecord>;
  deleteTask(profileId: string, id: string): Promise<void>;

  // Timetable
  listTimetable(profileId: string): Promise<TimetableSessionRecord[]>;
  createTimetableSlot(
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
  ): Promise<TimetableSessionRecord>;
  updateTimetableSlot(
    profileId: string,
    id: string,
    patch: Partial<Omit<TimetableSessionRecord, "id">>
  ): Promise<TimetableSessionRecord>;
  deleteTimetableSlot(profileId: string, id: string): Promise<void>;
  resetTimetableToDefaults(profileId: string): Promise<TimetableSessionRecord[]>;

  // Daily Records & Weekly Tracker
  getDailyRecord(profileId: string, date: string): Promise<DailyRecordBundle>;
  getWeeklyRecords(
    profileId: string,
    dates: string[]
  ): Promise<DailyRecordBundle[]>;
  updateDailyActivity(
    profileId: string,
    input: {
      date: string;
      activityKey: string;
      completed?: boolean;
      actualTime?: string;
      durationMinutes?: number | null;
      notes?: string;
    }
  ): Promise<DailyRecordBundle>;
  upsertDailyManualStudy(
    profileId: string,
    input: {
      date: string;
      subjectId: string;
      category: StudyCategory;
      durationMinutes: number;
      notes?: string;
    }
  ): Promise<DailyRecordBundle>;
  updateDailySleep(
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
  ): Promise<DailyRecordBundle>;
  updateDailyNotes(
    profileId: string,
    date: string,
    notes: string
  ): Promise<DailyRecordBundle>;
  saveDailyRecordBatch(
    profileId: string,
    input: DailyBatchUpdateInput
  ): Promise<DailyRecordBundle>;
  getSleepAnalyticsRecords(profileId: string): Promise<SleepAnalyticsDayInput[]>;

  // Study Sessions (Timer & History)
  listStudySessions(profileId: string): Promise<StudySessionRecord[]>;
  createStudySession(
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
  ): Promise<StudySessionRecord>;
  updateStudySession(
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
  ): Promise<StudySessionRecord>;
  deleteStudySession(profileId: string, id: string): Promise<void>;

  // Exams
  listExams(profileId: string): Promise<ExamRecord[]>;
  createExam(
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
  ): Promise<ExamRecord>;
  updateExam(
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
  ): Promise<ExamRecord>;
  deleteExam(profileId: string, id: string): Promise<void>;

  // Notifications & Push
  getNotificationPreferences(
    profileId: string
  ): Promise<NotificationPreferencesRecord>;
  updateNotificationPreferences(
    profileId: string,
    patch: Partial<Omit<NotificationPreferencesRecord, "id">>
  ): Promise<NotificationPreferencesRecord>;
  listPushSubscriptions(profileId: string): Promise<PushSubscriptionRecord[]>;
  savePushSubscription(
    profileId: string,
    input: {
      endpoint: string;
      p256dh: string;
      auth: string;
      userAgent?: string;
    }
  ): Promise<PushSubscriptionRecord>;
  deletePushSubscription(profileId: string, endpoint: string): Promise<void>;

  // Settings & Export
  getUserSettings(profileId: string): Promise<UserSettingsRecord>;
  updateUserSettings(
    profileId: string,
    patch: {
      theme?: "dark" | "light";
      timezone?: string;
      dailyStudyTargetMinutes?: number;
      routineActivities?: RoutineActivityTemplate[];
    }
  ): Promise<UserSettingsRecord>;
  exportAllData(profileId: string): Promise<Record<string, unknown>>;
}

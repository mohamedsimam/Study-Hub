import type {
  ChapterLearningStatus,
  ChapterRecord,
  DailyRecordBundle,
  DashboardSnapshot,
  ExamRecord,
  NotificationPreferencesRecord,
  PracticeCategoryRecord,
  PushSubscriptionRecord,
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
  UserSettingsRecord,
} from "@/types";

export interface AcademicWorkspaceData {
  subjects: SubjectRecord[];
  terms: TermRecord[];
  termSubjects: TermSubjectRecord[];
  practiceCategories: PracticeCategoryRecord[];
  chapters: ChapterRecord[];
  tasks: TaskRecord[];
  studySessions: StudySessionRecord[];
}

export interface StudyHubRepository {
  readonly mode: "supabase" | "local";

  getDashboardSnapshot(): Promise<DashboardSnapshot>;
  getAcademicWorkspace(): Promise<AcademicWorkspaceData>;

  // Terms
  updateTerm(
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
  createPracticeCategory(input: {
    termSubjectId: string;
    sectionKey: SectionKey;
    name: string;
  }): Promise<PracticeCategoryRecord>;
  updatePracticeCategory(
    id: string,
    patch: { name?: string; sortOrder?: number }
  ): Promise<PracticeCategoryRecord>;
  deletePracticeCategory(id: string): Promise<void>;

  // Chapters
  createChapter(input: {
    termSubjectId: string;
    sectionKey: SectionKey;
    name: string;
    notes?: string;
    targetDate?: string | null;
  }): Promise<ChapterRecord>;
  updateChapter(
    id: string,
    patch: {
      name?: string;
      learningStatus?: ChapterLearningStatus;
      notes?: string;
      targetDate?: string | null;
      sortOrder?: number;
      categoryCompletions?: Record<string, boolean>;
    }
  ): Promise<ChapterRecord>;
  reorderChapters(orderedIds: string[]): Promise<void>;
  deleteChapter(id: string): Promise<void>;

  // Tasks
  listTasks(): Promise<TaskRecord[]>;
  createTask(input: {
    termId: string;
    subjectId: string;
    chapterId?: string | null;
    practiceCategoryId?: string | null;
    title: string;
    description?: string;
    priority?: TaskPriority;
    dueDate?: string | null;
    status?: TaskStatus;
  }): Promise<TaskRecord>;
  updateTask(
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
  ): Promise<TaskRecord>;
  deleteTask(id: string): Promise<void>;

  // Timetable
  listTimetable(): Promise<TimetableSessionRecord[]>;
  createTimetableSlot(input: {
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
  }): Promise<TimetableSessionRecord>;
  updateTimetableSlot(
    id: string,
    patch: Partial<Omit<TimetableSessionRecord, "id">>
  ): Promise<TimetableSessionRecord>;
  deleteTimetableSlot(id: string): Promise<void>;
  resetTimetableToDefaults(): Promise<TimetableSessionRecord[]>;

  // Daily Records & Weekly Tracker
  getDailyRecord(date: string): Promise<DailyRecordBundle>;
  getWeeklyRecords(dates: string[]): Promise<DailyRecordBundle[]>;
  updateDailyActivity(input: {
    date: string;
    activityKey: string;
    completed?: boolean;
    actualTime?: string;
    durationMinutes?: number | null;
    notes?: string;
  }): Promise<DailyRecordBundle>;
  upsertDailyManualStudy(input: {
    date: string;
    subjectId: string;
    category: StudyCategory;
    durationMinutes: number;
    notes?: string;
  }): Promise<DailyRecordBundle>;
  updateDailySleep(input: {
    date: string;
    eveningSleepMinutes?: number;
    nightSleepMinutes?: number;
    sleepingTime?: string;
    notes?: string;
  }): Promise<DailyRecordBundle>;
  updateDailyNotes(date: string, notes: string): Promise<DailyRecordBundle>;

  // Study Sessions (Timer & History)
  listStudySessions(): Promise<StudySessionRecord[]>;
  createStudySession(input: {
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
  }): Promise<StudySessionRecord>;
  updateStudySession(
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
  deleteStudySession(id: string): Promise<void>;

  // Exams
  listExams(): Promise<ExamRecord[]>;
  createExam(input: {
    name: string;
    examDate: string;
    termId: string;
    subjectId: string;
    marksObtained: number;
    totalMarks: number;
    notes?: string;
  }): Promise<ExamRecord>;
  updateExam(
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
  deleteExam(id: string): Promise<void>;

  // Notifications & Push
  getNotificationPreferences(): Promise<NotificationPreferencesRecord>;
  updateNotificationPreferences(
    patch: Partial<Omit<NotificationPreferencesRecord, "id">>
  ): Promise<NotificationPreferencesRecord>;
  listPushSubscriptions(): Promise<PushSubscriptionRecord[]>;
  savePushSubscription(input: {
    endpoint: string;
    p256dh: string;
    auth: string;
    userAgent?: string;
  }): Promise<PushSubscriptionRecord>;
  deletePushSubscription(endpoint: string): Promise<void>;

  // Settings & Export
  getUserSettings(): Promise<UserSettingsRecord>;
  updateUserSettings(patch: {
    theme?: "dark" | "light";
    timezone?: string;
    dailyStudyTargetMinutes?: number;
    routineActivities?: RoutineActivityTemplate[];
  }): Promise<UserSettingsRecord>;
  exportAllData(): Promise<Record<string, unknown>>;
}


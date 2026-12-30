import type { SubjectSlug } from "@/lib/constants/subjects";

export type TermStatus = "not_started" | "active" | "completed";
export type TaskStatus = "not_started" | "in_progress" | "completed";
export type TaskPriority = "low" | "medium" | "high" | "urgent";
export type StudyCategory = "mcq" | "structure" | "essay" | "theory";
export type SectionKey = "main" | "pure-mathematics" | "applied-mathematics";
export type ChapterLearningStatus = "not_started" | "in_progress" | "completed";
export type RevisionStage = 1 | 2 | 3;
export type UnitPaperType = "past_paper" | "term_paper";
export type TimetableActivityType =
  | "study"
  | "school"
  | "classes"
  | "personal"
  | "available"
  | "past_papers"
  | "other";

export interface SubjectRecord {
  id: string;
  slug: SubjectSlug;
  name: string;
  colorHex: string;
  sortOrder: number;
}

export interface TermRecord {
  id: string;
  academicYearId: string;
  termNumber: number;
  name: string;
  status: TermStatus;
  startDate: string | null;
  completionDate: string | null;
  targetStartDate: string | null;
  targetEndDate: string | null;
  activatedAt: string | null;
}

export interface TermSubjectRecord {
  id: string;
  termId: string;
  subjectId: string;
}

export interface PracticeCategoryRecord {
  id: string;
  termSubjectId: string;
  sectionKey: SectionKey;
  name: string;
  slug: string;
  sortOrder: number;
}

export interface ChapterUnitRecord {
  id: string;
  termSubjectId: string;
  sectionKey: SectionKey;
  name: string;
  notes: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface UnitPaperEntryRecord {
  id: string;
  unitId: string;
  paperType: UnitPaperType;
  rowIndex: number; // 1..20 for past_paper, 1..3 for term_paper
  paperYear: string;
  mcqDone: boolean;
  mcqNumber: string;
  mcqNote: string;
  structureDone: boolean;
  essayDone: boolean;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChapterRecord {
  id: string;
  termSubjectId: string;
  sectionKey: SectionKey;
  unitId: string | null;
  parentChapterId: string | null;
  name: string;
  learningStatus: ChapterLearningStatus;
  completedDate: string | null;
  notes: string;
  targetDate: string | null;
  sortOrder: number;
  categoryCompletions: Record<string, boolean>;
  createdAt: string;
  updatedAt: string;
}

export interface TaskRecord {
  id: string;
  termId: string;
  subjectId: string;
  chapterId: string | null;
  practiceCategoryId: string | null;
  revisionChapterId: string | null;
  revisionStage: RevisionStage | null;
  title: string;
  description: string;
  priority: TaskPriority;
  startDate: string | null;
  dueDate: string | null;
  status: TaskStatus;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TimetableSessionRecord {
  id: string;
  dayOfWeek: number; // 0 = Monday .. 6 = Sunday
  title: string;
  activityType: TimetableActivityType;
  isStudySlot: boolean;
  isRecurring: boolean;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  termId: string | null;
  subjectId: string | null;
  chapterId: string | null;
  notes: string;
}

export interface StudySessionRecord {
  id: string;
  clientSessionId: string | null;
  termId: string;
  subjectId: string;
  chapterId: string | null;
  taskId: string | null;
  category: StudyCategory;
  source: "timer" | "manual";
  startedAt: string;
  endedAt: string;
  activeDurationSeconds: number;
  pausedDurationSeconds: number;
  notes: string;
  createdAt: string;
}

export interface RoutineActivityTemplate {
  key: string;
  label: string;
  isTimeEntry: boolean;
  sortOrder: number;
}

export interface DailyActivityEntryRecord {
  id: string;
  dailyRecordId: string;
  activityKey: string;
  activityLabel: string;
  sortOrder: number;
  isTimeEntry: boolean;
  completed: boolean;
  actualTime: string;
  durationMinutes: number | null;
  notes: string;
}

export interface DailyStudyEntryRecord {
  id: string;
  dailyRecordId: string;
  subjectId: string;
  category: StudyCategory;
  durationMinutes: number;
  notes: string;
}

export interface SleepRecord {
  id: string;
  dailyRecordId: string;
  eveningSleepMinutes: number;
  nightSleepMinutes: number;
  sleepingTime: string;
  eveningSleepStart?: string;
  eveningSleepEnd?: string;
  nightSleepManualOverride?: boolean;
  notes: string;
}

export interface DailyRecordBundle {
  id: string;
  recordDate: string;
  notes: string;
  isSaved?: boolean;
  previousDaySleepingTime?: string;
  activities: DailyActivityEntryRecord[];
  manualStudyEntries: DailyStudyEntryRecord[];
  timerSecondsBySubjectCategory: Record<string, Record<StudyCategory, number>>;
  sleep: SleepRecord;
}

export interface ExamRecord {
  id: string;
  name: string;
  examDate: string;
  termId: string;
  subjectId: string;
  notes: string;
  marksObtained: number;
  totalMarks: number;
  percentage: number;
  createdAt: string;
  updatedAt: string;
}

export interface NotificationPreferencesRecord {
  id: string;
  timetableReminders: boolean;
  studySessionReminders: boolean;
  pendingTaskReminders: boolean;
  overdueTaskNotifications: boolean;
  examReminders: boolean;
  reminderLeadMinutes: number;
}

export interface PushSubscriptionRecord {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string;
  createdAt: string;
}

export interface UserSettingsRecord {
  id: string;
  theme: "dark" | "light";
  timezone: string;
  dailyStudyTargetMinutes: number;
  routineActivities: RoutineActivityTemplate[];
}

export interface TermSummary {
  id: string;
  termNumber: number;
  name: string;
  status: TermStatus;
  startDate: string | null;
  completionDate: string | null;
  targetStartDate: string | null;
  targetEndDate: string | null;
  activatedAt: string | null;
  progressPercent: number;
  pastPaperProgressPercent: number;
  termPaperProgressPercent: number;
  chapterCount: number;
  totalTasks: number;
  completedTasks: number;
  pendingTasks: number;
  overdueTasks: number;
  studyHours: number;
}

export interface EnrichedTask extends TaskRecord {
  termName: string;
  termNumber: number;
  subjectSlug: SubjectSlug;
  subjectName: string;
  chapterName: string | null;
  practiceCategoryName: string | null;
  isOverdue: boolean;
}

export interface TimetableSlotSummary {
  id: string;
  title: string;
  startTime: string;
  endTime: string;
  activityType: TimetableActivityType;
  isStudySlot: boolean;
  subjectName: string | null;
  chapterName: string | null;
}

export type Gender = "Male" | "Female";

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  address: string;
  phoneNo: string;
  zipCode: string;
  school: string;
  gender: Gender;
  dateOfBirth: string | null;
  nic: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProfileInput {
  email: string;
  password: string;
  fullName: string;
  address: string;
  phoneNo: string;
  zipCode: string;
  school: string;
  gender: Gender;
  dateOfBirth?: string | null;
  nic: string;
}

export interface UpdateProfileInput {
  fullName?: string;
  address?: string;
  phoneNo?: string;
  zipCode?: string;
  school?: string;
  gender?: Gender;
  dateOfBirth?: string | null;
  nic?: string;
}

export interface DashboardSnapshot {
  storageMode: "supabase" | "local";
  todayDate: string;
  todayStudySeconds: number;
  todayTimerSeconds: number;
  todayManualSeconds: number;
  dailyTargetMinutes: number;
  completedSessionsToday: number;
  subjectSecondsToday: Record<SubjectSlug, number>;
  currentSlot: TimetableSlotSummary | null;
  nextSlot: TimetableSlotSummary | null;
  tasks: EnrichedTask[];
  terms: TermSummary[];
  upcomingExams: Array<{
    id: string;
    name: string;
    examDate: string;
    subjectName: string;
    subjectSlug: SubjectSlug;
  }>;
}

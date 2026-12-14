import type {
  RoutineActivityTemplate,
  TimetableActivityType,
} from "@/types";
import { isMathsSubjectSlug, type ActiveSubjectSlug } from "@/lib/constants/subjects";

export const DEFAULT_DAILY_STUDY_TARGET_MINUTES = 360; // 6 hours default

export const DEFAULT_ROUTINE_ACTIVITIES: RoutineActivityTemplate[] = [
  { key: "wake_up_time", label: "Wake-up time", isTimeEntry: true, sortOrder: 1 },
  { key: "mahsoorath_morning", label: "Mahsoorath morning", isTimeEntry: false, sortOrder: 2 },
  { key: "thahajjud", label: "Thahajjud", isTimeEntry: false, sortOrder: 3 },
  { key: "subah", label: "Subah", isTimeEntry: false, sortOrder: 4 },
  { key: "luha", label: "Luha", isTimeEntry: false, sortOrder: 5 },
  { key: "luhar", label: "Luhar", isTimeEntry: false, sortOrder: 6 },
  { key: "asar", label: "Asar", isTimeEntry: false, sortOrder: 7 },
  { key: "maghrib", label: "Maghrib", isTimeEntry: false, sortOrder: 8 },
  { key: "isha", label: "Isha", isTimeEntry: false, sortOrder: 9 },
  { key: "sunnath", label: "Sunnath", isTimeEntry: false, sortOrder: 10 },
  { key: "al_quran", label: "Al Quran", isTimeEntry: false, sortOrder: 11 },
  { key: "mahsoorath_evening", label: "Mahsoorath evening", isTimeEntry: false, sortOrder: 12 },
];

export const DEFAULT_PRACTICE_CATEGORIES = [
  { slug: "theory", name: "Theory", sortOrder: 1 },
  { slug: "teacher-questions", name: "Teacher Questions", sortOrder: 2 },
  { slug: "past-papers", name: "Past Papers", sortOrder: 3 },
  { slug: "term-papers", name: "Term Papers", sortOrder: 4 },
  { slug: "mcq-practice", name: "MCQ Practice", sortOrder: 5 },
] as const;

export function getDefaultPracticeCategoriesForSubject(slug: string) {
  const isMaths = isMathsSubjectSlug(slug);
  return [
    { slug: "theory", name: "Theory", sortOrder: 1 },
    { slug: "teacher-questions", name: "Teacher Questions", sortOrder: 2 },
    { slug: "past-papers", name: "Past Papers", sortOrder: 3 },
    { slug: "term-papers", name: "Term Papers", sortOrder: 4 },
    {
      slug: isMaths ? "sirs-practice-q" : "mcq-practice",
      name: isMaths ? "Sir's Practice Q" : "MCQ Practice",
      sortOrder: 5,
    },
  ];
}

export const DEFAULT_SUBJECTS: Array<{
  slug: ActiveSubjectSlug;
  name: string;
  colorHex: string;
  sortOrder: number;
}> = [
  { slug: "physics", name: "Physics", colorHex: "#3b82f6", sortOrder: 1 },
  { slug: "chemistry", name: "Chemistry", colorHex: "#10b981", sortOrder: 2 },
  {
    slug: "pure-mathematics",
    name: "Pure Mathematics",
    colorHex: "#8b5cf6",
    sortOrder: 3,
  },
  {
    slug: "applied-mathematics",
    name: "Applied Mathematics",
    colorHex: "#ec4899",
    sortOrder: 4,
  },
];

export interface PreloadedTimetableTemplate {
  dayOfWeek: number;
  title: string;
  activityType: TimetableActivityType;
  isStudySlot: boolean;
  startTime: string;
  endTime: string;
}

const WEEKDAY_SLOTS: Omit<PreloadedTimetableTemplate, "dayOfWeek">[] = [
  {
    title: "Morning Study",
    activityType: "study",
    isStudySlot: true,
    startTime: "05:00",
    endTime: "06:30",
  },
  {
    title: "School",
    activityType: "school",
    isStudySlot: false,
    startTime: "07:00",
    endTime: "14:00",
  },
  {
    title: "Personal Time",
    activityType: "personal",
    isStudySlot: false,
    startTime: "14:00",
    endTime: "16:00",
  },
  {
    title: "Classes",
    activityType: "classes",
    isStudySlot: false,
    startTime: "16:00",
    endTime: "20:30",
  },
  {
    title: "Night Study",
    activityType: "study",
    isStudySlot: true,
    startTime: "22:00",
    endTime: "00:30",
  },
];

const WEEKEND_SLOTS: Omit<PreloadedTimetableTemplate, "dayOfWeek">[] = [
  {
    title: "Classes / Past Papers",
    activityType: "past_papers",
    isStudySlot: true,
    startTime: "09:00",
    endTime: "11:00",
  },
  {
    title: "Available Time",
    activityType: "available",
    isStudySlot: false,
    startTime: "11:00",
    endTime: "14:00",
  },
  {
    title: "Classes",
    activityType: "classes",
    isStudySlot: false,
    startTime: "14:00",
    endTime: "20:30",
  },
];

export const PRELOADED_TIMETABLE: PreloadedTimetableTemplate[] = [
  ...[0, 1, 2, 3, 4].flatMap((dayOfWeek) =>
    WEEKDAY_SLOTS.map((slot) => ({ ...slot, dayOfWeek }))
  ),
  ...[5, 6].flatMap((dayOfWeek) =>
    WEEKEND_SLOTS.map((slot) => ({ ...slot, dayOfWeek }))
  ),
];

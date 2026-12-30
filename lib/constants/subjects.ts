export type SubjectSlug =
  | "physics"
  | "chemistry"
  | "pure-mathematics"
  | "applied-mathematics"
  | "combined-mathematics";

export type ActiveSubjectSlug =
  | "physics"
  | "chemistry"
  | "pure-mathematics"
  | "applied-mathematics";

export interface SubjectTheme {
  slug: SubjectSlug;
  name: string;
  shortName: string;
  hex: string;
  bgSoft: string;
  borderSoft: string;
  textClass: string;
  dotClass: string;
  barClass: string;
}

export const SUBJECTS: Record<SubjectSlug, SubjectTheme> = {
  physics: {
    slug: "physics",
    name: "Physics",
    shortName: "Physics",
    hex: "#3b82f6",
    bgSoft: "bg-blue-500/12",
    borderSoft: "border-blue-500/30",
    textClass: "text-blue-600 dark:text-blue-400",
    dotClass: "bg-blue-500",
    barClass: "bg-blue-500",
  },
  chemistry: {
    slug: "chemistry",
    name: "Chemistry",
    shortName: "Chemistry",
    hex: "#10b981",
    bgSoft: "bg-emerald-500/12",
    borderSoft: "border-emerald-500/30",
    textClass: "text-emerald-600 dark:text-emerald-400",
    dotClass: "bg-emerald-500",
    barClass: "bg-emerald-500",
  },
  "pure-mathematics": {
    slug: "pure-mathematics",
    name: "Pure Mathematics",
    shortName: "Pure Maths",
    hex: "#8b5cf6",
    bgSoft: "bg-violet-500/12",
    borderSoft: "border-violet-500/30",
    textClass: "text-violet-600 dark:text-violet-400",
    dotClass: "bg-violet-500",
    barClass: "bg-violet-500",
  },
  "applied-mathematics": {
    slug: "applied-mathematics",
    name: "Applied Mathematics",
    shortName: "Applied Maths",
    hex: "#ec4899",
    bgSoft: "bg-pink-500/12",
    borderSoft: "border-pink-500/30",
    textClass: "text-pink-600 dark:text-pink-400",
    dotClass: "bg-pink-500",
    barClass: "bg-pink-500",
  },
  "combined-mathematics": {
    slug: "combined-mathematics",
    name: "Combined Mathematics",
    shortName: "Combined Maths",
    hex: "#6366f1",
    bgSoft: "bg-indigo-500/12",
    borderSoft: "border-indigo-500/30",
    textClass: "text-indigo-600 dark:text-indigo-400",
    dotClass: "bg-indigo-500",
    barClass: "bg-indigo-500",
  },
};

export const SUBJECT_LIST: SubjectTheme[] = [
  SUBJECTS.physics,
  SUBJECTS.chemistry,
  SUBJECTS["pure-mathematics"],
  SUBJECTS["applied-mathematics"],
];

export const ACTIVE_SUBJECT_SLUGS: ActiveSubjectSlug[] = [
  "physics",
  "chemistry",
  "pure-mathematics",
  "applied-mathematics",
];

export const EXAM_SUBJECT_SLUGS: SubjectSlug[] = [
  "physics",
  "chemistry",
  "combined-mathematics",
  "pure-mathematics",
  "applied-mathematics",
];

export const COMBINED_MATHS_SECTIONS = [
  { slug: "pure-mathematics", name: "Pure Mathematics", hex: "#8b5cf6" },
  { slug: "applied-mathematics", name: "Applied Mathematics", hex: "#ec4899" },
] as const;

export const STUDY_CATEGORIES = [
  { key: "mcq", label: "MCQ" },
  { key: "structure", label: "Structure" },
  { key: "essay", label: "Essay" },
  { key: "theory", label: "Theory" },
] as const;

export function isMathsSubjectSlug(slug?: string | null): boolean {
  return (
    slug === "pure-mathematics" ||
    slug === "applied-mathematics" ||
    slug === "combined-mathematics"
  );
}

export function getStudyCategoriesForSubject(slug?: string | null) {
  const firstLabel = isMathsSubjectSlug(slug) ? "Sir's Practice Q" : "MCQ";
  return [
    { key: "mcq" as const, label: firstLabel },
    { key: "structure" as const, label: "Structure" },
    { key: "essay" as const, label: "Essay" },
    { key: "theory" as const, label: "Theory" },
  ];
}

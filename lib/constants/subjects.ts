export type SubjectSlug = "physics" | "chemistry" | "combined-mathematics";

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
    textClass: "text-blue-400",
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
    textClass: "text-emerald-400",
    dotClass: "bg-emerald-500",
    barClass: "bg-emerald-500",
  },
  "combined-mathematics": {
    slug: "combined-mathematics",
    name: "Combined Mathematics",
    shortName: "Combined Maths",
    hex: "#8b5cf6",
    bgSoft: "bg-violet-500/12",
    borderSoft: "border-violet-500/30",
    textClass: "text-violet-400",
    dotClass: "bg-violet-500",
    barClass: "bg-violet-500",
  },
};

export const SUBJECT_LIST: SubjectTheme[] = [
  SUBJECTS.physics,
  SUBJECTS.chemistry,
  SUBJECTS["combined-mathematics"],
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


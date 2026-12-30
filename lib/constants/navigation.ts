import type { LucideIcon } from "lucide-react";
import {
  LayoutDashboard,
  BookOpenCheck,
  CalendarClock,
  GraduationCap,
  CheckSquare,
  Timer,
  History,
  BarChart3,
  FileSpreadsheet,
  Moon,
  TrendingUp,
  Bell,
  Settings,
  UserCircle2,
} from "lucide-react";

export interface NavItem {
  id: string;
  label: string;
  shortLabel: string;
  href: string;
  icon: LucideIcon;
  mobilePrimary?: boolean;
  group: "core" | "academics" | "performance" | "system";
}

export const NAV_ITEMS: NavItem[] = [
  {
    id: "dashboard",
    label: "Home Dashboard",
    shortLabel: "Home",
    href: "/dashboard",
    icon: LayoutDashboard,
    mobilePrimary: true,
    group: "core",
  },
  {
    id: "daily-tracker",
    label: "Daily Tracker",
    shortLabel: "Tracker",
    href: "/daily-tracker",
    icon: BookOpenCheck,
    mobilePrimary: true,
    group: "core",
  },
  {
    id: "timetable",
    label: "Timetable",
    shortLabel: "Schedule",
    href: "/timetable",
    icon: CalendarClock,
    group: "core",
  },
  {
    id: "terms",
    label: "Academic Terms",
    shortLabel: "Terms",
    href: "/terms",
    icon: GraduationCap,
    group: "academics",
  },
  {
    id: "tasks",
    label: "Task Manager",
    shortLabel: "Tasks",
    href: "/tasks",
    icon: CheckSquare,
    mobilePrimary: true,
    group: "academics",
  },
  {
    id: "timer",
    label: "Study Timer",
    shortLabel: "Timer",
    href: "/timer",
    icon: Timer,
    mobilePrimary: true,
    group: "academics",
  },
  {
    id: "history",
    label: "Study History",
    shortLabel: "History",
    href: "/history",
    icon: History,
    group: "performance",
  },
  {
    id: "analytics",
    label: "Study Analytics",
    shortLabel: "Analytics",
    href: "/analytics",
    icon: BarChart3,
    group: "performance",
  },
  {
    id: "sleep-analytics",
    label: "Sleep Analytics",
    shortLabel: "Sleep",
    href: "/sleep-analytics",
    icon: Moon,
    group: "performance",
  },
  {
    id: "exams",
    label: "Exam Manager",
    shortLabel: "Exams",
    href: "/exams",
    icon: FileSpreadsheet,
    group: "performance",
  },
  {
    id: "exam-analytics",
    label: "Exam Analytics",
    shortLabel: "Results",
    href: "/exam-analytics",
    icon: TrendingUp,
    group: "performance",
  },
  {
    id: "notifications",
    label: "Notifications",
    shortLabel: "Alerts",
    href: "/notifications",
    icon: Bell,
    group: "system",
  },
  {
    id: "profile",
    label: "My Profile",
    shortLabel: "Profile",
    href: "/profile",
    icon: UserCircle2,
    group: "system",
  },
  {
    id: "settings",
    label: "Settings",
    shortLabel: "Settings",
    href: "/settings",
    icon: Settings,
    group: "system",
  },
];

export const NAV_GROUPS: Array<{
  key: NavItem["group"];
  label: string;
}> = [
  { key: "core", label: "Overview & Daily" },
  { key: "academics", label: "Syllabus & Focus" },
  { key: "performance", label: "Logs & Analytics" },
  { key: "system", label: "Preferences" },
];


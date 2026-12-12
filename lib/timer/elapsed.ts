import type { StudyCategory } from "@/types";

export const TIMER_STORAGE_KEY = "study-hub-active-timer-v1";

export interface PersistedTimerState {
  clientSessionId: string;
  status: "idle" | "running" | "paused";
  startedAtMs: number | null;
  pausedAtMs: number | null;
  accumulatedPausedMs: number;
  termId: string;
  subjectId: string;
  chapterId: string;
  taskId: string;
  category: StudyCategory;
  notes: string;
}

export function computeElapsedActiveSeconds(
  state: PersistedTimerState,
  nowMs: number = Date.now()
): { activeSeconds: number; pausedSeconds: number } {
  if (!state.startedAtMs || state.status === "idle") {
    return { activeSeconds: 0, pausedSeconds: 0 };
  }
  const extraPausedMs =
    state.status === "paused" && state.pausedAtMs
      ? Math.max(0, nowMs - state.pausedAtMs)
      : 0;
  const totalPausedMs = state.accumulatedPausedMs + extraPausedMs;
  const totalElapsedMs = Math.max(0, nowMs - state.startedAtMs);
  const activeMs = Math.max(0, totalElapsedMs - totalPausedMs);
  return {
    activeSeconds: Math.floor(activeMs / 1000),
    pausedSeconds: Math.floor(totalPausedMs / 1000),
  };
}

export function formatTimerHms(seconds: number): string {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return [h, m, rem].map((n) => String(n).padStart(2, "0")).join(":");
}

export function readActiveTimerLabel(nowMs: number = Date.now()): string | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(TIMER_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PersistedTimerState;
    if (!parsed.startedAtMs || parsed.status === "idle") return null;
    const { activeSeconds } = computeElapsedActiveSeconds(parsed, nowMs);
    const clock = formatTimerHms(activeSeconds);
    return parsed.status === "paused"
      ? `Paused study session · ${clock}`
      : `Current study session · ${clock}`;
  } catch {
    return null;
  }
}

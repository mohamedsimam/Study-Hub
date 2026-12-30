import type { StudyCategory } from "@/types";

export const TIMER_STORAGE_KEY = "study-hub-active-timer-v1";

export interface TimerLapRecord {
  clientSessionId: string;
  category: StudyCategory;
  chapterId: string;
  taskId: string;
  startedAtMs: number;
  endedAtMs: number;
  activeDurationSeconds: number;
  pausedDurationSeconds: number;
}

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
  laps: TimerLapRecord[];
  segmentStartedAtMs: number | null;
  segmentAccumulatedPausedMs: number;
  lapDraftOpen: boolean;
  lapDraftCategory: StudyCategory;
  lapDraftChapterId: string;
}

const CATEGORIES: StudyCategory[] = ["mcq", "structure", "essay", "theory"];

function isCategory(value: unknown): value is StudyCategory {
  return CATEGORIES.includes(value as StudyCategory);
}

export function createIdleTimerState(
  partial: Partial<PersistedTimerState> = {}
): PersistedTimerState {
  const category = isCategory(partial.category) ? partial.category : "theory";
  const base: PersistedTimerState = {
    clientSessionId: "",
    status: "idle",
    startedAtMs: null,
    pausedAtMs: null,
    accumulatedPausedMs: 0,
    termId: "",
    subjectId: "",
    chapterId: "",
    taskId: "",
    category,
    notes: "",
    laps: [],
    segmentStartedAtMs: null,
    segmentAccumulatedPausedMs: 0,
    lapDraftOpen: false,
    lapDraftCategory: category,
    lapDraftChapterId: "",
  };
  return {
    ...base,
    ...partial,
    status: partial.status ?? base.status,
    category,
    lapDraftCategory: isCategory(partial.lapDraftCategory)
      ? partial.lapDraftCategory
      : category,
    laps: Array.isArray(partial.laps) ? partial.laps : base.laps,
  };
}

export function normalizePersistedTimerState(
  raw: unknown
): PersistedTimerState | null {
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as Partial<PersistedTimerState>;
  if (parsed.status !== "idle" && parsed.status !== "running" && parsed.status !== "paused") {
    return null;
  }
  if (!isCategory(parsed.category)) return null;
  const laps = Array.isArray(parsed.laps)
    ? parsed.laps.filter(
        (lap): lap is TimerLapRecord =>
          Boolean(lap) &&
          typeof lap.clientSessionId === "string" &&
          isCategory(lap.category) &&
          typeof lap.startedAtMs === "number" &&
          typeof lap.endedAtMs === "number"
      )
    : [];

  return createIdleTimerState({
    ...parsed,
    laps,
    segmentStartedAtMs:
      typeof parsed.segmentStartedAtMs === "number"
        ? parsed.segmentStartedAtMs
        : parsed.startedAtMs ?? null,
    segmentAccumulatedPausedMs:
      typeof parsed.segmentAccumulatedPausedMs === "number"
        ? parsed.segmentAccumulatedPausedMs
        : 0,
    lapDraftOpen: Boolean(parsed.lapDraftOpen),
    lapDraftCategory: isCategory(parsed.lapDraftCategory)
      ? parsed.lapDraftCategory
      : parsed.category,
    lapDraftChapterId:
      typeof parsed.lapDraftChapterId === "string"
        ? parsed.lapDraftChapterId
        : parsed.chapterId ?? "",
  });
}

export function computeElapsedActiveSeconds(
  state: Pick<
    PersistedTimerState,
    "status" | "startedAtMs" | "pausedAtMs" | "accumulatedPausedMs"
  >,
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

export function computeSegmentElapsedSeconds(
  state: PersistedTimerState,
  nowMs: number = Date.now()
): { activeSeconds: number; pausedSeconds: number } {
  const startedAtMs = state.segmentStartedAtMs ?? state.startedAtMs;
  if (!startedAtMs || state.status === "idle") {
    return { activeSeconds: 0, pausedSeconds: 0 };
  }
  return computeElapsedActiveSeconds(
    {
      status: state.status,
      startedAtMs,
      pausedAtMs: state.pausedAtMs,
      accumulatedPausedMs: state.segmentAccumulatedPausedMs,
    },
    nowMs
  );
}

export function formatTimerHms(seconds: number): string {
  const s = Math.max(0, seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return [h, m, rem].map((n) => String(n).padStart(2, "0")).join(":");
}

export function commitOpenPause(
  state: PersistedTimerState,
  nowMs: number
): PersistedTimerState {
  if (state.status !== "paused" || !state.pausedAtMs) return state;
  const span = Math.max(0, nowMs - state.pausedAtMs);
  return {
    ...state,
    pausedAtMs: nowMs,
    accumulatedPausedMs: state.accumulatedPausedMs + span,
    segmentAccumulatedPausedMs: state.segmentAccumulatedPausedMs + span,
  };
}

export function closeCurrentSegment(
  state: PersistedTimerState,
  nowMs: number
): { state: PersistedTimerState; closed: TimerLapRecord | null } {
  const committed = commitOpenPause(state, nowMs);
  const startedAtMs = committed.segmentStartedAtMs ?? committed.startedAtMs;
  if (!startedAtMs) {
    return { state: committed, closed: null };
  }

  const elapsedMs = Math.max(0, nowMs - startedAtMs);
  const pausedMs = Math.max(0, committed.segmentAccumulatedPausedMs);
  const activeMs = Math.max(0, elapsedMs - pausedMs);
  const activeDurationSeconds = Math.floor(activeMs / 1000);
  const pausedDurationSeconds = Math.floor(pausedMs / 1000);

  const closed: TimerLapRecord = {
    clientSessionId: `${committed.clientSessionId}:lap:${committed.laps.length + 1}`,
    category: committed.category,
    chapterId: committed.chapterId,
    taskId: committed.taskId,
    startedAtMs,
    endedAtMs: nowMs,
    activeDurationSeconds,
    pausedDurationSeconds,
  };

  const next: PersistedTimerState = {
    ...committed,
    laps: [...committed.laps, closed],
    segmentStartedAtMs: nowMs,
    segmentAccumulatedPausedMs: 0,
    pausedAtMs: committed.status === "paused" ? nowMs : null,
  };

  return { state: next, closed };
}

export function collectSaveableSegments(
  state: PersistedTimerState,
  nowMs: number
): TimerLapRecord[] {
  const { state: next, closed } = closeCurrentSegment(state, nowMs);
  const rows = closed ? next.laps : state.laps;
  return rows.filter((lap) => lap.activeDurationSeconds >= 1);
}

export function readActiveTimerLabel(nowMs: number = Date.now()): string | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(TIMER_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = normalizePersistedTimerState(JSON.parse(raw));
    if (!parsed?.startedAtMs || parsed.status === "idle") return null;
    const { activeSeconds } = computeElapsedActiveSeconds(parsed, nowMs);
    const clock = formatTimerHms(activeSeconds);
    return parsed.status === "paused"
      ? `Paused study session · ${clock}`
      : `Current study session · ${clock}`;
  } catch {
    return null;
  }
}

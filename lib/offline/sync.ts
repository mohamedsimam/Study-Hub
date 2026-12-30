import type { AcademicWorkspaceData } from "@/lib/db/repository";
import type { StudyCategory, UserProfile } from "@/types";

export const STUDY_SESSION_QUEUE_KEY = "study-hub-pending-study-sessions-v1";
export const ACADEMICS_CACHE_KEY = "study-hub-academics-cache-v1";
export const AUTH_CACHE_KEY = "study-hub-auth-cache-v1";

export interface QueuedStudySession {
  clientSessionId: string;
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
}

export interface CachedAuthState {
  pinEnabled: boolean;
  authorized: boolean;
  authenticated: boolean;
  profile: UserProfile | null;
}

function canUseStorage(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return Boolean(window.localStorage);
  } catch {
    return false;
  }
}

function readJson<T>(key: string): T | null {
  if (!canUseStorage()) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore storage restriction
    }
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  if (!canUseStorage()) return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore quota / security errors
  }
}

export function readPendingStudySessions(): QueuedStudySession[] {
  const rows = readJson<QueuedStudySession[]>(STUDY_SESSION_QUEUE_KEY);
  return Array.isArray(rows) ? rows : [];
}

let activeStudyFlush: Promise<{ flushed: number; remaining: number }> | null = null;

function dispatchSyncEvent(name: string, detail?: Record<string, unknown>): void {
  if (!canUseStorage()) return;
  try {
    window.dispatchEvent(new CustomEvent(name, { detail }));
  } catch {
    // Ignore CustomEvent issues
  }
}

export function writePendingStudySessions(rows: QueuedStudySession[]): void {
  if (!canUseStorage()) return;
  if (rows.length === 0) {
    window.localStorage.removeItem(STUDY_SESSION_QUEUE_KEY);
  } else {
    writeJson(STUDY_SESSION_QUEUE_KEY, rows);
  }
  dispatchSyncEvent("study-hub-offline-queue-changed");
}

export function enqueueStudySessions(rows: QueuedStudySession[]): void {
  const existing = readPendingStudySessions();
  const byId = new Map(existing.map((row) => [row.clientSessionId, row]));
  for (const row of rows) {
    byId.set(row.clientSessionId, row);
  }
  writePendingStudySessions([...byId.values()]);
}

export function cacheAcademicWorkspace(data: AcademicWorkspaceData): void {
  writeJson(ACADEMICS_CACHE_KEY, data);
}

export function readCachedAcademicWorkspace(): AcademicWorkspaceData | null {
  const cached = readJson<AcademicWorkspaceData>(ACADEMICS_CACHE_KEY);
  if (!cached || !Array.isArray(cached.terms) || !Array.isArray(cached.subjects)) {
    return null;
  }
  return cached;
}

export function cacheAuthState(data: CachedAuthState): void {
  writeJson(AUTH_CACHE_KEY, data);
}

export function readCachedAuthState(): CachedAuthState | null {
  return readJson<CachedAuthState>(AUTH_CACHE_KEY);
}

export function clearCachedAuthState(): void {
  if (!canUseStorage()) return;
  window.localStorage.removeItem(AUTH_CACHE_KEY);
}

async function postStudySession(payload: QueuedStudySession): Promise<boolean> {
  const res = await fetch("/api/study-sessions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-study-hub-direct": "1",
    },
    body: JSON.stringify(payload),
  });
  if (res.ok) return true;
  if (res.status === 401 || res.status === 403 || res.status >= 500) {
    return false;
  }
  // Duplicate / client validation error should not stay queued forever.
  return res.status === 409 || (res.status >= 400 && res.status < 500);
}

export async function flushQueuedStudySessions(): Promise<{
  flushed: number;
  remaining: number;
}> {
  if (!canUseStorage() || (typeof navigator !== "undefined" && !navigator.onLine)) {
    return { flushed: 0, remaining: readPendingStudySessions().length };
  }

  if (activeStudyFlush) return activeStudyFlush;

  activeStudyFlush = (async () => {
    const pending = readPendingStudySessions();
    if (pending.length === 0) return { flushed: 0, remaining: 0 };

    const remaining: QueuedStudySession[] = [];
    let flushed = 0;
    for (const row of pending) {
      try {
        const ok = await postStudySession(row);
        if (ok) flushed += 1;
        else remaining.push(row);
      } catch {
        remaining.push(row);
      }
    }
    writePendingStudySessions(remaining);
    if (flushed > 0) {
      dispatchSyncEvent("study-hub-offline-synced", {
        flushed,
        remaining: remaining.length,
      });
    }
    return { flushed, remaining: remaining.length };
  })().finally(() => {
    activeStudyFlush = null;
  });

  return activeStudyFlush;
}

export async function saveStudySessionsWithOfflineFallback(
  rows: QueuedStudySession[]
): Promise<"synced" | "queued"> {
  if (rows.length === 0) return "synced";

  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  if (!online) {
    enqueueStudySessions(rows);
    return "queued";
  }

  const failed: QueuedStudySession[] = [];
  for (const row of rows) {
    try {
      const ok = await postStudySession(row);
      if (!ok) failed.push(row);
    } catch {
      failed.push(row);
    }
  }

  if (failed.length > 0) {
    enqueueStudySessions(failed);
    return "queued";
  }
  return "synced";
}

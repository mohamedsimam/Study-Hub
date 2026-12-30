"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Clock,
  Flag,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RotateCcw,
  Save,
  Square,
} from "lucide-react";
import { Card, PageHeader } from "@/components/shared/UI";
import { getStudyCategoriesForSubject } from "@/lib/constants/subjects";
import {
  formatColomboDateLabel,
  formatColomboTime,
  toColomboDateString,
} from "@/lib/date/colombo";
import type { AcademicWorkspaceData } from "@/lib/db/repository";
import { applyOptimisticStudySessionToCaches } from "@/lib/offline/api-bridge";
import {
  cacheAcademicWorkspace,
  enqueueStudySessions,
  flushQueuedStudySessions,
  readCachedAcademicWorkspace,
  readPendingStudySessions,
  saveStudySessionsWithOfflineFallback,
  type QueuedStudySession,
} from "@/lib/offline/sync";
import {
  TIMER_STORAGE_KEY,
  closeCurrentSegment,
  computeElapsedActiveSeconds,
  computeSegmentElapsedSeconds,
  createIdleTimerState,
  formatTimerHms,
  normalizePersistedTimerState,
  type PersistedTimerState,
} from "@/lib/timer/elapsed";
import type { StudyCategory } from "@/types";

export type { PersistedTimerState };
export { computeElapsedActiveSeconds };

function formatHms(seconds: number): string {
  return formatTimerHms(seconds);
}

function buildSessionPayloads(
  timer: PersistedTimerState,
  nowMs: number
): { payloads: QueuedStudySession[]; activeSeconds: number } | null {
  if (!timer.startedAtMs || timer.status === "idle") return null;
  const { activeSeconds } = computeElapsedActiveSeconds(timer, nowMs);
  if (activeSeconds < 1) return null;
  const finalized = closeCurrentSegment(timer, nowMs);
  const segments = finalized.state.laps.filter(
    (lap) => lap.activeDurationSeconds >= 1
  );
  if (segments.length === 0) return null;
  const useOriginalId = segments.length === 1 && timer.laps.length === 0;
  const payloads: QueuedStudySession[] = segments.map((lap, index) => ({
    clientSessionId: useOriginalId ? timer.clientSessionId : lap.clientSessionId,
    termId: timer.termId,
    subjectId: timer.subjectId,
    chapterId: lap.chapterId || null,
    taskId: lap.taskId || null,
    category: lap.category,
    source: "timer",
    startedAt: new Date(lap.startedAtMs).toISOString(),
    endedAt: new Date(lap.endedAtMs).toISOString(),
    activeDurationSeconds: lap.activeDurationSeconds,
    pausedDurationSeconds: lap.pausedDurationSeconds,
    notes:
      segments.length > 1
        ? [timer.notes.trim(), `Lap ${index + 1}`].filter(Boolean).join(" · ")
        : timer.notes,
  }));
  return { payloads, activeSeconds };
}

export function StudyTimerView() {
  const [workspace, setWorkspace] = useState<AcademicWorkspaceData | null>(
    null
  );
  const [timer, setTimer] = useState<PersistedTimerState>(createIdleTimerState());
  const [displaySeconds, setDisplaySeconds] = useState(0);
  const [pausedSeconds, setPausedSeconds] = useState(0);
  const [lapSeconds, setLapSeconds] = useState(0);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [clockTime, setClockTime] = useState("");
  const [clockDate, setClockDate] = useState("");
  const [pendingOfflineCount, setPendingOfflineCount] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<PersistedTimerState>(timer);

  useEffect(() => {
    timerRef.current = timer;
  }, [timer]);

  useEffect(() => {
    const updateClock = () => {
      const now = Date.now();
      setClockTime(formatColomboTime(now));
      setClockDate(
        formatColomboDateLabel(toColomboDateString(now), {
          weekday: "short",
          month: "short",
          day: "numeric",
        })
      );
      setPendingOfflineCount(readPendingStudySessions().length);
    };
    const initId = window.setTimeout(updateClock, 0);
    const intervalId = window.setInterval(updateClock, 1000);
    const onQueueChanged = () => {
      setPendingOfflineCount(readPendingStudySessions().length);
    };
    window.addEventListener("study-hub-offline-queue-changed", onQueueChanged);
    window.addEventListener("study-hub-offline-synced", onQueueChanged);
    return () => {
      window.clearTimeout(initId);
      window.clearInterval(intervalId);
      window.removeEventListener(
        "study-hub-offline-queue-changed",
        onQueueChanged
      );
      window.removeEventListener("study-hub-offline-synced", onQueueChanged);
    };
  }, []);

  const loadWorkspace = useCallback(async () => {
    const cached = readCachedAcademicWorkspace();
    if (cached) {
      setWorkspace(cached);
      setTimer((prev) => ({
        ...prev,
        termId: prev.termId || cached.terms[0]?.id || "",
        subjectId: prev.subjectId || cached.subjects[0]?.id || "",
      }));
    }

    try {
      const res = await fetch("/api/academics", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json()) as AcademicWorkspaceData;
      cacheAcademicWorkspace(json);
      setWorkspace(json);
      setTimer((prev) => ({
        ...prev,
        termId: prev.termId || json.terms[0]?.id || "",
        subjectId: prev.subjectId || json.subjects[0]?.id || "",
      }));
    } catch {
      if (!cached) {
        setFeedback("Offline — using last saved subjects and chapters on this device.");
      }
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void loadWorkspace();
      void flushQueuedStudySessions();
    }, 0);
    return () => clearTimeout(id);
  }, [loadWorkspace]);

  useEffect(() => {
    const onOnline = () => {
      void flushQueuedStudySessions().then((result) => {
        if (result.flushed > 0) {
          setFeedback(
            `Synced ${result.flushed} saved session${result.flushed === 1 ? "" : "s"} to the database.`
          );
        }
      });
      void loadWorkspace();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [loadWorkspace]);

  useEffect(() => {
    const id = setTimeout(() => {
      let restored: PersistedTimerState | null = null;
      try {
        const raw = window.localStorage.getItem(TIMER_STORAGE_KEY);
        if (raw) {
          const parsed = normalizePersistedTimerState(JSON.parse(raw));
          if (parsed && parsed.status !== "idle" && parsed.startedAtMs) {
            restored = parsed;
          } else {
            window.localStorage.removeItem(TIMER_STORAGE_KEY);
          }
        }
      } catch {
        window.localStorage.removeItem(TIMER_STORAGE_KEY);
      }
      if (restored) setTimer(restored);
      setHydrated(true);
    }, 0);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    if (timer.status === "idle") {
      window.localStorage.removeItem(TIMER_STORAGE_KEY);
    } else {
      window.localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(timer));
    }
  }, [timer, hydrated]);

  useEffect(() => {
    const sync = () => {
      const now = Date.now();
      const { activeSeconds, pausedSeconds: pSec } =
        computeElapsedActiveSeconds(timer, now);
      const segment = computeSegmentElapsedSeconds(timer, now);
      setDisplaySeconds(activeSeconds);
      setPausedSeconds(pSec);
      setLapSeconds(segment.activeSeconds);
    };
    sync();
    if (timer.status === "running") {
      const id = setInterval(sync, 250);
      return () => clearInterval(id);
    }
    return undefined;
  }, [timer]);

  useEffect(() => {
    const onFsChange = () =>
      setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    const finalizeOnPageHide = () => {
      const built = buildSessionPayloads(timerRef.current, Date.now());
      if (!built) return;
      try {
        enqueueStudySessions(built.payloads);
        window.localStorage.removeItem(TIMER_STORAGE_KEY);
      } catch {
        // Storage unavailable during unload — skip local persistence.
      }
      if (typeof navigator !== "undefined" && navigator.onLine) {
        for (const payload of built.payloads) {
          void fetch("/api/study-sessions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-study-hub-direct": "1",
            },
            body: JSON.stringify(payload),
            keepalive: true,
          }).catch(() => undefined);
        }
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setTimer((prev) =>
        createIdleTimerState({
          termId: prev.termId,
          subjectId: prev.subjectId,
          chapterId: prev.chapterId,
          taskId: prev.taskId,
          category: prev.category,
        })
      );
      setDisplaySeconds(0);
      setPausedSeconds(0);
      setLapSeconds(0);
    };
    window.addEventListener("pagehide", finalizeOnPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pagehide", finalizeOnPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, []);

  const toggleFullscreen = async () => {
    if (!document.fullscreenElement && containerRef.current) {
      await containerRef.current.requestFullscreen().catch(() => undefined);
    } else if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
    }
  };

  const handleStart = () => {
    if (!timer.termId || !timer.subjectId) return;
    const now = Date.now();
    setFeedback("");
    setTimer((prev) =>
      createIdleTimerState({
        ...prev,
        clientSessionId: crypto.randomUUID(),
        status: "running",
        startedAtMs: now,
        pausedAtMs: null,
        accumulatedPausedMs: 0,
        laps: [],
        segmentStartedAtMs: now,
        segmentAccumulatedPausedMs: 0,
        lapDraftOpen: false,
        lapDraftCategory: prev.category,
        lapDraftChapterId: prev.chapterId,
      })
    );
  };

  const handlePause = () => {
    if (timer.status !== "running") return;
    setTimer((prev) => ({
      ...prev,
      status: "paused",
      pausedAtMs: Date.now(),
    }));
  };

  const handleResume = () => {
    if (timer.status !== "paused" || !timer.pausedAtMs) return;
    const pauseSpan = Math.max(0, Date.now() - timer.pausedAtMs);
    setTimer((prev) => ({
      ...prev,
      status: "running",
      pausedAtMs: null,
      accumulatedPausedMs: prev.accumulatedPausedMs + pauseSpan,
      segmentAccumulatedPausedMs: prev.segmentAccumulatedPausedMs + pauseSpan,
    }));
  };

  const handleDiscard = () => {
    setTimer((prev) =>
      createIdleTimerState({
        termId: prev.termId,
        subjectId: prev.subjectId,
        chapterId: prev.chapterId,
        taskId: prev.taskId,
        category: prev.category,
        notes: "",
      })
    );
    setDisplaySeconds(0);
    setPausedSeconds(0);
    setLapSeconds(0);
    setFeedback("Session discarded.");
  };

  const handleAddLap = () => {
    if (timer.status === "idle" || timer.lapDraftOpen) return;
    const segment = computeSegmentElapsedSeconds(timer, Date.now());
    if (segment.activeSeconds < 1) {
      setFeedback("Study at least 1 second on this lap before adding another.");
      return;
    }
    setFeedback("");
    setTimer((prev) => ({
      ...prev,
      lapDraftOpen: true,
      lapDraftCategory: prev.category,
      lapDraftChapterId: prev.chapterId,
    }));
  };

  const handleContinueLap = () => {
    if (!timer.lapDraftOpen) return;
    const now = Date.now();
    const segment = computeSegmentElapsedSeconds(timer, now);
    if (segment.activeSeconds < 1) {
      setFeedback("Study at least 1 second on this lap before continuing.");
      return;
    }
    setTimer((prev) => {
      const closed = closeCurrentSegment(prev, now);
      return {
        ...closed.state,
        status: "running",
        pausedAtMs: null,
        category: prev.lapDraftCategory,
        chapterId: prev.lapDraftChapterId,
        taskId: "",
        lapDraftOpen: false,
        lapDraftCategory: prev.lapDraftCategory,
        lapDraftChapterId: prev.lapDraftChapterId,
      };
    });
    setFeedback("Lap saved locally. Timer continues with the new category and chapter.");
  };

  const handleStopAndSave = async () => {
    if (saving) return;
    const built = buildSessionPayloads(timer, Date.now());
    if (!built) {
      setFeedback("Study for at least 1 second before saving.");
      return;
    }
    const { payloads, activeSeconds } = built;

    setSaving(true);
    try {
      const result = await saveStudySessionsWithOfflineFallback(payloads);
      if (result === "queued") {
        for (const p of payloads) {
          applyOptimisticStudySessionToCaches(p);
        }
      }
      setPendingOfflineCount(readPendingStudySessions().length);
      setTimer((prev) =>
        createIdleTimerState({
          termId: prev.termId,
          subjectId: prev.subjectId,
          chapterId: prev.chapterId,
          taskId: prev.taskId,
          category: prev.category,
          notes: "",
        })
      );
      setDisplaySeconds(0);
      setPausedSeconds(0);
      setLapSeconds(0);
      const totalLabel = formatHms(activeSeconds);
      setFeedback(
        result === "synced"
          ? `Saved ${totalLabel} (${payloads.length} lap${payloads.length === 1 ? "" : "s"}) to Study History & Analytics.`
          : `Saved ${totalLabel} on this device. It will sync to the database when you are back online.`
      );
      await loadWorkspace();
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : "Failed to save session."
      );
    } finally {
      setSaving(false);
    }
  };

  const activeTs = (workspace?.termSubjects ?? []).find(
    (ts) => ts.termId === timer.termId && ts.subjectId === timer.subjectId
  );
  const availableChapters = (workspace?.chapters ?? []).filter(
    (c) => c.termSubjectId === activeTs?.id
  );
  const availableTasks = (workspace?.tasks ?? []).filter(
    (t) =>
      t.termId === timer.termId &&
      t.subjectId === timer.subjectId &&
      t.status !== "completed" &&
      (!timer.chapterId || t.chapterId === timer.chapterId)
  );
  const categoryOptions = getStudyCategoriesForSubject(
    (workspace?.subjects ?? []).find((s) => s.id === timer.subjectId)?.slug
  );
  const chapterName = (id: string) =>
    availableChapters.find((c) => c.id === id)?.name || "General Subject Study";
  const categoryLabel = (key: StudyCategory) =>
    categoryOptions.find((c) => c.key === key)?.label ?? key;
  const sessionLocked = timer.status !== "idle";
  const categoryChapterLocked = sessionLocked && !timer.lapDraftOpen;
  const selectedCategory = timer.lapDraftOpen
    ? timer.lapDraftCategory
    : timer.category;
  const selectedChapterId = timer.lapDraftOpen
    ? timer.lapDraftChapterId
    : timer.chapterId;

  return (
    <div
      ref={containerRef}
      className={`space-y-6 ${
        isFullscreen
          ? "min-h-screen bg-[var(--bg-app)] p-6 sm:p-10 flex flex-col justify-center"
          : ""
      }`}
    >
      <PageHeader
        title="Distraction-Free Study Timer"
        subtitle="Timestamp-accurate tracking that works offline, survives refresh, supports laps, and syncs to Study History when you reconnect."
        actions={
          <button
            onClick={toggleFullscreen}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--bg-elevated)]"
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="h-4 w-4" />
                <span>Exit Fullscreen</span>
              </>
            ) : (
              <>
                <Maximize2 className="h-4 w-4" />
                <span>Fullscreen Focus</span>
              </>
            )}
          </button>
        }
      />

      {feedback && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300">
          {feedback}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <Card className="lg:col-span-5 space-y-3.5 text-xs">
          <h2 className="text-sm font-semibold">Session Details</h2>
          <div>
            <label className="block mb-1 text-[var(--text-secondary)]">
              Term
            </label>
            <select
              disabled={sessionLocked}
              value={timer.termId}
              onChange={(e) =>
                setTimer({
                  ...timer,
                  termId: e.target.value,
                  chapterId: "",
                  taskId: "",
                  lapDraftChapterId: "",
                })
              }
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 disabled:opacity-60"
            >
              {(workspace?.terms ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block mb-1 text-[var(--text-secondary)]">
              Subject
            </label>
            <select
              disabled={sessionLocked}
              value={timer.subjectId}
              onChange={(e) =>
                setTimer({
                  ...timer,
                  subjectId: e.target.value,
                  chapterId: "",
                  taskId: "",
                  lapDraftChapterId: "",
                })
              }
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 disabled:opacity-60"
            >
              {(workspace?.subjects ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block mb-1 text-[var(--text-secondary)]">
              Study Category
            </label>
            <select
              disabled={categoryChapterLocked}
              value={selectedCategory}
              onChange={(e) => {
                const category = e.target.value as StudyCategory;
                if (timer.lapDraftOpen) {
                  setTimer({ ...timer, lapDraftCategory: category });
                } else {
                  setTimer({ ...timer, category, lapDraftCategory: category });
                }
              }}
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 disabled:opacity-60"
            >
              {categoryOptions.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block mb-1 text-[var(--text-secondary)]">
              Chapter (optional)
            </label>
            <select
              disabled={categoryChapterLocked}
              value={selectedChapterId}
              onChange={(e) => {
                const chapterId = e.target.value;
                if (timer.lapDraftOpen) {
                  setTimer({ ...timer, lapDraftChapterId: chapterId });
                } else {
                  setTimer({
                    ...timer,
                    chapterId,
                    taskId: "",
                    lapDraftChapterId: chapterId,
                  });
                }
              }}
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 disabled:opacity-60"
            >
              <option value="">General Subject Study</option>
              {availableChapters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block mb-1 text-[var(--text-secondary)]">
              Associated Task (optional)
            </label>
            <select
              disabled={sessionLocked}
              value={timer.taskId}
              onChange={(e) => setTimer({ ...timer, taskId: e.target.value })}
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 disabled:opacity-60"
            >
              <option value="">None</option>
              {availableTasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block mb-1 text-[var(--text-secondary)]">
              Session Notes
            </label>
            <input
              type="text"
              value={timer.notes}
              onChange={(e) => setTimer({ ...timer, notes: e.target.value })}
              placeholder="Topic or past paper year..."
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
            />
          </div>

          {timer.lapDraftOpen && (
            <button
              type="button"
              onClick={handleContinueLap}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              Continue with this category & chapter
            </button>
          )}
        </Card>

        <Card className="lg:col-span-7 flex flex-col items-center justify-center py-10 px-6 text-center">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)]">
              <span
                className={`h-2 w-2 rounded-full ${
                  timer.status === "running"
                    ? "bg-emerald-400 animate-pulse"
                    : timer.status === "paused"
                      ? "bg-amber-400"
                      : "bg-slate-500"
                }`}
              />
              <span className="capitalize">{timer.status}</span>
            </div>

            {clockTime && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1 text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                <Clock className="h-3.5 w-3.5 text-blue-500" />
                <span>{clockDate}</span>
                <span>·</span>
                <span className="text-[var(--text-primary)]">{clockTime}</span>
              </div>
            )}

            {pendingOfflineCount > 0 && (
              <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-3 py-1 text-xs font-medium text-amber-700 dark:text-amber-300">
                <span>
                  {pendingOfflineCount} offline session
                  {pendingOfflineCount === 1 ? "" : "s"} awaiting sync
                </span>
              </div>
            )}
          </div>

          <div className="mt-6 text-5xl sm:text-7xl font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
            {formatHms(displaySeconds)}
          </div>

          <div className="mt-3 text-xs text-[var(--text-muted)] tabular-nums">
            Paused duration excluded: {formatHms(pausedSeconds)}
          </div>
          {timer.status !== "idle" && (
            <div className="mt-1 text-xs text-[var(--text-secondary)] tabular-nums">
              Current lap: {formatHms(lapSeconds)}
              {timer.laps.length > 0 ? ` · Lap ${timer.laps.length + 1}` : ""}
            </div>
          )}

          {timer.lapDraftOpen && (
            <div className="mt-5 w-full max-w-md rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-4 text-left space-y-3">
              <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                Next Lap Settings — choose category & chapter, then click Continue
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block mb-1 text-[var(--text-secondary)]">
                    Study Category
                  </label>
                  <select
                    value={selectedCategory}
                    onChange={(e) =>
                      setTimer({
                        ...timer,
                        lapDraftCategory: e.target.value as StudyCategory,
                      })
                    }
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2"
                  >
                    {categoryOptions.map((c) => (
                      <option key={c.key} value={c.key}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block mb-1 text-[var(--text-secondary)]">
                    Chapter (optional)
                  </label>
                  <select
                    value={selectedChapterId}
                    onChange={(e) =>
                      setTimer({
                        ...timer,
                        lapDraftChapterId: e.target.value,
                      })
                    }
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-2"
                  >
                    <option value="">General Subject Study</option>
                    {availableChapters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <button
                type="button"
                onClick={handleContinueLap}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                Continue
              </button>
            </div>
          )}

          <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
            {timer.status === "idle" && (
              <button
                onClick={handleStart}
                disabled={!timer.termId || !timer.subjectId}
                className="inline-flex items-center gap-2 rounded-2xl bg-blue-600 px-6 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Play className="h-4 w-4" />
                <span>Start Session</span>
              </button>
            )}

            {timer.status === "running" && (
              <button
                onClick={handlePause}
                className="inline-flex items-center gap-2 rounded-2xl bg-amber-500 px-6 py-3 text-sm font-semibold text-slate-950 hover:bg-amber-400"
              >
                <Pause className="h-4 w-4" />
                <span>Pause</span>
              </button>
            )}

            {timer.status === "paused" && (
              <button
                onClick={handleResume}
                className="inline-flex items-center gap-2 rounded-2xl bg-emerald-600 px-6 py-3 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                <Play className="h-4 w-4" />
                <span>Resume</span>
              </button>
            )}

            {timer.status !== "idle" && (
              <>
                <button
                  onClick={timer.lapDraftOpen ? handleContinueLap : handleAddLap}
                  className="inline-flex items-center gap-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-3 text-sm font-medium hover:bg-[var(--bg-muted)]"
                >
                  <Flag className="h-4 w-4" />
                  <span>{timer.lapDraftOpen ? "Continue" : "Add Lap"}</span>
                </button>
                <button
                  onClick={handleStopAndSave}
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-2xl bg-blue-600 px-6 py-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  <span>{saving ? "Saving..." : "Stop & Save"}</span>
                </button>
                <button
                  onClick={handleDiscard}
                  className="inline-flex items-center gap-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-3 text-sm font-medium text-rose-400 hover:bg-rose-500/10"
                >
                  {timer.status === "paused" ? (
                    <RotateCcw className="h-4 w-4" />
                  ) : (
                    <Square className="h-4 w-4" />
                  )}
                  <span>Discard</span>
                </button>
              </>
            )}
          </div>

          {(timer.laps.length > 0 || timer.status !== "idle") && (
            <div className="mt-8 w-full max-w-lg text-left">
              <h3 className="text-xs font-semibold text-[var(--text-secondary)] mb-2">
                Laps
              </h3>
              <ul className="space-y-1.5 text-xs">
                {timer.laps.map((lap, index) => (
                  <li
                    key={lap.clientSessionId}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2"
                  >
                    <span className="text-[var(--text-secondary)]">
                      Lap {index + 1} · {categoryLabel(lap.category)} ·{" "}
                      {chapterName(lap.chapterId)}
                    </span>
                    <span className="tabular-nums font-medium">
                      {formatHms(lap.activeDurationSeconds)}
                    </span>
                  </li>
                ))}
                {timer.status !== "idle" && (
                  <li className="flex items-center justify-between gap-3 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3 py-2">
                    <span className="text-[var(--text-secondary)]">
                      Lap {timer.laps.length + 1} · {categoryLabel(timer.category)}{" "}
                      · {chapterName(timer.chapterId)}
                      {timer.lapDraftOpen ? " (change next, then Continue)" : ""}
                    </span>
                    <span className="tabular-nums font-medium">
                      {formatHms(lapSeconds)}
                    </span>
                  </li>
                )}
              </ul>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

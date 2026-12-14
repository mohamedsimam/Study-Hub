"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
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
import type { AcademicWorkspaceData } from "@/lib/db/repository";
import {
  TIMER_STORAGE_KEY,
  computeElapsedActiveSeconds,
  formatTimerHms,
  type PersistedTimerState,
} from "@/lib/timer/elapsed";
import type { StudyCategory } from "@/types";

export type { PersistedTimerState };
export { computeElapsedActiveSeconds };

function formatHms(seconds: number): string {
  return formatTimerHms(seconds);
}

export function StudyTimerView() {
  const [workspace, setWorkspace] = useState<AcademicWorkspaceData | null>(
    null
  );
  const [timer, setTimer] = useState<PersistedTimerState>({
    clientSessionId: "",
    status: "idle",
    startedAtMs: null,
    pausedAtMs: null,
    accumulatedPausedMs: 0,
    termId: "",
    subjectId: "",
    chapterId: "",
    taskId: "",
    category: "theory",
    notes: "",
  });
  const [displaySeconds, setDisplaySeconds] = useState(0);
  const [pausedSeconds, setPausedSeconds] = useState(0);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const loadWorkspace = useCallback(async () => {
    const res = await fetch("/api/academics", { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as AcademicWorkspaceData;
      setWorkspace(json);
      setTimer((prev) => ({
        ...prev,
        termId: prev.termId || json.terms[0]?.id || "",
        subjectId: prev.subjectId || json.subjects[0]?.id || "",
      }));
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void loadWorkspace();
    }, 0);
    return () => clearTimeout(id);
  }, [loadWorkspace]);

  // Recover active timer session from localStorage after refresh
  useEffect(() => {
    const id = setTimeout(() => {
      const raw = window.localStorage.getItem(TIMER_STORAGE_KEY);
      if (raw) {
        try {
          const parsed = JSON.parse(raw) as PersistedTimerState;
          if (parsed.status !== "idle" && parsed.startedAtMs) {
            setTimer(parsed);
          }
        } catch {
          window.localStorage.removeItem(TIMER_STORAGE_KEY);
        }
      }
    }, 0);
    return () => clearTimeout(id);
  }, []);

  // Persist timer state changes
  useEffect(() => {
    if (timer.status === "idle") {
      window.localStorage.removeItem(TIMER_STORAGE_KEY);
    } else {
      window.localStorage.setItem(TIMER_STORAGE_KEY, JSON.stringify(timer));
    }
  }, [timer]);

  // Timestamp-driven tick (never drifts or counts paused time)
  useEffect(() => {
    const sync = () => {
      const { activeSeconds, pausedSeconds: pSec } =
        computeElapsedActiveSeconds(timer, Date.now());
      setDisplaySeconds(activeSeconds);
      setPausedSeconds(pSec);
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

  const toggleFullscreen = async () => {
    if (!document.fullscreenElement && containerRef.current) {
      await containerRef.current.requestFullscreen().catch(() => undefined);
    } else if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
    }
  };

  const handleStart = () => {
    if (!timer.termId || !timer.subjectId) return;
    setFeedback("");
    setTimer((prev) => ({
      ...prev,
      clientSessionId: crypto.randomUUID(),
      status: "running",
      startedAtMs: Date.now(),
      pausedAtMs: null,
      accumulatedPausedMs: 0,
    }));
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
    }));
  };

  const handleDiscard = () => {
    setTimer((prev) => ({
      ...prev,
      clientSessionId: "",
      status: "idle",
      startedAtMs: null,
      pausedAtMs: null,
      accumulatedPausedMs: 0,
    }));
    setDisplaySeconds(0);
    setPausedSeconds(0);
    setFeedback("Session discarded.");
  };

  const handleStopAndSave = async () => {
    if (!timer.startedAtMs || saving) return;
    const nowMs = Date.now();
    const { activeSeconds, pausedSeconds: pSec } =
      computeElapsedActiveSeconds(timer, nowMs);

    if (activeSeconds < 1) {
      setFeedback("Study for at least 1 second before saving.");
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/study-sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientSessionId: timer.clientSessionId,
          termId: timer.termId,
          subjectId: timer.subjectId,
          chapterId: timer.chapterId || null,
          taskId: timer.taskId || null,
          category: timer.category,
          source: "timer",
          startedAt: new Date(timer.startedAtMs).toISOString(),
          endedAt: new Date(nowMs).toISOString(),
          activeDurationSeconds: activeSeconds,
          pausedDurationSeconds: pSec,
          notes: timer.notes,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to save study session.");
      }

      setTimer((prev) => ({
        ...prev,
        clientSessionId: "",
        status: "idle",
        startedAtMs: null,
        pausedAtMs: null,
        accumulatedPausedMs: 0,
        notes: "",
      }));
      setDisplaySeconds(0);
      setPausedSeconds(0);
      setFeedback(
        `Saved ${formatHms(activeSeconds)} to Study History & Analytics.`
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
        subtitle="Timestamp-accurate tracking that survives browser refresh, excludes paused time, and feeds Study History & Analytics."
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
        {/* Session Context Selector */}
        <Card className="lg:col-span-5 space-y-3.5 text-xs">
          <h2 className="text-sm font-semibold">Session Details</h2>
          <div>
            <label className="block mb-1 text-[var(--text-secondary)]">
              Term
            </label>
            <select
              disabled={timer.status !== "idle"}
              value={timer.termId}
              onChange={(e) =>
                setTimer({
                  ...timer,
                  termId: e.target.value,
                  chapterId: "",
                  taskId: "",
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
              disabled={timer.status !== "idle"}
              value={timer.subjectId}
              onChange={(e) =>
                setTimer({
                  ...timer,
                  subjectId: e.target.value,
                  chapterId: "",
                  taskId: "",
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
              disabled={timer.status !== "idle"}
              value={timer.category}
              onChange={(e) =>
                setTimer({
                  ...timer,
                  category: e.target.value as StudyCategory,
                })
              }
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 disabled:opacity-60"
            >
              {getStudyCategoriesForSubject(
                (workspace?.subjects ?? []).find((s) => s.id === timer.subjectId)
                  ?.slug
              ).map((c) => (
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
              disabled={timer.status !== "idle"}
              value={timer.chapterId}
              onChange={(e) =>
                setTimer({ ...timer, chapterId: e.target.value, taskId: "" })
              }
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
              disabled={timer.status !== "idle"}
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
        </Card>

        {/* Live Stopwatch Display */}
        <Card className="lg:col-span-7 flex flex-col items-center justify-center py-12 px-6 text-center">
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

          <div className="mt-6 text-5xl sm:text-7xl font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
            {formatHms(displaySeconds)}
          </div>

          <div className="mt-3 text-xs text-[var(--text-muted)] tabular-nums">
            Paused duration excluded: {formatHms(pausedSeconds)}
          </div>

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
        </Card>
      </div>
    </div>
  );
}


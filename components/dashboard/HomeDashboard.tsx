"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  BookOpenCheck,
  CalendarClock,
  CheckCircle2,
  Circle,
  Clock,
  FileSpreadsheet,
  FolderPlus,
  Play,
  Plus,
  Target,
} from "lucide-react";
import { CountdownCard } from "@/components/dashboard/CountdownCard";
import {
  Card,
  EmptyState,
  PageHeader,
  PriorityBadge,
  ProgressBar,
  SubjectBadge,
  TermStatusBadge,
  formatHoursFromSeconds,
  formatMinutesAsHours,
} from "@/components/shared/UI";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { SUBJECT_LIST } from "@/lib/constants/subjects";
import { readActiveTimerLabel } from "@/lib/timer/elapsed";
import type { DashboardSnapshot, EnrichedTask } from "@/types";

export function HomeDashboard() {
  const [data, setData] = useState<DashboardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [liveTimerLabel, setLiveTimerLabel] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard", { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to load dashboard.");
      }
      const json = (await res.json()) as DashboardSnapshot;
      setData(json);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void loadDashboard();
    }, 0);
    return () => clearTimeout(id);
  }, [loadDashboard]);

  useLiveRefresh(loadDashboard, 15000);

  useEffect(() => {
    const sync = () => setLiveTimerLabel(readActiveTimerLabel());
    sync();
    const id = window.setInterval(sync, 1000);
    return () => window.clearInterval(id);
  }, []);

  const toggleTaskCompletion = async (task: EnrichedTask) => {
    setTogglingId(task.id);
    const nextStatus =
      task.status === "completed" ? "not_started" : "completed";
    setData((prev) =>
      prev
        ? {
            ...prev,
            tasks: prev.tasks.map((t) =>
              t.id === task.id
                ? {
                    ...t,
                    status: nextStatus,
                    completedAt:
                      nextStatus === "completed"
                        ? new Date().toISOString()
                        : null,
                  }
                : t
            ),
          }
        : prev
    );
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error || "Failed to update task.");
      }
      await loadDashboard();
    } finally {
      setTogglingId(null);
    }
  };

  const pendingTasks = (data?.tasks ?? []).filter(
    (t) => t.status !== "completed"
  );
  const overdueTasks = pendingTasks.filter((t) => t.isOverdue);
  const dueTodayTasks = pendingTasks.filter(
    (t) => !t.isOverdue && t.dueDate === data?.todayDate
  );
  const upcomingTasks = pendingTasks.filter(
    (t) => !t.isOverdue && (!t.dueDate || t.dueDate > (data?.todayDate ?? ""))
  );

  const targetSeconds = (data?.dailyTargetMinutes ?? 360) * 60;
  const targetPct =
    targetSeconds > 0
      ? Math.min(
          100,
          Math.round(((data?.todayStudySeconds ?? 0) / targetSeconds) * 100)
        )
      : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Academic Command Center"
        subtitle={
          data
            ? `Live overview for ${data.todayDate} (${data.storageMode === "supabase" ? "Supabase PostgreSQL" : "Local Store"})`
            : "Loading your academic workspace..."
        }
        actions={
          <Link
            href="/timer"
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors"
          >
            <Play className="h-4 w-4" />
            <span>Start Studying</span>
          </Link>
        }
      />

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* A. Live Countdown to August 1, 2028 */}
      <CountdownCard />

      {/* E. Quick Actions */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <Link
          href="/timer"
          className="flex items-center gap-2.5 rounded-xl border border-blue-500/30 bg-blue-500/10 px-3.5 py-2.5 text-xs font-medium text-blue-400 hover:bg-blue-500/20 transition-colors"
        >
          <Play className="h-4 w-4 shrink-0" />
          <span>Start Studying</span>
        </Link>
        <Link
          href="/tasks?new=1"
          className="flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs font-medium hover:bg-[var(--bg-elevated)] transition-colors"
        >
          <Plus className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>Add Task</span>
        </Link>
        <Link
          href="/terms"
          className="flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs font-medium hover:bg-[var(--bg-elevated)] transition-colors"
        >
          <FolderPlus className="h-4 w-4 shrink-0 text-violet-400" />
          <span>Add Chapter</span>
        </Link>
        <Link
          href="/exams?new=1"
          className="flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs font-medium hover:bg-[var(--bg-elevated)] transition-colors"
        >
          <FileSpreadsheet className="h-4 w-4 shrink-0 text-amber-400" />
          <span>Add Examination</span>
        </Link>
        <Link
          href="/daily-tracker"
          className="flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs font-medium hover:bg-[var(--bg-elevated)] transition-colors"
        >
          <BookOpenCheck className="h-4 w-4 shrink-0 text-sky-400" />
          <span>Open Daily Tracker</span>
        </Link>
        <Link
          href="/timetable"
          className="flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs font-medium hover:bg-[var(--bg-elevated)] transition-colors"
        >
          <CalendarClock className="h-4 w-4 shrink-0 text-pink-400" />
          <span>View Timetable</span>
        </Link>
      </div>

      {/* B. Today's Overview */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
        <Card>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Today&apos;s Total Study
            </span>
            <Clock className="h-4 w-4 text-blue-400" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums">
            {loading ? "—" : formatHoursFromSeconds(data?.todayStudySeconds ?? 0)}
          </div>
          <div className="mt-3">
            <div className="flex items-center justify-between text-xs text-[var(--text-secondary)] mb-1.5">
              <span>
                Target: {formatMinutesAsHours(data?.dailyTargetMinutes ?? 360)}
              </span>
              <span className="font-semibold tabular-nums">{targetPct}%</span>
            </div>
            <ProgressBar value={targetPct} colorHex="#3b82f6" />
          </div>
          <div className="mt-2.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
            <span>
              Timer: {formatHoursFromSeconds(data?.todayTimerSeconds ?? 0)}
            </span>
            <span>
              Manual: {formatHoursFromSeconds(data?.todayManualSeconds ?? 0)}
            </span>
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Sessions & Schedule
            </span>
            <Target className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums">
            {loading ? "—" : `${data?.completedSessionsToday ?? 0} sessions`}
          </div>
          <div className="mt-3 space-y-1.5 text-xs">
            {liveTimerLabel && (
              <Link
                href="/timer"
                className="block truncate font-medium text-emerald-400"
              >
                {liveTimerLabel}
              </Link>
            )}
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Now:</span>
              <span className="font-medium truncate">
                {data?.currentSlot
                  ? `${data.currentSlot.title} (${data.currentSlot.startTime}–${data.currentSlot.endTime})`
                  : "No active slot"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Next:</span>
              <span className="font-medium truncate text-[var(--text-secondary)]">
                {data?.nextSlot
                  ? `${data.nextSlot.title} (${data.nextSlot.startTime})`
                  : "No upcoming slot"}
              </span>
            </div>
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Subject Hours Today
            </span>
          </div>
          <div className="mt-3 space-y-2.5">
            {SUBJECT_LIST.map((subj) => {
              const sec = data?.subjectSecondsToday[subj.slug] ?? 0;
              return (
                <div
                  key={subj.slug}
                  className="flex items-center justify-between text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: subj.hex }}
                    />
                    <span className="font-medium">{subj.shortName}</span>
                  </div>
                  <span className="font-semibold tabular-nums">
                    {(sec / 3600).toFixed(2)} hrs
                  </span>
                </div>
              );
            })}
          </div>
        </Card>

        <Card>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Task & Exam Deadlines
            </span>
            <AlertTriangle className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/20 p-2">
              <div className="text-lg font-bold tabular-nums text-rose-400">
                {overdueTasks.length}
              </div>
              <div className="text-[10px] text-[var(--text-secondary)]">
                Overdue
              </div>
            </div>
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/20 p-2">
              <div className="text-lg font-bold tabular-nums text-amber-400">
                {dueTodayTasks.length}
              </div>
              <div className="text-[10px] text-[var(--text-secondary)]">
                Due Today
              </div>
            </div>
            <div className="rounded-xl bg-blue-500/10 border border-blue-500/20 p-2">
              <div className="text-lg font-bold tabular-nums text-blue-400">
                {upcomingTasks.length}
              </div>
              <div className="text-[10px] text-[var(--text-secondary)]">
                Upcoming
              </div>
            </div>
          </div>
          <div className="mt-3 text-[11px] text-[var(--text-muted)]">
            {data?.upcomingExams.length
              ? `Next exam: ${data.upcomingExams[0].name} (${data.upcomingExams[0].examDate})`
              : "No upcoming examinations scheduled."}
          </div>
        </Card>
      </div>

      {/* C. Pending Tasks (Direct Completion from Dashboard) */}
      <Card>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-semibold">Pending Tasks</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Organized into Overdue, Due Today, and Upcoming — check off directly.
            </p>
          </div>
          <Link
            href="/tasks"
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:underline"
          >
            <span>Open Task Manager</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {pendingTasks.length === 0 ? (
          <EmptyState
            title="No pending tasks"
            description="Add tasks from your chapters or the Task Manager to see overdue, today, and upcoming deadlines here."
            action={
              <Link
                href="/tasks?new=1"
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Create First Task</span>
              </Link>
            }
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {[
              {
                key: "overdue",
                title: "Overdue",
                items: overdueTasks,
                accent: "text-rose-400",
              },
              {
                key: "today",
                title: "Due Today",
                items: dueTodayTasks,
                accent: "text-amber-400",
              },
              {
                key: "upcoming",
                title: "Upcoming",
                items: upcomingTasks,
                accent: "text-blue-400",
              },
            ].map((group) => (
              <div
                key={group.key}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3.5"
              >
                <div className="flex items-center justify-between mb-3">
                  <span className={`text-xs font-semibold uppercase tracking-wider ${group.accent}`}>
                    {group.title}
                  </span>
                  <span className="text-xs font-medium tabular-nums text-[var(--text-muted)]">
                    {group.items.length}
                  </span>
                </div>
                {group.items.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)] py-3">
                    No {group.title.toLowerCase()} tasks.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {group.items.slice(0, 6).map((task) => (
                      <div
                        key={task.id}
                        className="flex items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
                      >
                        <button
                          onClick={() => toggleTaskCompletion(task)}
                          disabled={togglingId === task.id}
                          aria-label={`Mark ${task.title} complete`}
                          className="mt-0.5 text-[var(--text-secondary)] hover:text-emerald-400 transition-colors"
                        >
                          {task.status === "completed" ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                          ) : (
                            <Circle className="h-4 w-4" />
                          )}
                        </button>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                            {task.title}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5">
                            <SubjectBadge slug={task.subjectSlug} />
                            {task.revisionStage && (
                              <span className="inline-flex items-center rounded-full border border-violet-500/35 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
                                3-4-7 #{task.revisionStage}
                              </span>
                            )}
                            <PriorityBadge priority={task.priority} />
                          </div>
                          <div className="mt-1.5 text-[11px] text-[var(--text-muted)] truncate">
                            {task.termName}
                            {task.chapterName ? ` · ${task.chapterName}` : ""}
                            {task.dueDate ? ` · Due ${task.dueDate}` : ""}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* D. Academic Progress Across All Six Terms */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-base font-semibold">
              Six-Term Academic Progress
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Calculated from real chapter practice milestones, tasks, and study hours.
            </p>
          </div>
          <Link
            href="/terms"
            className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:underline"
          >
            <span>Manage Terms</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {(data?.terms ?? []).map((term) => (
            <Link key={term.id} href={`/terms?term=${term.termNumber}`}>
              <Card className="hover:border-[var(--border-strong)] transition-all h-full">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold">{term.name}</span>
                  <TermStatusBadge status={term.status} />
                </div>
                <div className="mt-3 space-y-2">
                  <div>
                    <div className="text-[10px] text-[var(--text-muted)] mb-0.5">
                      Term Done
                    </div>
                    <ProgressBar value={term.progressPercent} showLabel />
                  </div>
                  <div>
                    <div className="text-[10px] text-[var(--text-muted)] mb-0.5">
                      Past Papers
                    </div>
                    <ProgressBar
                      value={term.pastPaperProgressPercent ?? 0}
                      colorHex="#8b5cf6"
                      heightClass="h-1.5"
                      showLabel
                    />
                  </div>
                  <div>
                    <div className="text-[10px] text-[var(--text-muted)] mb-0.5">
                      Term Papers
                    </div>
                    <ProgressBar
                      value={term.termPaperProgressPercent ?? 0}
                      colorHex="#10b981"
                      heightClass="h-1.5"
                      showLabel
                    />
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-xs text-[var(--text-secondary)]">
                  <div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Completed
                    </div>
                    <div className="font-semibold tabular-nums">
                      {term.completedTasks}/{term.totalTasks}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Pending
                    </div>
                    <div className="font-semibold tabular-nums">
                      {term.pendingTasks}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[var(--text-muted)]">
                      Study Hours
                    </div>
                    <div className="font-semibold tabular-nums">
                      {term.studyHours.toFixed(1)}h
                    </div>
                  </div>
                </div>
              </Card>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}


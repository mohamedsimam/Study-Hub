"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  Circle,
  Edit3,
  History,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  Card,
  EmptyState,
  PageHeader,
  PriorityBadge,
  SubjectBadge,
  TaskStatusBadge,
} from "@/components/shared/UI";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { isTaskOverdue } from "@/lib/analytics/calculations";
import type { SubjectSlug } from "@/lib/constants/subjects";
import { formatColomboTime, toColomboDateString } from "@/lib/date/colombo";
import type {
  ChapterRecord,
  PracticeCategoryRecord,
  SubjectRecord,
  TaskPriority,
  TaskRecord,
  TaskStatus,
  TermRecord,
  TermSubjectRecord,
} from "@/types";

type TaskFilter =
  | "all"
  | "today"
  | "upcoming"
  | "pending"
  | "overdue"
  | "history";

interface TasksApiResponse {
  tasks: TaskRecord[];
  terms: TermRecord[];
  subjects: SubjectRecord[];
  termSubjects: TermSubjectRecord[];
  chapters: ChapterRecord[];
  practiceCategories: PracticeCategoryRecord[];
}

export function TaskManagerView() {
  const [data, setData] = useState<TasksApiResponse | null>(null);
  const [filter, setFilter] = useState<TaskFilter>("all");
  const [search, setSearch] = useState("");
  const [subjectFilter, setSubjectFilter] = useState("all");
  const [termFilter, setTermFilter] = useState("all");
  const [modalTask, setModalTask] = useState<Partial<TaskRecord> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/tasks", { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to load tasks.");
      }
      setData((await res.json()) as TasksApiResponse);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load tasks.");
    }
  }, []);

  useLiveRefresh(load, 20000);

  useEffect(() => {
    const id = setTimeout(() => {
      void load();
      const params = new URLSearchParams(window.location.search);
      const rawFilter = params.get("filter");
      if (rawFilter === "completed" || rawFilter === "history") {
        setFilter("history");
      } else if (
        rawFilter === "all" ||
        rawFilter === "today" ||
        rawFilter === "upcoming" ||
        rawFilter === "pending" ||
        rawFilter === "overdue"
      ) {
        setFilter(rawFilter);
      }
      if (params.get("new") === "1") {
        window.history.replaceState({}, "", "/tasks");
        setModalTask({
          title: "",
          description: "",
          priority: "medium",
          status: "not_started",
          startDate: null,
          dueDate: toColomboDateString(),
        });
      }
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  useEffect(() => {
    if (!notice) return undefined;
    const id = window.setTimeout(() => setNotice(""), 4500);
    return () => window.clearTimeout(id);
  }, [notice]);

  const today = toColomboDateString();
  const termMap = new Map((data?.terms ?? []).map((t) => [t.id, t]));
  const subjectMap = new Map((data?.subjects ?? []).map((s) => [s.id, s]));
  const chapterMap = new Map((data?.chapters ?? []).map((c) => [c.id, c]));

  const completedTasksCount = (data?.tasks ?? []).filter(
    (t) => t.status === "completed"
  ).length;
  const activeTasksCount = (data?.tasks ?? []).length - completedTasksCount;

  const filteredTasks = (data?.tasks ?? [])
    .filter((task) => {
      const overdue = isTaskOverdue(task, today);
      if (filter === "history") {
        if (task.status !== "completed") return false;
      } else {
        // Completed tasks move out of active Task Manager views completely into Task History
        if (task.status === "completed") return false;
        if (filter === "today" && task.dueDate !== today) return false;
        if (
          filter === "upcoming" &&
          (!task.dueDate || task.dueDate <= today)
        ) {
          return false;
        }
        if (filter === "overdue" && !overdue) return false;
      }

      if (subjectFilter !== "all" && task.subjectId !== subjectFilter) {
        return false;
      }
      if (termFilter !== "all" && task.termId !== termFilter) return false;

      if (search.trim()) {
        const q = search.toLowerCase();
        const chName = task.chapterId
          ? chapterMap.get(task.chapterId)?.name ?? ""
          : "";
        const match =
          task.title.toLowerCase().includes(q) ||
          task.description.toLowerCase().includes(q) ||
          chName.toLowerCase().includes(q);
        if (!match) return false;
      }

      return true;
    })
    .sort((a, b) => {
      if (filter === "history") {
        return (b.completedAt ?? b.updatedAt).localeCompare(
          a.completedAt ?? a.updatedAt
        );
      }
      return 0;
    });

  const handleUpdateTaskStatus = async (
    task: TaskRecord,
    nextStatus: TaskStatus
  ) => {
    setError("");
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
    const res = await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      setError(errBody.error || "Failed to update task.");
      await load();
      return;
    }

    if (nextStatus === "completed") {
      if (task.revisionChapterId && task.revisionStage === 1) {
        setNotice(
          "3rd-day revision moved to Task History. 4th-day revision automatically added to your active tasks!"
        );
      } else if (task.revisionChapterId && task.revisionStage === 2) {
        setNotice(
          "4th-day revision moved to Task History. 7th-day final revision automatically added to your active tasks!"
        );
      } else if (task.revisionChapterId && task.revisionStage === 3) {
        setNotice(
          "7th-day revision completed & moved to Task History — 3-4-7 cycle is now fully closed!"
        );
      } else {
        setNotice(`"${task.title}" moved to Task History.`);
      }
      await load();
    } else if (task.status === "completed") {
      setNotice(`"${task.title}" restored to active tasks.`);
      await load();
    }
  };

  const handleToggleStatus = async (task: TaskRecord) => {
    const nextStatus: TaskStatus =
      task.status === "completed" ? "not_started" : "completed";
    await handleUpdateTaskStatus(task, nextStatus);
  };

  const handleDelete = async (id: string) => {
    await fetch(`/api/tasks/${id}`, { method: "DELETE" });
    await load();
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalTask?.title?.trim()) return;
    const termId = modalTask.termId || data?.terms[0]?.id;
    const subjectId = modalTask.subjectId || data?.subjects[0]?.id;
    if (!termId || !subjectId) return;

    setSaving(true);
    try {
      const startDate = modalTask.startDate || null;
      const dueDate = modalTask.dueDate || null;
      if (startDate && dueDate && startDate > dueDate) {
        setError(
          "Start Date must be on or before the Planned Finish Date."
        );
        return;
      }
      const payload = {
        termId,
        subjectId,
        chapterId: modalTask.chapterId || null,
        practiceCategoryId: modalTask.practiceCategoryId || null,
        title: modalTask.title.trim(),
        description: modalTask.description ?? "",
        priority: (modalTask.priority ?? "medium") as TaskPriority,
        startDate,
        dueDate,
        status: (modalTask.status ?? "not_started") as TaskStatus,
      };
      const res = modalTask.id
        ? await fetch(`/api/tasks/${modalTask.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
      if (res.ok) {
        setModalTask(null);
        await load();
      }
    } finally {
      setSaving(false);
    }
  };

  const activeTermIdForModal = modalTask?.termId || data?.terms[0]?.id || "";
  const activeSubjIdForModal =
    modalTask?.subjectId || data?.subjects[0]?.id || "";
  const activeTsForModal = (data?.termSubjects ?? []).find(
    (ts) =>
      ts.termId === activeTermIdForModal &&
      ts.subjectId === activeSubjIdForModal
  );
  const modalChapters = (data?.chapters ?? []).filter(
    (ch) => ch.termSubjectId === activeTsForModal?.id
  );
  const modalCategories = (data?.practiceCategories ?? []).filter(
    (c) => c.termSubjectId === activeTsForModal?.id
  );

  const filterTabs: Array<{ key: TaskFilter; label: string }> = [
    { key: "all", label: `Active Tasks (${activeTasksCount})` },
    { key: "today", label: "Today" },
    { key: "upcoming", label: "Upcoming" },
    { key: "pending", label: "Pending" },
    { key: "overdue", label: "Overdue" },
    { key: "history", label: `Task History (${completedTasksCount})` },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Task Manager"
        subtitle="Term → Subject → Chapter → Task. Completed tasks move to Task History; 3-4-7 revisions auto-advance through +3, +4, and +7 days."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                setFilter((prev) => (prev === "history" ? "all" : "history"))
              }
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors ${
                filter === "history"
                  ? "border-violet-500/40 bg-violet-600 text-white"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <History className="h-4 w-4" />
              <span>
                Task History ({completedTasksCount})
              </span>
            </button>
            <button
              onClick={() =>
                setModalTask({
                  termId: data?.terms[0]?.id,
                  subjectId: data?.subjects[0]?.id,
                  title: "",
                  description: "",
                  priority: "medium",
                  status: "not_started",
                  dueDate: today,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              <Plus className="h-4 w-4" />
              <span>Add Task</span>
            </button>
          </div>
        }
      />

      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 text-xs text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Filters */}
      <Card className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {filterTabs.map((t) => (
            <button
              key={t.key}
              onClick={() => setFilter(t.key)}
              className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
                filter === t.key
                  ? "bg-blue-600 text-white"
                  : "border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2">
            <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks or chapters..."
              className="w-full bg-transparent outline-none"
            />
          </div>
          <select
            value={termFilter}
            onChange={(e) => setTermFilter(e.target.value)}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 outline-none"
          >
            <option value="all">All Terms</option>
            {(data?.terms ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 outline-none"
          >
            <option value="all">All Subjects</option>
            {(data?.subjects ?? []).map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      </Card>

      {/* Task List / Task History */}
      {filteredTasks.length === 0 ? (
        <EmptyState
          title={
            filter === "history"
              ? "No completed tasks in history yet"
              : "No active tasks matching this filter"
          }
          description={
            filter === "history"
              ? "Completed tasks and finished 3-4-7 revision stages are archived here automatically."
              : "Create a task linked to a Term, Subject, and Chapter, or open Task History to inspect completed tasks."
          }
        />
      ) : (
        <div className="space-y-2.5">
          {filteredTasks.map((task) => {
            const term = termMap.get(task.termId);
            const subj = subjectMap.get(task.subjectId);
            const chap = task.chapterId ? chapterMap.get(task.chapterId) : null;
            const overdue = isTaskOverdue(task, today);
            const completedAtLabel = task.completedAt
              ? `${toColomboDateString(new Date(task.completedAt))} ${formatColomboTime(new Date(task.completedAt))}`
              : null;

            return (
              <Card
                key={task.id}
                className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
                  overdue ? "border-rose-500/35" : ""
                }`}
              >
                <div className="flex items-start gap-3">
                  <button
                    onClick={() => void handleToggleStatus(task)}
                    aria-label={`Toggle ${task.title}`}
                    title={
                      task.status === "completed"
                        ? "Restore to active tasks"
                        : "Mark completed (moves to Task History)"
                    }
                    className="mt-0.5 text-[var(--text-secondary)] hover:text-emerald-400"
                  >
                    {task.status === "completed" ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                    ) : (
                      <Circle className="h-5 w-5" />
                    )}
                  </button>
                  <div>
                    <div
                      className={`text-sm font-semibold ${
                        task.status === "completed"
                          ? "line-through text-[var(--text-muted)]"
                          : ""
                      }`}
                    >
                      {task.title}
                    </div>
                    {task.description && (
                      <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                        {task.description}
                      </p>
                    )}
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
                      {subj && (
                        <SubjectBadge slug={subj.slug as SubjectSlug} />
                      )}
                      {task.revisionStage && (
                        <span className="inline-flex items-center rounded-full border border-violet-500/35 bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
                          3-4-7 Rev #{task.revisionStage}
                          {task.revisionStage === 3 &&
                          task.status === "completed"
                            ? " · Cycle Closed"
                            : ""}
                        </span>
                      )}
                      <TaskStatusBadge
                        status={task.status}
                        isOverdue={overdue}
                      />
                      <PriorityBadge priority={task.priority} />
                      <span className="text-[var(--text-muted)]">
                        {term?.name ?? "Term"}
                        {chap ? ` · ${chap.name}` : ""}
                      </span>
                      {task.dueDate && (
                        <span
                          className={
                            overdue
                              ? "font-medium text-rose-400"
                              : "text-[var(--text-secondary)]"
                          }
                        >
                          Due: {task.dueDate}
                        </span>
                      )}
                      {completedAtLabel && (
                        <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                          Completed: {completedAtLabel}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 self-end sm:self-center">
                  {filter === "history" ? (
                    <button
                      type="button"
                      onClick={() =>
                        void handleUpdateTaskStatus(task, "not_started")
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Restore</span>
                    </button>
                  ) : (
                    <select
                      value={task.status}
                      onChange={(e) =>
                        void handleUpdateTaskStatus(
                          task,
                          e.target.value as TaskStatus
                        )
                      }
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-xs"
                    >
                      <option value="not_started">Not Started</option>
                      <option value="in_progress">In Progress</option>
                      <option value="completed">Completed</option>
                    </select>
                  )}
                  <button
                    onClick={() => setModalTask(task)}
                    aria-label="Edit task"
                    className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => handleDelete(task.id)}
                    aria-label="Delete task"
                    className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-500/10"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Create / Edit Task Modal */}
      {modalTask && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveTask}
            className="w-full max-w-lg rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {modalTask.id ? "Edit Task" : "Create New Task"}
              </h3>
              <button
                type="button"
                onClick={() => setModalTask(null)}
                className="rounded p-1 text-[var(--text-secondary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="sm:col-span-2">
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Task Title
                </label>
                <input
                  type="text"
                  required
                  value={modalTask.title ?? ""}
                  onChange={(e) =>
                    setModalTask({ ...modalTask, title: e.target.value })
                  }
                  placeholder="e.g. Solve Past Paper Structured Questions"
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={modalTask.description ?? ""}
                  onChange={(e) =>
                    setModalTask({ ...modalTask, description: e.target.value })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>

              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Term
                </label>
                <select
                  value={activeTermIdForModal}
                  onChange={(e) =>
                    setModalTask({
                      ...modalTask,
                      termId: e.target.value,
                      chapterId: null,
                      practiceCategoryId: null,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                >
                  {(data?.terms ?? []).map((t) => (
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
                  value={activeSubjIdForModal}
                  onChange={(e) =>
                    setModalTask({
                      ...modalTask,
                      subjectId: e.target.value,
                      chapterId: null,
                      practiceCategoryId: null,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                >
                  {(data?.subjects ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Chapter (optional)
                </label>
                <select
                  value={modalTask.chapterId ?? ""}
                  onChange={(e) =>
                    setModalTask({
                      ...modalTask,
                      chapterId: e.target.value || null,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                >
                  <option value="">General Subject Task</option>
                  {modalChapters.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Practice Category (optional)
                </label>
                <select
                  value={modalTask.practiceCategoryId ?? ""}
                  onChange={(e) =>
                    setModalTask({
                      ...modalTask,
                      practiceCategoryId: e.target.value || null,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                >
                  <option value="">None</option>
                  {modalCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Priority
                </label>
                <select
                  value={modalTask.priority ?? "medium"}
                  onChange={(e) =>
                    setModalTask({
                      ...modalTask,
                      priority: e.target.value as TaskPriority,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                >
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </div>

              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Start Date
                </label>
                <input
                  type="date"
                  value={modalTask.startDate ?? ""}
                  onChange={(e) =>
                    setModalTask({
                      ...modalTask,
                      startDate: e.target.value || null,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>

              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Planned Finish Date (reschedulable)
                </label>
                <input
                  type="date"
                  value={modalTask.dueDate ?? ""}
                  onChange={(e) =>
                    setModalTask({
                      ...modalTask,
                      dueDate: e.target.value || null,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalTask(null)}
                className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save Task"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}


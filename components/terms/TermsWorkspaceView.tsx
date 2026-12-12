"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Circle,
  Edit3,
  FolderPlus,
  Layers,
  ListChecks,
  Plus,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import {
  Card,
  EmptyState,
  PageHeader,
  PriorityBadge,
  ProgressBar,
  SubjectBadge,
  TaskStatusBadge,
  TermStatusBadge,
} from "@/components/shared/UI";
import {
  buildTermSummaries,
  calculateChapterProgress,
  calculateChaptersGroupProgress,
  isTaskOverdue,
} from "@/lib/analytics/calculations";
import {
  COMBINED_MATHS_SECTIONS,
  SUBJECTS,
  type SubjectSlug,
} from "@/lib/constants/subjects";
import { toColomboDateString } from "@/lib/date/colombo";
import type { AcademicWorkspaceData } from "@/lib/db/repository";
import type {
  ChapterLearningStatus,
  ChapterRecord,
  SectionKey,
  TaskPriority,
  TaskRecord,
  TaskStatus,
  TermRecord,
} from "@/types";

export function TermsWorkspaceView() {
  const [workspace, setWorkspace] = useState<AcademicWorkspaceData | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // Null = Term Directory view; UUID = Opened inside that specific Term
  const [openedTermId, setOpenedTermId] = useState<string | null>(null);
  const [selectedSubjectSlug, setSelectedSubjectSlug] =
    useState<SubjectSlug>("physics");
  const [mathSection, setMathSection] = useState<
    "pure-mathematics" | "applied-mathematics"
  >("pure-mathematics");

  const [newChapterName, setNewChapterName] = useState("");
  const [newCategoryName, setNewCategoryName] = useState("");
  const [showColumnManager, setShowColumnManager] = useState(false);

  const [editingTerm, setEditingTerm] = useState<TermRecord | null>(null);
  const [editingChapter, setEditingChapter] = useState<ChapterRecord | null>(
    null
  );

  // Inside-Term Task Adding state
  const [showTermTaskForm, setShowTermTaskForm] = useState(false);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [taskSubjectId, setTaskSubjectId] = useState("");
  const [taskChapterId, setTaskChapterId] = useState("");
  const [taskPracticeCatId, setTaskPracticeCatId] = useState("");
  const [taskPriority, setTaskPriority] = useState<TaskPriority>("medium");
  const [taskDueDate, setTaskDueDate] = useState("");
  const [termTaskSubjectFilter, setTermTaskSubjectFilter] = useState("all");

  const loadWorkspace = useCallback(async () => {
    try {
      const res = await fetch("/api/academics", { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to load academic terms.");
      }
      const json = (await res.json()) as AcademicWorkspaceData;
      setWorkspace(json);
      setError("");

      // If user navigated via /terms?term=1, open that Term immediately
      const params = new URLSearchParams(window.location.search);
      const termNumParam = params.get("term");
      if (termNumParam) {
        const matched = json.terms.find(
          (t) => String(t.termNumber) === termNumParam
        );
        if (matched) {
          setOpenedTermId(matched.id);
          window.history.replaceState({}, "", "/terms");
        }
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load academic terms."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void loadWorkspace();
    }, 0);
    return () => clearTimeout(id);
  }, [loadWorkspace]);

  const todayDate = toColomboDateString();
  const termSummaries = workspace
    ? buildTermSummaries({
        terms: workspace.terms,
        subjects: workspace.subjects,
        termSubjects: workspace.termSubjects,
        chapters: workspace.chapters,
        categories: workspace.practiceCategories,
        tasks: workspace.tasks,
        sessions: workspace.studySessions,
        todayDate,
      })
    : [];

  const overallYearProgress =
    termSummaries.length > 0
      ? Math.round(
          termSummaries.reduce((sum, t) => sum + t.progressPercent, 0) /
            termSummaries.length
        )
      : 0;

  const activeTerm = openedTermId
    ? workspace?.terms.find((t) => t.id === openedTermId)
    : undefined;
  const activeTermSummary = openedTermId
    ? termSummaries.find((t) => t.id === openedTermId)
    : undefined;
  const activeSubject = workspace?.subjects.find(
    (s) => s.slug === selectedSubjectSlug
  );
  const activeTermSubject = workspace?.termSubjects.find(
    (ts) => ts.termId === openedTermId && ts.subjectId === activeSubject?.id
  );

  const effectiveTaskSubjectId =
    taskSubjectId || activeSubject?.id || workspace?.subjects[0]?.id || "";

  const activeSectionKey: SectionKey =
    selectedSubjectSlug === "combined-mathematics" ? mathSection : "main";

  const sectionCategories = (workspace?.practiceCategories ?? [])
    .filter(
      (c) =>
        c.termSubjectId === activeTermSubject?.id &&
        c.sectionKey === activeSectionKey
    )
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const sectionChapters = (workspace?.chapters ?? [])
    .filter(
      (c) =>
        c.termSubjectId === activeTermSubject?.id &&
        c.sectionKey === activeSectionKey
    )
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const sectionProgress = calculateChaptersGroupProgress(
    sectionChapters,
    sectionCategories,
    workspace?.tasks ?? []
  );

  const termTasks = (workspace?.tasks ?? []).filter(
    (t) =>
      t.termId === openedTermId &&
      (termTaskSubjectFilter === "all" || t.subjectId === termTaskSubjectFilter)
  );

  const subjectById = new Map((workspace?.subjects ?? []).map((s) => [s.id, s]));
  const chapterById = new Map((workspace?.chapters ?? []).map((c) => [c.id, c]));
  const categoryById = new Map(
    (workspace?.practiceCategories ?? []).map((c) => [c.id, c])
  );

  const taskFormTermSubject = (workspace?.termSubjects ?? []).find(
    (ts) => ts.termId === openedTermId && ts.subjectId === effectiveTaskSubjectId
  );
  const taskFormChapters = (workspace?.chapters ?? []).filter(
    (ch) => ch.termSubjectId === taskFormTermSubject?.id
  );
  const taskFormCategories = (workspace?.practiceCategories ?? []).filter(
    (cat) => cat.termSubjectId === taskFormTermSubject?.id
  );

  const handleOpenTerm = (termId: string) => {
    setOpenedTermId(termId);
    setShowTermTaskForm(false);
    setTermTaskSubjectFilter("all");
    if (activeSubject?.id) setTaskSubjectId(activeSubject.id);
    setTaskChapterId("");
    setTaskPracticeCatId("");
  };

  const handleAddChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChapterName.trim() || !activeTermSubject) return;
    const res = await fetch("/api/chapters", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        termSubjectId: activeTermSubject.id,
        sectionKey: activeSectionKey,
        name: newChapterName.trim(),
      }),
    });
    if (res.ok) {
      setNewChapterName("");
      await loadWorkspace();
    }
  };

  const handleToggleChapterCategory = async (
    chapter: ChapterRecord,
    categoryId: string
  ) => {
    const nextMap = {
      ...(chapter.categoryCompletions ?? {}),
      [categoryId]: !(chapter.categoryCompletions?.[categoryId] === true),
    };
    await fetch(`/api/chapters/${chapter.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ categoryCompletions: nextMap }),
    });
    await loadWorkspace();
  };

  const handleMoveChapter = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= sectionChapters.length) return;
    const ids = sectionChapters.map((c) => c.id);
    const [item] = ids.splice(index, 1);
    ids.splice(targetIdx, 0, item);
    await fetch("/api/chapters", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderedIds: ids }),
    });
    await loadWorkspace();
  };

  const handleDeleteChapter = async (id: string) => {
    await fetch(`/api/chapters/${id}`, { method: "DELETE" });
    await loadWorkspace();
  };

  const handleAddPracticeCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim() || !activeTermSubject) return;
    const res = await fetch("/api/practice-categories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        termSubjectId: activeTermSubject.id,
        sectionKey: activeSectionKey,
        name: newCategoryName.trim(),
      }),
    });
    if (res.ok) {
      setNewCategoryName("");
      await loadWorkspace();
    }
  };

  const handleRenameCategory = async (id: string, name: string) => {
    if (!name.trim()) return;
    await fetch(`/api/practice-categories/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim() }),
    });
    await loadWorkspace();
  };

  const handleDeleteCategory = async (id: string) => {
    await fetch(`/api/practice-categories/${id}`, { method: "DELETE" });
    await loadWorkspace();
  };

  const handleSaveTerm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTerm) return;
    await fetch(`/api/terms/${editingTerm.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: editingTerm.name,
        status: editingTerm.status,
        startDate: editingTerm.startDate || null,
        completionDate: editingTerm.completionDate || null,
        targetStartDate: editingTerm.targetStartDate || null,
        targetEndDate: editingTerm.targetEndDate || null,
      }),
    });
    setEditingTerm(null);
    await loadWorkspace();
  };

  const handleSaveChapterModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingChapter) return;
    await fetch(`/api/chapters/${editingChapter.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: editingChapter.name,
        learningStatus: editingChapter.learningStatus,
        notes: editingChapter.notes,
        targetDate: editingChapter.targetDate || null,
      }),
    });
    setEditingChapter(null);
    await loadWorkspace();
  };

  const handleCreateTermTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTerm || !taskTitle.trim()) return;
    const subjectId = effectiveTaskSubjectId;
    if (!subjectId) return;

    const res = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        termId: activeTerm.id,
        subjectId,
        chapterId: taskChapterId || null,
        practiceCategoryId: taskPracticeCatId || null,
        title: taskTitle.trim(),
        description: taskDescription.trim(),
        priority: taskPriority,
        dueDate: taskDueDate || null,
      }),
    });
    if (res.ok) {
      setTaskTitle("");
      setTaskDescription("");
      setTaskChapterId("");
      setTaskPracticeCatId("");
      setTaskDueDate("");
      setShowTermTaskForm(false);
      await loadWorkspace();
    }
  };

  const handleToggleTask = async (task: TaskRecord) => {
    const nextStatus: TaskStatus =
      task.status === "completed" ? "not_started" : "completed";
    await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadWorkspace();
  };

  const handleDeleteTask = async (id: string) => {
    await fetch(`/api/tasks/${id}`, { method: "DELETE" });
    await loadWorkspace();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          activeTerm
            ? `${activeTerm.name} Workspace`
            : "Academic Terms & Syllabus Planner"
        }
        subtitle={
          activeTerm
            ? `Academic Terms / ${activeTerm.name} · Manage subjects, chapters, practice milestones, and term tasks.`
            : `Academic Year → Term → Subject → Chapter → Task · Overall Progress: ${overallYearProgress}%`
        }
        actions={
          activeTerm ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setOpenedTermId(null)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--bg-elevated)]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>All 6 Terms</span>
              </button>
              <button
                type="button"
                onClick={() => setEditingTerm(activeTerm)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--bg-elevated)]"
              >
                <Edit3 className="h-3.5 w-3.5" />
                <span>Edit Term</span>
              </button>
            </div>
          ) : null
        }
      />

      {error && (
        <Card className="border-rose-500/40 bg-rose-500/10 space-y-3">
          <div className="text-sm font-semibold text-rose-700 dark:text-rose-300">
            Could not load Academic Terms from database
          </div>
          <p className="text-xs text-rose-600 dark:text-rose-200">{error}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadWorkspace();
            }}
            className="rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            Retry
          </button>
        </Card>
      )}

      {loading && !workspace && !error && (
        <Card>
          <p className="py-10 text-center text-sm text-[var(--text-secondary)]">
            Loading the six academic terms...
          </p>
        </Card>
      )}

      {/* Directory View: 6 Term Cards */}
      {!activeTerm && !loading && !error && termSummaries.length === 0 && (
        <EmptyState
          title="No academic terms returned"
          description="Verify your database setup and click Retry to seed Term 1 through Term 6."
          action={
            <button
              type="button"
              onClick={() => {
                setLoading(true);
                void loadWorkspace();
              }}
              className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              Retry
            </button>
          }
        />
      )}

      {!activeTerm && termSummaries.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {termSummaries.map((term) => {
            const rawTerm = workspace?.terms.find((t) => t.id === term.id);
            return (
              <div
                key={term.id}
                onClick={() => handleOpenTerm(term.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleOpenTerm(term.id);
                  }
                }}
                className="group cursor-pointer rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 transition-all hover:border-blue-500/60 hover:bg-[var(--bg-elevated)]/40"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-base font-semibold">{term.name}</span>
                    <TermStatusBadge status={term.status} />
                  </div>
                  {rawTerm && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingTerm(rawTerm);
                      }}
                      aria-label={`Edit ${term.name}`}
                      className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="mt-3">
                  <ProgressBar value={term.progressPercent} showLabel />
                </div>

                <div className="mt-4 grid grid-cols-4 gap-1 text-[11px]">
                  <div>
                    <span className="text-[var(--text-muted)] block">
                      Chapters
                    </span>
                    <span className="font-semibold tabular-nums">
                      {term.chapterCount}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)] block">Tasks</span>
                    <span className="font-semibold tabular-nums">
                      {term.completedTasks}/{term.totalTasks}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)] block">
                      Overdue
                    </span>
                    <span
                      className={`font-semibold tabular-nums ${
                        term.overdueTasks > 0 ? "text-rose-400" : ""
                      }`}
                    >
                      {term.overdueTasks}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)] block">Hours</span>
                    <span className="font-semibold tabular-nums">
                      {term.studyHours.toFixed(1)}h
                    </span>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>Start: {term.startDate ?? "Not started"}</span>
                  <span className="inline-flex items-center gap-1 font-medium text-blue-400 group-hover:translate-x-0.5 transition-transform">
                    <span>Open Term</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Opened Term Workspace */}
      {activeTerm && activeTermSummary && (
        <div className="space-y-6">
          {/* Term Summary Header Strip */}
          <Card className="grid grid-cols-2 sm:grid-cols-5 gap-4 items-center">
            <div>
              <div className="text-[11px] text-[var(--text-muted)]">Status</div>
              <div className="mt-1">
                <TermStatusBadge status={activeTerm.status} />
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--text-muted)]">
                Term Progress
              </div>
              <div className="mt-1.5">
                <ProgressBar
                  value={activeTermSummary.progressPercent}
                  showLabel
                />
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--text-muted)]">
                Chapters / Tasks
              </div>
              <div className="mt-1 text-sm font-semibold tabular-nums">
                {activeTermSummary.chapterCount} ch ·{" "}
                {activeTermSummary.completedTasks}/
                {activeTermSummary.totalTasks} tasks
              </div>
            </div>
            <div>
              <div className="text-[11px] text-[var(--text-muted)]">
                Actual Dates
              </div>
              <div className="mt-1 text-xs tabular-nums">
                {activeTerm.startDate ?? "Not started"} →{" "}
                {activeTerm.completionDate ?? "Ongoing"}
              </div>
            </div>
            <div className="flex justify-start sm:justify-end gap-2">
              {activeTerm.status === "not_started" && (
                <button
                  type="button"
                  onClick={async () => {
                    await fetch(`/api/terms/${activeTerm.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ status: "active" }),
                    });
                    await loadWorkspace();
                  }}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                >
                  Activate Term
                </button>
              )}
              {activeTerm.status === "active" && (
                <button
                  type="button"
                  onClick={async () => {
                    await fetch(`/api/terms/${activeTerm.id}`, {
                      method: "PATCH",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ status: "completed" }),
                    });
                    await loadWorkspace();
                  }}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                >
                  Mark Completed
                </button>
              )}
            </div>
          </Card>

          {/* 1. Term Tasks Section (Directly inside the opened Term) */}
          <Card className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2">
                <ListChecks className="h-4 w-4 text-blue-400" />
                <div>
                  <h2 className="text-base font-semibold">
                    Tasks inside {activeTerm.name}
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Add and manage tasks directly inside {activeTerm.name} across Physics, Chemistry, and Combined Mathematics.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={termTaskSubjectFilter}
                  onChange={(e) => setTermTaskSubjectFilter(e.target.value)}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs"
                >
                  <option value="all">All Subjects</option>
                  {(workspace?.subjects ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    if (activeSubject?.id) setTaskSubjectId(activeSubject.id);
                    setShowTermTaskForm((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Task in {activeTerm.name}</span>
                </button>
              </div>
            </div>

            {/* Inline Task Adding Form inside Term */}
            {showTermTaskForm && (
              <form
                onSubmit={handleCreateTermTask}
                className="rounded-xl border border-blue-500/30 bg-[var(--bg-elevated)] p-4 space-y-3 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-sm">
                    New Task in {activeTerm.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowTermTaskForm(false)}
                    className="rounded p-1 text-[var(--text-secondary)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <div className="sm:col-span-2 lg:col-span-3">
                    <label className="block mb-1 text-[var(--text-secondary)]">
                      Task Title
                    </label>
                    <input
                      type="text"
                      required
                      autoFocus
                      value={taskTitle}
                      onChange={(e) => setTaskTitle(e.target.value)}
                      placeholder="e.g. Complete Newton's Laws Past Paper MCQs"
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2"
                    />
                  </div>

                  <div>
                    <label className="block mb-1 text-[var(--text-secondary)]">
                      Subject
                    </label>
                    <select
                      value={effectiveTaskSubjectId}
                      onChange={(e) => {
                        setTaskSubjectId(e.target.value);
                        setTaskChapterId("");
                        setTaskPracticeCatId("");
                      }}
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2"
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
                      Chapter (optional)
                    </label>
                    <select
                      value={taskChapterId}
                      onChange={(e) => setTaskChapterId(e.target.value)}
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2"
                    >
                      <option value="">General Subject Task</option>
                      {taskFormChapters.map((c) => (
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
                      value={taskPracticeCatId}
                      onChange={(e) => setTaskPracticeCatId(e.target.value)}
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2"
                    >
                      <option value="">None</option>
                      {taskFormCategories.map((c) => (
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
                      value={taskPriority}
                      onChange={(e) =>
                        setTaskPriority(e.target.value as TaskPriority)
                      }
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                      <option value="urgent">Urgent</option>
                    </select>
                  </div>

                  <div>
                    <label className="block mb-1 text-[var(--text-secondary)]">
                      Due Date (optional)
                    </label>
                    <input
                      type="date"
                      value={taskDueDate}
                      onChange={(e) => setTaskDueDate(e.target.value)}
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2"
                    />
                  </div>

                  <div>
                    <label className="block mb-1 text-[var(--text-secondary)]">
                      Description (optional)
                    </label>
                    <input
                      type="text"
                      value={taskDescription}
                      onChange={(e) => setTaskDescription(e.target.value)}
                      placeholder="Notes or page numbers..."
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2"
                    />
                  </div>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowTermTaskForm(false)}
                    className="rounded-xl border border-[var(--border-subtle)] px-3.5 py-2"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-xl bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700"
                  >
                    Save Task
                  </button>
                </div>
              </form>
            )}

            {/* Term Task List */}
            {termTasks.length === 0 ? (
              <EmptyState
                title={`No tasks in ${activeTerm.name} yet`}
                description="Click 'Add Task' above or '+ task' inside any chapter column to create your first task in this term."
              />
            ) : (
              <div className="space-y-2">
                {termTasks.map((task) => {
                  const subj = subjectById.get(task.subjectId);
                  const chap = task.chapterId
                    ? chapterById.get(task.chapterId)
                    : null;
                  const cat = task.practiceCategoryId
                    ? categoryById.get(task.practiceCategoryId)
                    : null;
                  const overdue = isTaskOverdue(task, todayDate);

                  return (
                    <div
                      key={task.id}
                      className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 rounded-xl border p-3 ${
                        overdue
                          ? "border-rose-500/35 bg-rose-500/5"
                          : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50"
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <button
                          type="button"
                          onClick={() => handleToggleTask(task)}
                          aria-label={`Toggle ${task.title}`}
                          className="mt-0.5 text-[var(--text-secondary)] hover:text-emerald-400"
                        >
                          {task.status === "completed" ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                          ) : (
                            <Circle className="h-4 w-4" />
                          )}
                        </button>
                        <div>
                          <div
                            className={`text-xs font-semibold ${
                              task.status === "completed"
                                ? "line-through text-[var(--text-muted)]"
                                : ""
                            }`}
                          >
                            {task.title}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                            {subj && (
                              <SubjectBadge slug={subj.slug as SubjectSlug} />
                            )}
                            <TaskStatusBadge
                              status={task.status}
                              isOverdue={overdue}
                            />
                            <PriorityBadge priority={task.priority} />
                            {chap && (
                              <span className="text-[var(--text-secondary)]">
                                {chap.name}
                              </span>
                            )}
                            {cat && (
                              <span className="text-[var(--text-muted)]">
                                · {cat.name}
                              </span>
                            )}
                            {task.dueDate && (
                              <span
                                className={
                                  overdue
                                    ? "font-medium text-rose-400"
                                    : "text-[var(--text-muted)]"
                                }
                              >
                                Due {task.dueDate}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 self-end sm:self-center">
                        <select
                          value={task.status}
                          onChange={async (e) => {
                            await fetch(`/api/tasks/${task.id}`, {
                              method: "PATCH",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({ status: e.target.value }),
                            });
                            await loadWorkspace();
                          }}
                          className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                        >
                          <option value="not_started">Not Started</option>
                          <option value="in_progress">In Progress</option>
                          <option value="completed">Completed</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => handleDeleteTask(task.id)}
                          aria-label="Delete task"
                          className="rounded p-1 text-rose-400 hover:bg-rose-500/10"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* 2. Subject & Chapter Planner inside Opened Term */}
          <Card className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
              <div>
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-blue-400" />
                  <h2 className="text-base font-semibold">
                    {activeTerm.name} — Subject & Chapter Planner
                  </h2>
                </div>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Enter your exact chapter names and customize practice columns freely.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-[var(--text-secondary)]">
                  Section Progress:
                </span>
                <span className="text-sm font-bold tabular-nums text-blue-400">
                  {sectionProgress}%
                </span>
              </div>
            </div>

            {/* Subject Tabs */}
            <div className="flex flex-wrap gap-2">
              {(
                ["physics", "chemistry", "combined-mathematics"] as SubjectSlug[]
              ).map((slug) => {
                const theme = SUBJECTS[slug];
                const active = selectedSubjectSlug === slug;
                return (
                  <button
                    key={slug}
                    type="button"
                    onClick={() => setSelectedSubjectSlug(slug)}
                    className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition-all ${
                      active
                        ? "text-white shadow-sm"
                        : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                    style={
                      active
                        ? {
                            backgroundColor: theme.hex,
                            borderColor: theme.hex,
                          }
                        : undefined
                    }
                  >
                    <span>{theme.name}</span>
                  </button>
                );
              })}
            </div>

            {/* Combined Mathematics Sub-tabs */}
            {selectedSubjectSlug === "combined-mathematics" && (
              <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1">
                {COMBINED_MATHS_SECTIONS.map((sec) => (
                  <button
                    key={sec.slug}
                    type="button"
                    onClick={() => setMathSection(sec.slug)}
                    className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                      mathSection === sec.slug
                        ? "bg-violet-600 text-white"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {sec.name}
                  </button>
                ))}
              </div>
            )}

            {/* Add Chapter & Customize Columns */}
            <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center sm:justify-between">
              <form
                onSubmit={handleAddChapter}
                className="flex flex-1 max-w-md gap-2"
              >
                <input
                  type="text"
                  value={newChapterName}
                  onChange={(e) => setNewChapterName(e.target.value)}
                  placeholder="Enter exact chapter name..."
                  className="flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  <span>Add Chapter</span>
                </button>
              </form>

              <button
                type="button"
                onClick={() => setShowColumnManager((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs font-medium hover:bg-[var(--bg-muted)]"
              >
                <Settings2 className="h-3.5 w-3.5" />
                <span>Customize Practice Columns</span>
              </button>
            </div>

            {showColumnManager && (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/70 p-4 space-y-3">
                <div className="text-xs font-semibold">
                  Practice Categories (Columns)
                </div>
                <div className="flex flex-wrap gap-2">
                  {sectionCategories.map((cat) => (
                    <div
                      key={cat.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs"
                    >
                      <input
                        type="text"
                        defaultValue={cat.name}
                        onBlur={(e) => {
                          if (e.target.value !== cat.name) {
                            handleRenameCategory(cat.id, e.target.value);
                          }
                        }}
                        className="w-28 bg-transparent outline-none font-medium"
                      />
                      <button
                        type="button"
                        onClick={() => handleDeleteCategory(cat.id)}
                        aria-label={`Delete ${cat.name}`}
                        className="text-rose-400 hover:text-rose-300"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
                <form
                  onSubmit={handleAddPracticeCategory}
                  className="flex gap-2 max-w-sm"
                >
                  <input
                    type="text"
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    placeholder="New practice column (e.g. Revision)"
                    className="flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs outline-none"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                  >
                    Add Column
                  </button>
                </form>
              </div>
            )}

            {sectionChapters.length === 0 ? (
              <EmptyState
                title="No chapters entered yet"
                description="Add your exact syllabus chapter names above to track Theory, Teacher Questions, Past Papers, Term Papers, MCQs, and tasks."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                      <th className="py-2.5 pr-3 font-semibold min-w-[180px]">
                        Chapter
                      </th>
                      {sectionCategories.map((cat) => (
                        <th
                          key={cat.id}
                          className="py-2.5 px-2.5 text-center font-semibold min-w-[95px]"
                        >
                          {cat.name}
                        </th>
                      ))}
                      <th className="py-2.5 px-2.5 font-semibold min-w-[110px]">
                        Progress
                      </th>
                      <th className="py-2.5 pl-2.5 text-right font-semibold min-w-[120px]">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {sectionChapters.map((chapter, idx) => {
                      const chTasks = (workspace?.tasks ?? []).filter(
                        (t) => t.chapterId === chapter.id
                      );
                      const chProgress = calculateChapterProgress(
                        chapter,
                        sectionCategories,
                        chTasks
                      );
                      return (
                        <tr
                          key={chapter.id}
                          className="hover:bg-[var(--bg-elevated)]/40 transition-colors"
                        >
                          <td className="py-3 pr-3">
                            <div className="font-semibold text-[var(--text-primary)]">
                              {chapter.name}
                            </div>
                            <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                              {chTasks.length > 0
                                ? `${chTasks.filter((t) => t.status === "completed").length}/${chTasks.length} tasks`
                                : "No tasks yet"}
                              {chapter.targetDate
                                ? ` · Target ${chapter.targetDate}`
                                : ""}
                            </div>
                          </td>

                          {sectionCategories.map((cat) => {
                            const checked =
                              chapter.categoryCompletions?.[cat.id] === true;
                            const catTasks = chTasks.filter(
                              (t) => t.practiceCategoryId === cat.id
                            );
                            return (
                              <td
                                key={cat.id}
                                className="py-3 px-2.5 text-center"
                              >
                                <div className="flex flex-col items-center gap-1">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      handleToggleChapterCategory(
                                        chapter,
                                        cat.id
                                      )
                                    }
                                    aria-label={`${chapter.name} - ${cat.name}`}
                                    className="h-5 w-5 accent-emerald-500 cursor-pointer"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (activeSubject) {
                                        setTaskSubjectId(activeSubject.id);
                                      }
                                      setTaskChapterId(chapter.id);
                                      setTaskPracticeCatId(cat.id);
                                      setShowTermTaskForm(true);
                                    }}
                                    className="text-[10px] text-[var(--text-muted)] hover:text-blue-400"
                                  >
                                    {catTasks.length > 0
                                      ? `${catTasks.filter((t) => t.status === "completed").length}/${catTasks.length} task`
                                      : "+ task"}
                                  </button>
                                </div>
                              </td>
                            );
                          })}

                          <td className="py-3 px-2.5">
                            <ProgressBar
                              value={chProgress}
                              colorHex={
                                SUBJECTS[selectedSubjectSlug]?.hex ?? "#3b82f6"
                              }
                              showLabel
                            />
                          </td>

                          <td className="py-3 pl-2.5">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => handleMoveChapter(idx, -1)}
                                disabled={idx === 0}
                                aria-label="Move up"
                                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] disabled:opacity-30"
                              >
                                <ArrowUp className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleMoveChapter(idx, 1)}
                                disabled={idx === sectionChapters.length - 1}
                                aria-label="Move down"
                                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] disabled:opacity-30"
                              >
                                <ArrowDown className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingChapter(chapter)}
                                aria-label="Edit chapter"
                                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteChapter(chapter.id)}
                                aria-label="Delete chapter"
                                className="rounded p-1 text-rose-400 hover:bg-rose-500/10"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Edit Term Modal */}
      {editingTerm && (
        <div
          onClick={() => setEditingTerm(null)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveTerm}
            className="w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Edit {editingTerm.name}</h3>
              <button
                type="button"
                onClick={() => setEditingTerm(null)}
                className="rounded p-1 text-[var(--text-secondary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Term Name
                </label>
                <input
                  type="text"
                  required
                  value={editingTerm.name}
                  onChange={(e) =>
                    setEditingTerm({ ...editingTerm, name: e.target.value })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>
              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Status
                </label>
                <select
                  value={editingTerm.status}
                  onChange={(e) =>
                    setEditingTerm({
                      ...editingTerm,
                      status: e.target.value as TermRecord["status"],
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                >
                  <option value="not_started">Not Started</option>
                  <option value="active">Active</option>
                  <option value="completed">Completed</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 text-[var(--text-secondary)]">
                    Start Date
                  </label>
                  <input
                    type="date"
                    value={editingTerm.startDate ?? ""}
                    onChange={(e) =>
                      setEditingTerm({
                        ...editingTerm,
                        startDate: e.target.value || null,
                      })
                    }
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block mb-1 text-[var(--text-secondary)]">
                    Completion Date
                  </label>
                  <input
                    type="date"
                    value={editingTerm.completionDate ?? ""}
                    onChange={(e) =>
                      setEditingTerm({
                        ...editingTerm,
                        completionDate: e.target.value || null,
                      })
                    }
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingTerm(null)}
                className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Save Term</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Chapter Modal */}
      {editingChapter && (
        <div
          onClick={() => setEditingChapter(null)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveChapterModal}
            className="w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Edit Chapter</h3>
              <button
                type="button"
                onClick={() => setEditingChapter(null)}
                className="rounded p-1 text-[var(--text-secondary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Chapter Name
                </label>
                <input
                  type="text"
                  required
                  value={editingChapter.name}
                  onChange={(e) =>
                    setEditingChapter({
                      ...editingChapter,
                      name: e.target.value,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 text-[var(--text-secondary)]">
                    Learning Status
                  </label>
                  <select
                    value={editingChapter.learningStatus}
                    onChange={(e) =>
                      setEditingChapter({
                        ...editingChapter,
                        learningStatus: e.target
                          .value as ChapterLearningStatus,
                      })
                    }
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                  >
                    <option value="not_started">Not Started</option>
                    <option value="in_progress">In Progress</option>
                    <option value="completed">Completed</option>
                  </select>
                </div>
                <div>
                  <label className="block mb-1 text-[var(--text-secondary)]">
                    Target Date
                  </label>
                  <input
                    type="date"
                    value={editingChapter.targetDate ?? ""}
                    onChange={(e) =>
                      setEditingChapter({
                        ...editingChapter,
                        targetDate: e.target.value || null,
                      })
                    }
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                  />
                </div>
              </div>
              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Notes
                </label>
                <textarea
                  rows={3}
                  value={editingChapter.notes}
                  onChange={(e) =>
                    setEditingChapter({
                      ...editingChapter,
                      notes: e.target.value,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingChapter(null)}
                className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
              >
                Save Chapter
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

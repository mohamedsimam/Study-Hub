"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Circle,
  CornerDownRight,
  Edit3,
  FolderPlus,
  History,
  Layers,
  ListChecks,
  Plus,
  Repeat,
  RotateCcw,
  Save,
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
import { UnitPaperTables } from "@/components/terms/UnitPaperTables";
import {
  buildTermSummaries,
  calculateChapterOrParentProgress,
  calculateChapterProgress,
  calculateChaptersGroupProgress,
  isTaskOverdue,
} from "@/lib/analytics/calculations";
import {
  ACTIVE_SUBJECT_SLUGS,
  SUBJECTS,
  type ActiveSubjectSlug,
  type SubjectSlug,
} from "@/lib/constants/subjects";
import { toColomboDateString } from "@/lib/date/colombo";
import type { AcademicWorkspaceData } from "@/lib/db/repository";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import type {
  ChapterLearningStatus,
  ChapterRecord,
  ChapterUnitRecord,
  PracticeCategoryRecord,
  TaskPriority,
  TaskRecord,
  TaskStatus,
  TermRecord,
} from "@/types";

async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    return body?.error || fallback;
  } catch {
    return fallback;
  }
}

export function TermsWorkspaceView() {
  const [workspace, setWorkspace] = useState<AcademicWorkspaceData | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [openedTermId, setOpenedTermId] = useState<string | null>(null);
  const [selectedSubjectSlug, setSelectedSubjectSlug] =
    useState<ActiveSubjectSlug>("physics");

  // Unit & Chapter state
  const [newUnitName, setNewUnitName] = useState("");
  const [newUnitNumber, setNewUnitNumber] = useState("");
  const [chapterDraftByUnit, setChapterDraftByUnit] = useState<
    Record<string, string>
  >({});
  const [subchapterParentId, setSubchapterParentId] = useState<string | null>(
    null
  );
  const [subchapterDraft, setSubchapterDraft] = useState("");
  const [newCategoryName, setNewCategoryName] = useState("");
  const [categoryNameDrafts, setCategoryNameDrafts] = useState<
    Record<string, string>
  >({});
  const [showColumnManager, setShowColumnManager] = useState(false);

  const [editingTerm, setEditingTerm] = useState<TermRecord | null>(null);
  const [editingUnit, setEditingUnit] = useState<ChapterUnitRecord | null>(null);
  const [editingChapter, setEditingChapter] = useState<ChapterRecord | null>(
    null
  );

  // Chapter Tasks Modal (open directly from chapter table without scrolling away)
  const [taskModalChapterId, setTaskModalChapterId] = useState<string | null>(
    null
  );
  const [modalTaskTitle, setModalTaskTitle] = useState("");
  const [modalTaskCategoryId, setModalTaskCategoryId] = useState("");
  const [modalTaskPriority, setModalTaskPriority] =
    useState<TaskPriority>("medium");
  const [modalTaskStartDate, setModalTaskStartDate] = useState("");
  const [modalTaskDueDate, setModalTaskDueDate] = useState("");
  const [modalTaskDesc, setModalTaskDesc] = useState("");

  // Inside-Term Task Adding & Task History state
  const [showTermTaskForm, setShowTermTaskForm] = useState(false);
  const [termTaskTab, setTermTaskTab] = useState<"active" | "history">(
    "active"
  );
  const [revisionNotice, setRevisionNotice] = useState("");
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [taskSubjectId, setTaskSubjectId] = useState("");
  const [taskChapterId, setTaskChapterId] = useState("");
  const [taskPracticeCatId, setTaskPracticeCatId] = useState("");
  const [taskPriority, setTaskPriority] = useState<TaskPriority>("medium");
  const [taskStartDate, setTaskStartDate] = useState("");
  const [taskDueDate, setTaskDueDate] = useState("");
  const [termTaskSubjectFilter, setTermTaskSubjectFilter] = useState("all");

  // Serialize rapid chapter & task checkbox clicks so multi-ticking never drops a tick
  const mutationChainRef = useRef<Promise<void>>(Promise.resolve());

  const loadWorkspace = useCallback(async () => {
    try {
      const res = await fetch("/api/academics", { cache: "no-store" });
      if (!res.ok) {
        throw new Error(
          await readApiError(res, "Failed to load academic terms.")
        );
      }
      const json = (await res.json()) as AcademicWorkspaceData;
      setWorkspace(json);
      setError("");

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

  // Keep task statuses (start-date auto-activation, overdue, chapter sync) fresh.
  useLiveRefresh(loadWorkspace, 20000);

  const todayDate = toColomboDateString();
  const termSummaries = workspace
    ? buildTermSummaries({
        terms: workspace.terms,
        subjects: workspace.subjects,
        termSubjects: workspace.termSubjects,
        chapterUnits: workspace.chapterUnits,
        unitPaperEntries: workspace.unitPaperEntries ?? [],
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

  const sectionCategories = (workspace?.practiceCategories ?? [])
    .filter((c) => c.termSubjectId === activeTermSubject?.id)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const sectionUnits = (workspace?.chapterUnits ?? [])
    .filter((u) => u.termSubjectId === activeTermSubject?.id)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const sectionAllChapters = (workspace?.chapters ?? [])
    .filter((c) => c.termSubjectId === activeTermSubject?.id)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const sectionProgress = calculateChaptersGroupProgress(
    sectionAllChapters,
    sectionCategories,
    workspace?.tasks ?? []
  );

  const termTasks = (workspace?.tasks ?? []).filter(
    (t) =>
      t.termId === openedTermId &&
      (termTaskSubjectFilter === "all" || t.subjectId === termTaskSubjectFilter)
  );
  const activeTermTasks = termTasks.filter((t) => t.status !== "completed");
  const completedTermTasks = [
    ...termTasks.filter((t) => t.status === "completed"),
  ].sort((a, b) =>
    (b.completedAt ?? b.updatedAt).localeCompare(a.completedAt ?? a.updatedAt)
  );
  const visibleTermTasks =
    termTaskTab === "history" ? completedTermTasks : activeTermTasks;

  const subjectById = new Map((workspace?.subjects ?? []).map((s) => [s.id, s]));
  const chapterById = new Map((workspace?.chapters ?? []).map((c) => [c.id, c]));
  const unitById = new Map((workspace?.chapterUnits ?? []).map((u) => [u.id, u]));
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

  const modalChapter = taskModalChapterId
    ? chapterById.get(taskModalChapterId) ?? null
    : null;
  const modalChapterTermSubject = modalChapter
    ? (workspace?.termSubjects ?? []).find(
        (ts) => ts.id === modalChapter.termSubjectId
      )
    : undefined;
  const modalChapterCategories = modalChapter
    ? (workspace?.practiceCategories ?? [])
        .filter((c) => c.termSubjectId === modalChapter.termSubjectId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
    : [];
  const modalChapterTasks = modalChapter
    ? (workspace?.tasks ?? []).filter((t) => t.chapterId === modalChapter.id)
    : [];

  const handleOpenTerm = (termId: string) => {
    setOpenedTermId(termId);
    setActionError("");
    setShowTermTaskForm(false);
    setTermTaskSubjectFilter("all");
    if (activeSubject?.id) setTaskSubjectId(activeSubject.id);
    setTaskChapterId("");
    setTaskPracticeCatId("");
  };

  // --- UNIT ACTIONS ---
  const handleAddUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError("");
    const rawName = newUnitName.trim();
    if (!rawName) {
      setActionError("Please enter a unit name before adding.");
      return;
    }
    if (!activeTermSubject) {
      setActionError(
        `Could not find subject workspace for ${SUBJECTS[selectedSubjectSlug].name}. Please run data/supabase-setup.sql and reload.`
      );
      return;
    }
    // Optional unit number chosen by the user (e.g. 01, 02, 03). No default numbering.
    const unitNo = newUnitNumber.trim();
    let unitName = rawName;
    if (unitNo && !/^unit\s/i.test(rawName)) {
      const padded = /^\d+$/.test(unitNo) ? unitNo.padStart(2, "0") : unitNo;
      unitName = `Unit ${padded} — ${rawName}`;
    }
    setBusyKey("add-unit");
    try {
      const res = await fetch("/api/chapter-units", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          termSubjectId: activeTermSubject.id,
          sectionKey: "main",
          name: unitName,
        }),
      });
      if (!res.ok) {
        setActionError(await readApiError(res, "Failed to add unit."));
        return;
      }
      setNewUnitName("");
      setNewUnitNumber("");
      await loadWorkspace();
    } catch {
      setActionError("Network error while creating unit.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUnit || !editingUnit.name.trim()) return;
    setActionError("");
    try {
      const res = await fetch(`/api/chapter-units/${editingUnit.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editingUnit.name.trim(),
          notes: editingUnit.notes,
        }),
      });
      if (!res.ok) {
        setActionError(await readApiError(res, "Failed to update unit."));
        return;
      }
      setEditingUnit(null);
      await loadWorkspace();
    } catch {
      setActionError("Network error while saving unit.");
    }
  };

  const handleMoveUnit = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= sectionUnits.length) return;
    setActionError("");
    const ids = sectionUnits.map((u) => u.id);
    const [item] = ids.splice(index, 1);
    ids.splice(targetIdx, 0, item);

    // Optimistic reorder
    setWorkspace((prev) => {
      if (!prev) return prev;
      const orderMap = new Map(ids.map((id, i) => [id, i + 1]));
      return {
        ...prev,
        chapterUnits: prev.chapterUnits.map((u) =>
          orderMap.has(u.id) ? { ...u, sortOrder: orderMap.get(u.id)! } : u
        ),
      };
    });

    try {
      const res = await fetch("/api/chapter-units", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: ids }),
      });
      if (!res.ok) {
        setActionError(await readApiError(res, "Failed to reorder units."));
      }
      await loadWorkspace();
    } catch {
      setActionError("Network error while reordering units.");
    }
  };

  const handleDeleteUnit = async (id: string) => {
    setActionError("");
    try {
      const res = await fetch(`/api/chapter-units/${id}`, { method: "DELETE" });
      if (!res.ok) {
        setActionError(await readApiError(res, "Failed to delete unit."));
        return;
      }
      await loadWorkspace();
    } catch {
      setActionError("Network error while deleting unit.");
    }
  };

  // --- CHAPTER & SUBCHAPTER ACTIONS ---
  const handleAddChapterUnderUnit = async (
    e: React.FormEvent,
    unitId: string
  ) => {
    e.preventDefault();
    setActionError("");
    const name = (chapterDraftByUnit[unitId] ?? "").trim();
    if (!name || !activeTermSubject) return;
    setBusyKey(`add-ch-${unitId}`);
    try {
      const res = await fetch("/api/chapters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          termSubjectId: activeTermSubject.id,
          sectionKey: "main",
          unitId,
          parentChapterId: null,
          name,
        }),
      });
      if (!res.ok) {
        setActionError(await readApiError(res, "Failed to add chapter."));
        return;
      }
      setChapterDraftByUnit((prev) => ({ ...prev, [unitId]: "" }));
      await loadWorkspace();
    } catch {
      setActionError("Network error while creating chapter.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleAddSubchapter = async (
    e: React.FormEvent,
    parentChapter: ChapterRecord
  ) => {
    e.preventDefault();
    setActionError("");
    const name = subchapterDraft.trim();
    if (!name || !activeTermSubject) return;
    setBusyKey(`add-sub-${parentChapter.id}`);
    try {
      const res = await fetch("/api/chapters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          termSubjectId: activeTermSubject.id,
          sectionKey: parentChapter.sectionKey,
          unitId: parentChapter.unitId,
          parentChapterId: parentChapter.id,
          name,
        }),
      });
      if (!res.ok) {
        setActionError(await readApiError(res, "Failed to add subchapter."));
        return;
      }
      setSubchapterDraft("");
      setSubchapterParentId(null);
      await loadWorkspace();
    } catch {
      setActionError("Network error while creating subchapter.");
    } finally {
      setBusyKey(null);
    }
  };

  // Optimistic + serialized per-checkbox atomic patch so rapid multi-ticking works reliably
  const handleToggleChapterCategory = (
    chapter: ChapterRecord,
    categoryId: string
  ) => {
    setActionError("");
    const nextValue = !(chapter.categoryCompletions?.[categoryId] === true);

    setWorkspace((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        chapters: prev.chapters.map((c) =>
          c.id === chapter.id
            ? {
                ...c,
                categoryCompletions: {
                  ...(c.categoryCompletions ?? {}),
                  [categoryId]: nextValue,
                },
              }
            : c
        ),
      };
    });

    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const res = await fetch(`/api/chapters/${chapter.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            categoryCompletionsPatch: { [categoryId]: nextValue },
          }),
        });
        if (!res.ok) {
          setActionError(
            await readApiError(res, "Failed to save practice checkbox.")
          );
          await loadWorkspace();
        }
      } catch {
        setActionError("Network error while saving practice checkbox.");
        await loadWorkspace();
      }
    });
  };

  const handleToggleChapter347Complete = async (chapter: ChapterRecord) => {
    setActionError("");
    const nextStatus: ChapterLearningStatus =
      chapter.learningStatus === "completed" ? "in_progress" : "completed";
    setBusyKey(`347-${chapter.id}`);
    try {
      const res = await fetch(`/api/chapters/${chapter.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          learningStatus: nextStatus,
          completedDate: nextStatus === "completed" ? todayDate : null,
        }),
      });
      if (!res.ok) {
        setActionError(
          await readApiError(res, "Failed to update chapter completion.")
        );
        return;
      }
      if (nextStatus === "completed") {
        setRevisionNotice(
          `Completed "${chapter.name}" and scheduled 3-4-7 Revision #1 (Day +3) in Active Tasks.`
        );
      } else {
        setRevisionNotice("");
      }
      await loadWorkspace();
    } catch {
      setActionError("Network error while updating chapter status.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleMoveSiblingChapters = async (
    siblings: ChapterRecord[],
    index: number,
    direction: -1 | 1
  ) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= siblings.length) return;
    setActionError("");
    const ids = siblings.map((c) => c.id);
    const [item] = ids.splice(index, 1);
    ids.splice(targetIdx, 0, item);

    // Optimistic reorder
    setWorkspace((prev) => {
      if (!prev) return prev;
      const orderMap = new Map(ids.map((id, i) => [id, i + 1]));
      return {
        ...prev,
        chapters: prev.chapters.map((c) =>
          orderMap.has(c.id) ? { ...c, sortOrder: orderMap.get(c.id)! } : c
        ),
      };
    });

    try {
      const res = await fetch("/api/chapters", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: ids }),
      });
      if (!res.ok) {
        setActionError(await readApiError(res, "Failed to reorder chapters."));
      }
      await loadWorkspace();
    } catch {
      setActionError("Network error while reordering chapters.");
    }
  };

  const handleDeleteChapter = async (id: string) => {
    setActionError("");
    try {
      const res = await fetch(`/api/chapters/${id}`, { method: "DELETE" });
      if (!res.ok) {
        setActionError(await readApiError(res, "Failed to delete chapter."));
        return;
      }
      await loadWorkspace();
    } catch {
      setActionError("Network error while deleting chapter.");
    }
  };

  // --- PRACTICE CATEGORY ACTIONS ---
  const handleAddPracticeCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim() || !activeTermSubject) return;
    setActionError("");
    setBusyKey("add-category");
    try {
      const res = await fetch("/api/practice-categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          termSubjectId: activeTermSubject.id,
          sectionKey: "main",
          name: newCategoryName.trim(),
        }),
      });
      if (!res.ok) {
        setActionError(
          await readApiError(res, "Failed to add practice column.")
        );
        return;
      }
      setNewCategoryName("");
      await loadWorkspace();
    } catch {
      setActionError("Network error while adding practice column.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleRenameCategory = async (id: string, rawName: string) => {
    const trimmed = rawName.trim();
    if (!trimmed) {
      setActionError("Practice column name cannot be empty.");
      return;
    }
    const current = sectionCategories.find((c) => c.id === id);
    if (current && current.name === trimmed) return;

    setActionError("");
    setBusyKey(`cat-save-${id}`);
    try {
      const res = await fetch(`/api/practice-categories/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (!res.ok) {
        setActionError(await readApiError(res, "Failed to rename column."));
        return;
      }
      setCategoryNameDrafts((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await loadWorkspace();
    } catch {
      setActionError("Network error while renaming practice column.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleMoveCategory = async (
    cats: PracticeCategoryRecord[],
    index: number,
    direction: -1 | 1
  ) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= cats.length) return;
    setActionError("");
    const ids = cats.map((c) => c.id);
    const [item] = ids.splice(index, 1);
    ids.splice(targetIdx, 0, item);

    setWorkspace((prev) => {
      if (!prev) return prev;
      const orderMap = new Map(ids.map((id, i) => [id, i + 1]));
      return {
        ...prev,
        practiceCategories: prev.practiceCategories.map((c) =>
          orderMap.has(c.id) ? { ...c, sortOrder: orderMap.get(c.id)! } : c
        ),
      };
    });

    try {
      const res = await fetch("/api/practice-categories", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderedIds: ids }),
      });
      if (!res.ok) {
        setActionError(
          await readApiError(res, "Failed to reorder practice columns.")
        );
      }
      await loadWorkspace();
    } catch {
      setActionError("Network error while reordering practice columns.");
    }
  };

  const handleDeleteCategory = async (id: string) => {
    setActionError("");
    setBusyKey(`cat-del-${id}`);
    try {
      const res = await fetch(`/api/practice-categories/${id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setActionError(await readApiError(res, "Failed to delete column."));
        return;
      }
      setCategoryNameDrafts((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      await loadWorkspace();
    } catch {
      setActionError("Network error while deleting practice column.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveTerm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTerm) return;
    setActionError("");
    const res = await fetch(`/api/terms/${editingTerm.id}`, {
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
    if (!res.ok) {
      setActionError(await readApiError(res, "Failed to save term."));
      return;
    }
    setEditingTerm(null);
    await loadWorkspace();
  };

  const handleSaveChapterModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingChapter) return;
    setActionError("");
    const res = await fetch(`/api/chapters/${editingChapter.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        unitId: editingChapter.unitId,
        name: editingChapter.name,
        learningStatus: editingChapter.learningStatus,
        completedDate:
          editingChapter.learningStatus === "completed"
            ? editingChapter.completedDate || todayDate
            : editingChapter.completedDate,
        notes: editingChapter.notes,
        targetDate: editingChapter.targetDate || null,
      }),
    });
    if (!res.ok) {
      setActionError(await readApiError(res, "Failed to save chapter."));
      return;
    }
    setEditingChapter(null);
    await loadWorkspace();
  };

  const handleCreateTermTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTerm || !taskTitle.trim()) return;
    const subjectId = effectiveTaskSubjectId;
    if (!subjectId) return;
    setActionError("");
    if (taskStartDate && taskDueDate && taskStartDate > taskDueDate) {
      setActionError("Start Date must be on or before the Planned Finish Date.");
      return;
    }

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
        startDate: taskStartDate || null,
        dueDate: taskDueDate || null,
      }),
    });
    if (!res.ok) {
      setActionError(await readApiError(res, "Failed to save task."));
      return;
    }
    setTaskTitle("");
    setTaskDescription("");
    setTaskChapterId("");
    setTaskPracticeCatId("");
    setTaskStartDate("");
    setTaskDueDate("");
    setShowTermTaskForm(false);
    await loadWorkspace();
  };

  const handleCreateModalChapterTask = async (
    e: React.FormEvent,
    keepOpen: boolean
  ) => {
    e.preventDefault();
    if (!modalChapter || !modalChapterTermSubject || !modalTaskTitle.trim()) {
      return;
    }
    setActionError("");
    setBusyKey("modal-add-task");
    try {
      if (
        modalTaskStartDate &&
        modalTaskDueDate &&
        modalTaskStartDate > modalTaskDueDate
      ) {
        setActionError(
          "Start Date must be on or before the Planned Finish Date."
        );
        return;
      }
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          termId: modalChapterTermSubject.termId,
          subjectId: modalChapterTermSubject.subjectId,
          chapterId: modalChapter.id,
          practiceCategoryId: modalTaskCategoryId || null,
          title: modalTaskTitle.trim(),
          description: modalTaskDesc.trim(),
          priority: modalTaskPriority,
          startDate: modalTaskStartDate || null,
          dueDate: modalTaskDueDate || null,
        }),
      });
      if (!res.ok) {
        setActionError(await readApiError(res, "Failed to add chapter task."));
        return;
      }
      setModalTaskTitle("");
      setModalTaskDesc("");
      setModalTaskStartDate("");
      setModalTaskDueDate("");
      if (!keepOpen) {
        setTaskModalChapterId(null);
      }
      await loadWorkspace();
    } catch {
      setActionError("Network error while adding chapter task.");
    } finally {
      setBusyKey(null);
    }
  };

  // Optimistic + serialized task update so rapid completion/restores move to Task History & trigger 3-4-7 reliably
  const handleSetTaskStatus = (task: TaskRecord, nextStatus: TaskStatus) => {
    setActionError("");
    setRevisionNotice("");
    const completedAt =
      nextStatus === "completed" ? new Date().toISOString() : null;

    setWorkspace((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        tasks: prev.tasks.map((t) =>
          t.id === task.id
            ? {
                ...t,
                status: nextStatus,
                completedAt,
              }
            : t
        ),
      };
    });

    mutationChainRef.current = mutationChainRef.current.then(async () => {
      try {
        const res = await fetch(`/api/tasks/${task.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        });
        if (!res.ok) {
          setActionError(
            await readApiError(res, "Failed to update task status.")
          );
          await loadWorkspace();
          return;
        }
        if (nextStatus === "completed" && task.revisionChapterId) {
          if (task.revisionStage === 1) {
            setRevisionNotice(
              `Completed "${task.title}" (moved to Task History) and scheduled 3-4-7 Revision #2 (Day +4) in Active Tasks.`
            );
          } else if (task.revisionStage === 2) {
            setRevisionNotice(
              `Completed "${task.title}" (moved to Task History) and scheduled 3-4-7 Revision #3 (Day +7) in Active Tasks.`
            );
          } else if (task.revisionStage === 3) {
            setRevisionNotice(
              `Completed "${task.title}" (moved to Task History) — full 3-4-7 revision cycle closed!`
            );
          }
        }
        await loadWorkspace();
      } catch {
        setActionError("Network error while updating task status.");
        await loadWorkspace();
      }
    });
  };

  const handleToggleTask = (task: TaskRecord) => {
    const nextStatus: TaskStatus =
      task.status === "completed" ? "not_started" : "completed";
    handleSetTaskStatus(task, nextStatus);
  };

  const handleDeleteTask = async (id: string) => {
    setActionError("");
    const res = await fetch(`/api/tasks/${id}`, { method: "DELETE" });
    if (!res.ok) {
      setActionError(await readApiError(res, "Failed to delete task."));
      return;
    }
    await loadWorkspace();
  };

  const formatChapterLabel = (ch: ChapterRecord) => {
    const unit = ch.unitId ? unitById.get(ch.unitId) : null;
    const parent = ch.parentChapterId
      ? chapterById.get(ch.parentChapterId)
      : null;
    return [unit?.name, parent?.name, ch.name].filter(Boolean).join(" › ");
  };

  const openChapterTasksModal = (chapterId: string, categoryId = "") => {
    setTaskModalChapterId(chapterId);
    setModalTaskCategoryId(categoryId);
    setModalTaskTitle("");
    setModalTaskDesc("");
    setModalTaskDueDate("");
    setModalTaskPriority("medium");
  };

  const renderChapterRow = (
    chapter: ChapterRecord,
    siblings: ChapterRecord[],
    idx: number,
    isSubchapter: boolean,
    hasSubchapters = false
  ) => {
    const chTasks = (workspace?.tasks ?? []).filter(
      (t) => t.chapterId === chapter.id
    );
    const revTasks = (workspace?.tasks ?? [])
      .filter((t) => t.revisionChapterId === chapter.id && t.revisionStage)
      .sort((a, b) => (a.revisionStage ?? 0) - (b.revisionStage ?? 0));
    const nextRev = revTasks.find((t) => t.status !== "completed");
    const chProgress = hasSubchapters
      ? calculateChapterOrParentProgress(
          chapter,
          sectionAllChapters,
          sectionCategories,
          workspace?.tasks ?? []
        )
      : calculateChapterProgress(chapter, sectionCategories, chTasks);

    return (
      <React.Fragment key={chapter.id}>
        <tr
          className={`transition-colors ${
            isSubchapter
              ? "bg-[var(--bg-elevated)]/25 hover:bg-[var(--bg-elevated)]/55"
              : "hover:bg-[var(--bg-elevated)]/40"
          }`}
        >
          <td className={`py-3 pr-3 ${isSubchapter ? "pl-7" : ""}`}>
            <div className="flex items-start gap-2">
              {isSubchapter && (
                <CornerDownRight className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[var(--text-muted)]" />
              )}
              <div>
                <div className="font-semibold text-[var(--text-primary)] flex flex-wrap items-center gap-1.5">
                  <span>{chapter.name}</span>
                  {chapter.learningStatus === "completed" && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" />
                      Completed {chapter.completedDate ?? ""}
                    </span>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-[var(--text-muted)]">
                  <button
                    type="button"
                    onClick={() => openChapterTasksModal(chapter.id)}
                    className="underline decoration-dotted hover:text-blue-500"
                  >
                    {chTasks.length > 0
                      ? `${chTasks.filter((t) => t.status === "completed").length}/${chTasks.length} tasks`
                      : "Manage tasks (0)"}
                  </button>
                  {chapter.targetDate && <span>· Target {chapter.targetDate}</span>}
                  {revTasks.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:text-violet-300">
                      <Repeat className="h-2.5 w-2.5" />
                      {nextRev
                        ? `3-4-7 Rev #${nextRev.revisionStage} due ${nextRev.dueDate}`
                        : `3-4-7 Complete (${revTasks.length}/3)`}
                    </span>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyKey === `347-${chapter.id}`}
                    onClick={() => void handleToggleChapter347Complete(chapter)}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                      chapter.learningStatus === "completed"
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "border-blue-500/35 bg-blue-500/10 text-blue-700 dark:text-blue-300 hover:bg-blue-500/20"
                    }`}
                  >
                    <Repeat className="h-3 w-3" />
                    <span>
                      {chapter.learningStatus === "completed"
                        ? "Completed (3-4-7 Active)"
                        : "Complete & Start 3-4-7"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openChapterTasksModal(chapter.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    <ListChecks className="h-3 w-3" />
                    <span>Tasks ({chTasks.length})</span>
                  </button>
                  {!isSubchapter && (
                    <button
                      type="button"
                      onClick={() => {
                        setSubchapterParentId((cur) =>
                          cur === chapter.id ? null : chapter.id
                        );
                        setSubchapterDraft("");
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <Plus className="h-3 w-3" />
                      <span>Subchapter</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </td>

          {sectionCategories.map((cat) => {
            if (hasSubchapters) {
              return (
                <td
                  key={cat.id}
                  className="py-3 px-2.5 text-center text-[11px] text-[var(--text-muted)]"
                  title="Practice progress is tracked on the subchapters below"
                >
                  —
                </td>
              );
            }
            const checked = chapter.categoryCompletions?.[cat.id] === true;
            const catTasks = chTasks.filter(
              (t) => t.practiceCategoryId === cat.id
            );
            return (
              <td key={cat.id} className="py-3 px-2.5 text-center">
                <div className="flex flex-col items-center gap-1">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() =>
                      handleToggleChapterCategory(chapter, cat.id)
                    }
                    aria-label={`${chapter.name} - ${cat.name}`}
                    className="h-5 w-5 accent-emerald-500 cursor-pointer"
                  />
                  <button
                    type="button"
                    onClick={() => openChapterTasksModal(chapter.id, cat.id)}
                    className="text-[10px] text-[var(--text-muted)] hover:text-blue-500"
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
              colorHex={SUBJECTS[selectedSubjectSlug]?.hex ?? "#3b82f6"}
              showLabel
            />
          </td>

          <td className="py-3 pl-2.5">
            <div className="flex items-center justify-end gap-1">
              <button
                type="button"
                onClick={() =>
                  void handleMoveSiblingChapters(siblings, idx, -1)
                }
                disabled={idx === 0}
                aria-label="Move up"
                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] disabled:opacity-30"
              >
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void handleMoveSiblingChapters(siblings, idx, 1)}
                disabled={idx === siblings.length - 1}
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
                onClick={() => void handleDeleteChapter(chapter.id)}
                aria-label="Delete chapter"
                className="rounded p-1 text-rose-500 hover:bg-rose-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </td>
        </tr>

        {/* Inline Subchapter Add Row */}
        {!isSubchapter && subchapterParentId === chapter.id && (
          <tr className="bg-blue-500/5">
            <td colSpan={sectionCategories.length + 3} className="py-2.5 px-7">
              <form
                onSubmit={(e) => void handleAddSubchapter(e, chapter)}
                className="flex flex-wrap items-center gap-2"
              >
                <CornerDownRight className="h-3.5 w-3.5 text-blue-500" />
                <input
                  type="text"
                  autoFocus
                  required
                  value={subchapterDraft}
                  onChange={(e) => setSubchapterDraft(e.target.value)}
                  placeholder={`New subchapter under "${chapter.name}"...`}
                  className="flex-1 min-w-[200px] rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  disabled={busyKey === `add-sub-${chapter.id}`}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {busyKey === `add-sub-${chapter.id}`
                    ? "Adding..."
                    : "Add Subchapter"}
                </button>
                <button
                  type="button"
                  onClick={() => setSubchapterParentId(null)}
                  className="rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-xs"
                >
                  Cancel
                </button>
              </form>
            </td>
          </tr>
        )}
      </React.Fragment>
    );
  };

  const renderChapterGroupTable = (
    parentChapters: ChapterRecord[],
    allPool: ChapterRecord[]
  ) => (
    <div className="overflow-x-auto">
      <table className="w-full text-left border-collapse text-xs">
        <thead>
          <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
            <th className="py-2.5 pr-3 font-semibold min-w-[240px]">
              Chapter / Subchapter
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
          {parentChapters.map((chapter, idx) => {
            const subchapters = allPool
              .filter((c) => c.parentChapterId === chapter.id)
              .sort((a, b) => a.sortOrder - b.sortOrder);
            return (
              <React.Fragment key={chapter.id}>
                {renderChapterRow(
                  chapter,
                  parentChapters,
                  idx,
                  false,
                  subchapters.length > 0
                )}
                {subchapters.map((sub, sIdx) =>
                  renderChapterRow(sub, subchapters, sIdx, true, false)
                )}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  const unassignedChapters = sectionAllChapters.filter(
    (c) => !c.unitId && !c.parentChapterId
  );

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
            ? `Academic Terms / ${activeTerm.name} · Term → Subject → Unit → Chapter → Subchapter → Task (3-4-7 Spaced Repetition).`
            : `Academic Year → Term → Subject → Unit → Chapter → Subchapter → Task · Overall Progress: ${overallYearProgress}%`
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

      {actionError && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-700 dark:text-rose-300 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError("")}
            aria-label="Dismiss error"
            className="rounded p-0.5 hover:bg-rose-500/15"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {revisionNotice && (
        <div className="rounded-xl border border-violet-500/40 bg-violet-500/10 p-3.5 text-xs text-violet-700 dark:text-violet-300 flex items-start justify-between gap-3">
          <div className="flex items-start gap-2">
            <Repeat className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{revisionNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setRevisionNotice("")}
            aria-label="Dismiss notice"
            className="rounded p-0.5 hover:bg-violet-500/15"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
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

                <div className="mt-3 space-y-2">
                  <div>
                    <div className="text-[10px] text-[var(--text-muted)] mb-0.5">
                      Term Done
                    </div>
                    <ProgressBar value={term.progressPercent} showLabel />
                  </div>
                  <div>
                    <div className="text-[10px] text-[var(--text-muted)] mb-0.5">
                      Past Papers (20 yrs/unit)
                    </div>
                    <ProgressBar
                      value={term.pastPaperProgressPercent}
                      colorHex="#8b5cf6"
                      heightClass="h-1.5"
                      showLabel
                    />
                  </div>
                  <div>
                    <div className="text-[10px] text-[var(--text-muted)] mb-0.5">
                      Term Papers (3 yrs/unit)
                    </div>
                    <ProgressBar
                      value={term.termPaperProgressPercent}
                      colorHex="#10b981"
                      heightClass="h-1.5"
                      showLabel
                    />
                  </div>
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
                        term.overdueTasks > 0
                          ? "text-rose-600 dark:text-rose-400"
                          : ""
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
                  <span className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400 group-hover:translate-x-0.5 transition-transform">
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
              <div className="mt-1.5 space-y-1.5">
                <ProgressBar
                  value={activeTermSummary.progressPercent}
                  showLabel
                />
                <ProgressBar
                  value={activeTermSummary.pastPaperProgressPercent}
                  colorHex="#8b5cf6"
                  heightClass="h-1.5"
                  showLabel
                />
                <ProgressBar
                  value={activeTermSummary.termPaperProgressPercent}
                  colorHex="#10b981"
                  heightClass="h-1.5"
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

          {/* 1. Term Tasks Section */}
          <Card className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-2">
                <ListChecks className="h-4 w-4 text-blue-500" />
                <div>
                  <h2 className="text-base font-semibold">
                    Tasks inside {activeTerm.name}
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Active tasks & 3-4-7 revisions move automatically to Task History when completed (Rev #1 → +4d Rev #2 → +7d Rev #3).
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setTermTaskTab("active")}
                    className={`rounded-lg px-3 py-1 font-medium transition-colors ${
                      termTaskTab === "active"
                        ? "bg-blue-600 text-white"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    Active ({activeTermTasks.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setTermTaskTab("history")}
                    className={`inline-flex items-center gap-1 rounded-lg px-3 py-1 font-medium transition-colors ${
                      termTaskTab === "history"
                        ? "bg-emerald-600 text-white"
                        : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <History className="h-3 w-3" />
                    <span>Task History ({completedTermTasks.length})</span>
                  </button>
                </div>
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
                    setTermTaskTab("active");
                    setShowTermTaskForm((v) => !v);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Task in {activeTerm.name}</span>
                </button>
              </div>
            </div>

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
                      placeholder="e.g. Complete Newton's Laws Past Papers"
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
                      Chapter / Subchapter (optional)
                    </label>
                    <select
                      value={taskChapterId}
                      onChange={(e) => setTaskChapterId(e.target.value)}
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2"
                    >
                      <option value="">General Subject Task</option>
                      {taskFormChapters.map((c) => (
                        <option key={c.id} value={c.id}>
                          {formatChapterLabel(c)}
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
                      Start Date (optional)
                    </label>
                    <input
                      type="date"
                      value={taskStartDate}
                      onChange={(e) => setTaskStartDate(e.target.value)}
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2"
                    />
                  </div>

                  <div>
                    <label className="block mb-1 text-[var(--text-secondary)]">
                      Planned Finish Date (optional)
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

            {visibleTermTasks.length === 0 ? (
              <EmptyState
                title={
                  termTaskTab === "history"
                    ? `No completed tasks in ${activeTerm.name} Task History yet`
                    : `No active tasks in ${activeTerm.name}`
                }
                description={
                  termTaskTab === "history"
                    ? "Completed tasks and finished 3-4-7 revisions move here automatically."
                    : completedTermTasks.length > 0
                      ? `All current tasks are completed — view ${completedTermTasks.length} item(s) in Task History, or add a new task.`
                      : "Click 'Add Task' above, '+ task' inside any chapter column, or complete a chapter to schedule 3-4-7 revisions."
                }
              />
            ) : (
              <div className="space-y-2">
                {visibleTermTasks.map((task) => {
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
                          aria-label={
                            task.status === "completed"
                              ? `Restore ${task.title}`
                              : `Complete ${task.title}`
                          }
                          className="mt-0.5 text-[var(--text-secondary)] hover:text-emerald-500"
                        >
                          {task.status === "completed" ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-500" />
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
                            {task.revisionStage && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-violet-500/35 bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
                                <Repeat className="h-3 w-3" />
                                3-4-7 Rev #{task.revisionStage}
                                {task.status === "completed" &&
                                task.revisionStage === 3
                                  ? " · Cycle Closed"
                                  : ""}
                              </span>
                            )}
                            <TaskStatusBadge
                              status={task.status}
                              isOverdue={overdue}
                            />
                            <PriorityBadge priority={task.priority} />
                            {chap && (
                              <span className="text-[var(--text-secondary)]">
                                {formatChapterLabel(chap)}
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
                                    ? "font-medium text-rose-600 dark:text-rose-400"
                                    : "text-[var(--text-muted)]"
                                }
                              >
                                Due {task.dueDate}
                              </span>
                            )}
                            {task.status === "completed" && task.completedAt && (
                              <span className="text-emerald-600 dark:text-emerald-400">
                                Completed{" "}
                                {toColomboDateString(
                                  new Date(task.completedAt)
                                )}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 self-end sm:self-center">
                        {task.status === "completed" ? (
                          <button
                            type="button"
                            onClick={() =>
                              handleSetTaskStatus(task, "not_started")
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          >
                            <RotateCcw className="h-3 w-3" />
                            <span>Restore</span>
                          </button>
                        ) : (
                          <select
                            value={task.status}
                            onChange={(e) =>
                              handleSetTaskStatus(
                                task,
                                e.target.value as TaskStatus
                              )
                            }
                            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                          >
                            <option value="not_started">Not Started</option>
                            <option value="in_progress">In Progress</option>
                            <option value="completed">Completed</option>
                          </select>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleDeleteTask(task.id)}
                          aria-label="Delete task"
                          className="rounded p-1 text-rose-500 hover:bg-rose-500/10"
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

          {/* 2. Subject, Unit, Chapter & Subchapter Planner */}
          <Card className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-[var(--border-subtle)]">
              <div>
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-blue-500" />
                  <h2 className="text-base font-semibold">
                    {activeTerm.name} — Units, Chapters & Subchapters
                  </h2>
                </div>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Step 1: Add a Unit. Step 2: Add Chapters under that Unit. Step 3: Optionally add Subchapters and reorder any level.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-[var(--text-secondary)]">
                  Subject Progress:
                </span>
                <span className="text-sm font-bold tabular-nums text-blue-600 dark:text-blue-400">
                  {sectionProgress}%
                </span>
              </div>
            </div>

            {/* 4 Subject Tabs: Physics | Chemistry | Pure Mathematics | Applied Mathematics */}
            <div className="flex flex-wrap gap-2">
              {ACTIVE_SUBJECT_SLUGS.map((slug) => {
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

            {/* Add Unit + Customize Practice Columns */}
            <div className="flex flex-col sm:flex-row gap-2.5 sm:items-center sm:justify-between">
              <form
                onSubmit={handleAddUnit}
                className="flex flex-1 max-w-md gap-2"
              >
                <input
                  type="text"
                  inputMode="numeric"
                  value={newUnitNumber}
                  onChange={(e) => setNewUnitNumber(e.target.value)}
                  placeholder="No. (01)"
                  aria-label="Unit number"
                  className="w-20 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs outline-none focus:border-blue-500"
                />
                <input
                  type="text"
                  value={newUnitName}
                  onChange={(e) => setNewUnitName(e.target.value)}
                  placeholder="Step 1: Enter Unit name (e.g. Mechanics)..."
                  className="flex-1 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  disabled={busyKey === "add-unit"}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  <span>{busyKey === "add-unit" ? "Adding..." : "Add Unit"}</span>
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
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-semibold">
                    Practice Categories (Columns for {SUBJECTS[selectedSubjectSlug].name})
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Rename & click Save (or press Enter), reorder left/right, or remove columns.
                  </div>
                </div>
                {sectionCategories.length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    No practice columns yet. Add one below.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {sectionCategories.map((cat, idx) => {
                      const draftValue =
                        categoryNameDrafts[cat.id] ?? cat.name;
                      const isDirty =
                        draftValue.trim().length > 0 &&
                        draftValue.trim() !== cat.name;
                      return (
                        <div
                          key={cat.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-xs"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              void handleMoveCategory(sectionCategories, idx, -1)
                            }
                            disabled={idx === 0}
                            aria-label={`Move ${cat.name} left`}
                            className="rounded p-0.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] disabled:opacity-30"
                          >
                            <ArrowLeft className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleMoveCategory(sectionCategories, idx, 1)
                            }
                            disabled={idx === sectionCategories.length - 1}
                            aria-label={`Move ${cat.name} right`}
                            className="rounded p-0.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] disabled:opacity-30"
                          >
                            <ArrowRight className="h-3 w-3" />
                          </button>
                          <input
                            type="text"
                            value={draftValue}
                            onChange={(e) =>
                              setCategoryNameDrafts((prev) => ({
                                ...prev,
                                [cat.id]: e.target.value,
                              }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void handleRenameCategory(cat.id, draftValue);
                              }
                            }}
                            onBlur={() => {
                              if (isDirty) {
                                void handleRenameCategory(cat.id, draftValue);
                              }
                            }}
                            aria-label={`Column name ${cat.name}`}
                            className="w-32 sm:w-36 bg-transparent outline-none font-medium"
                          />
                          {isDirty && (
                            <button
                              type="button"
                              disabled={busyKey === `cat-save-${cat.id}`}
                              onClick={() =>
                                void handleRenameCategory(cat.id, draftValue)
                              }
                              aria-label={`Save ${cat.name}`}
                              className="inline-flex items-center gap-0.5 rounded bg-blue-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                            >
                              <Save className="h-2.5 w-2.5" />
                              <span>Save</span>
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busyKey === `cat-del-${cat.id}`}
                            onClick={() => void handleDeleteCategory(cat.id)}
                            aria-label={`Delete ${cat.name}`}
                            className="text-rose-500 hover:text-rose-400 disabled:opacity-50"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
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
                    disabled={busyKey === "add-category"}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
                  >
                    {busyKey === "add-category" ? "Adding..." : "Add Column"}
                  </button>
                </form>
              </div>
            )}

            {/* Units List */}
            {sectionUnits.length === 0 && unassignedChapters.length === 0 ? (
              <EmptyState
                title={`No units in ${SUBJECTS[selectedSubjectSlug].name} yet`}
                description="Start by adding a Unit above (e.g. Unit 01 — Mechanics), then add chapters and subchapters inside that unit."
              />
            ) : (
              <div className="space-y-4">
                {sectionUnits.map((unit, uIdx) => {
                  const unitPool = sectionAllChapters.filter(
                    (c) => c.unitId === unit.id
                  );
                  const unitParentChapters = unitPool
                    .filter((c) => !c.parentChapterId)
                    .sort((a, b) => a.sortOrder - b.sortOrder);
                  const unitProgress = calculateChaptersGroupProgress(
                    unitPool,
                    sectionCategories,
                    workspace?.tasks ?? []
                  );

                  return (
                    <div
                      key={unit.id}
                      className="rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-elevated)]/30 p-4 space-y-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-2.5 border-b border-[var(--border-subtle)]">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="text-sm font-bold text-[var(--text-primary)]">
                              {unit.name}
                            </h3>
                          </div>
                          {unit.notes && (
                            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                              {unit.notes}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <div className="w-28">
                            <ProgressBar
                              value={unitProgress}
                              colorHex={SUBJECTS[selectedSubjectSlug].hex}
                              showLabel
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleMoveUnit(uIdx, -1)}
                            disabled={uIdx === 0}
                            aria-label="Move unit up"
                            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] disabled:opacity-30"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleMoveUnit(uIdx, 1)}
                            disabled={uIdx === sectionUnits.length - 1}
                            aria-label="Move unit down"
                            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] disabled:opacity-30"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingUnit(unit)}
                            aria-label="Edit unit"
                            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteUnit(unit.id)}
                            aria-label="Delete unit"
                            className="rounded-lg p-1.5 text-rose-500 hover:bg-rose-500/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Add Chapter inside this Unit */}
                      <form
                        onSubmit={(e) => void handleAddChapterUnderUnit(e, unit.id)}
                        className="flex flex-wrap gap-2 max-w-lg"
                      >
                        <input
                          type="text"
                          value={chapterDraftByUnit[unit.id] ?? ""}
                          onChange={(e) =>
                            setChapterDraftByUnit((prev) => ({
                              ...prev,
                              [unit.id]: e.target.value,
                            }))
                          }
                          placeholder={`Add chapter under "${unit.name}"...`}
                          className="flex-1 min-w-[200px] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs outline-none focus:border-blue-500"
                        />
                        <button
                          type="submit"
                          disabled={busyKey === `add-ch-${unit.id}`}
                          className="inline-flex items-center gap-1 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          <span>
                            {busyKey === `add-ch-${unit.id}`
                              ? "Adding..."
                              : "Add Chapter"}
                          </span>
                        </button>
                      </form>

                      {unitParentChapters.length === 0 ? (
                        <p className="text-xs text-[var(--text-muted)] py-3">
                          No chapters in this unit yet. Add a chapter above.
                        </p>
                      ) : (
                        renderChapterGroupTable(unitParentChapters, unitPool)
                      )}

                      <UnitPaperTables
                        unitId={unit.id}
                        unitName={unit.name}
                        entries={workspace?.unitPaperEntries ?? []}
                        onError={(msg) => setActionError(msg)}
                        onEntriesSaved={(savedEntries) => {
                          setWorkspace((prev) => {
                            if (!prev) return prev;
                            const next = [...(prev.unitPaperEntries ?? [])];
                            for (const item of savedEntries) {
                              const idx = next.findIndex(
                                (p) =>
                                  p.unitId === item.unitId &&
                                  p.paperType === item.paperType &&
                                  p.rowIndex === item.rowIndex
                              );
                              if (idx >= 0) next[idx] = item;
                              else next.push(item);
                            }
                            return { ...prev, unitPaperEntries: next };
                          });
                        }}
                      />
                    </div>
                  );
                })}

                {unassignedChapters.length > 0 && (
                  <div className="rounded-2xl border border-dashed border-[var(--border-strong)] p-4 space-y-3">
                    <div className="text-xs font-semibold text-[var(--text-secondary)]">
                      Unassigned Chapters (Edit a chapter to move it into a Unit)
                    </div>
                    {renderChapterGroupTable(
                      unassignedChapters,
                      sectionAllChapters.filter((c) => !c.unitId)
                    )}
                  </div>
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Chapter Tasks Modal (Tick multiple tasks or add multiple tasks right in place) */}
      {modalChapter && (
        <div
          onClick={() => setTaskModalChapterId(null)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4 shadow-2xl max-h-[88vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-[var(--text-primary)]">
                  Tasks — {modalChapter.name}
                </h3>
                <p className="text-xs text-[var(--text-secondary)]">
                  Tick completed tasks or add new tasks under this{" "}
                  {modalChapter.parentChapterId ? "subchapter" : "chapter"}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTaskModalChapterId(null)}
                className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {modalChapterTasks.length > 0 && (
              <div className="space-y-3 max-h-60 overflow-y-auto pr-1">
                {revisionNotice && (
                  <div className="rounded-lg border border-violet-500/35 bg-violet-500/10 px-2.5 py-2 text-[11px] text-violet-700 dark:text-violet-300">
                    {revisionNotice}
                  </div>
                )}
                {modalChapterTasks.some((t) => t.status !== "completed") && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                      Active Tasks (
                      {
                        modalChapterTasks.filter(
                          (t) => t.status !== "completed"
                        ).length
                      }
                      )
                    </div>
                    {modalChapterTasks
                      .filter((t) => t.status !== "completed")
                      .map((t) => {
                        const cat = t.practiceCategoryId
                          ? categoryById.get(t.practiceCategoryId)
                          : null;
                        const overdue = isTaskOverdue(t, todayDate);
                        return (
                          <div
                            key={t.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-2.5 text-xs"
                          >
                            <button
                              type="button"
                              onClick={() => handleToggleTask(t)}
                              className="flex items-center gap-2 text-left min-w-0 flex-1"
                            >
                              <Circle className="h-4 w-4 shrink-0 text-[var(--text-secondary)]" />
                              <div className="min-w-0">
                                <div className="font-medium truncate">
                                  {t.title}
                                </div>
                                <div className="text-[10px] text-[var(--text-muted)] flex flex-wrap gap-1.5">
                                  {cat && <span>{cat.name}</span>}
                                  {t.revisionStage && (
                                    <span className="text-violet-600 dark:text-violet-300 font-semibold">
                                      3-4-7 Rev #{t.revisionStage}
                                    </span>
                                  )}
                                  {t.dueDate && (
                                    <span
                                      className={
                                        overdue
                                          ? "text-rose-500 font-medium"
                                          : ""
                                      }
                                    >
                                      Due {t.dueDate}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteTask(t.id)}
                              aria-label="Delete chapter task"
                              className="rounded p-1 text-rose-500 hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                  </div>
                )}
                {modalChapterTasks.some((t) => t.status === "completed") && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                      Task History (
                      {
                        modalChapterTasks.filter(
                          (t) => t.status === "completed"
                        ).length
                      }
                      )
                    </div>
                    {modalChapterTasks
                      .filter((t) => t.status === "completed")
                      .map((t) => {
                        const cat = t.practiceCategoryId
                          ? categoryById.get(t.practiceCategoryId)
                          : null;
                        return (
                          <div
                            key={t.id}
                            className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-2.5 text-xs"
                          >
                            <button
                              type="button"
                              onClick={() => handleToggleTask(t)}
                              className="flex items-center gap-2 text-left min-w-0 flex-1"
                            >
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                              <div className="min-w-0">
                                <div className="font-medium truncate line-through text-[var(--text-muted)]">
                                  {t.title}
                                </div>
                                <div className="text-[10px] text-[var(--text-muted)] flex flex-wrap gap-1.5">
                                  {cat && <span>{cat.name}</span>}
                                  {t.revisionStage && (
                                    <span className="text-violet-600 dark:text-violet-300 font-semibold">
                                      3-4-7 Rev #{t.revisionStage}
                                      {t.revisionStage === 3
                                        ? " · Cycle Closed"
                                        : ""}
                                    </span>
                                  )}
                                  {t.dueDate && <span>Due {t.dueDate}</span>}
                                </div>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteTask(t.id)}
                              aria-label="Delete chapter task"
                              className="rounded p-1 text-rose-500 hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            )}

            <form
              onSubmit={(e) => void handleCreateModalChapterTask(e, false)}
              className="space-y-3 border-t border-[var(--border-subtle)] pt-3 text-xs"
            >
              <div className="font-semibold">Add Task to {modalChapter.name}</div>
              <input
                type="text"
                required
                autoFocus
                value={modalTaskTitle}
                onChange={(e) => setModalTaskTitle(e.target.value)}
                placeholder="Task title (e.g. Solve 2019–2023 Past Paper Qs)..."
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                <select
                  value={modalTaskCategoryId}
                  onChange={(e) => setModalTaskCategoryId(e.target.value)}
                  className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-2"
                >
                  <option value="">General Chapter Task</option>
                  {modalChapterCategories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  value={modalTaskPriority}
                  onChange={(e) =>
                    setModalTaskPriority(e.target.value as TaskPriority)
                  }
                  className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-2"
                >
                  <option value="low">Low Priority</option>
                  <option value="medium">Medium Priority</option>
                  <option value="high">High Priority</option>
                  <option value="urgent">Urgent</option>
                </select>
                <input
                  type="date"
                  aria-label="Start Date"
                  title="Start Date"
                  value={modalTaskStartDate}
                  onChange={(e) => setModalTaskStartDate(e.target.value)}
                  className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-2"
                />
                <input
                  type="date"
                  aria-label="Planned Finish Date"
                  title="Planned Finish Date"
                  value={modalTaskDueDate}
                  onChange={(e) => setModalTaskDueDate(e.target.value)}
                  className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-2"
                />
              </div>
              <input
                type="text"
                value={modalTaskDesc}
                onChange={(e) => setModalTaskDesc(e.target.value)}
                placeholder="Optional description or page range..."
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
              />
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setTaskModalChapterId(null)}
                  className="rounded-xl border border-[var(--border-subtle)] px-3.5 py-2"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={busyKey === "modal-add-task" || !modalTaskTitle.trim()}
                  onClick={(e) => void handleCreateModalChapterTask(e, true)}
                  className="rounded-xl border border-blue-500/40 bg-blue-500/10 px-3.5 py-2 font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-500/20 disabled:opacity-50"
                >
                  Save &amp; Add Another
                </button>
                <button
                  type="submit"
                  disabled={busyKey === "modal-add-task"}
                  className="rounded-xl bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  Save Task
                </button>
              </div>
            </form>
          </div>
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

      {/* Edit Unit Modal */}
      {editingUnit && (
        <div
          onClick={() => setEditingUnit(null)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveUnit}
            className="w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Edit Unit</h3>
              <button
                type="button"
                onClick={() => setEditingUnit(null)}
                className="rounded p-1 text-[var(--text-secondary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Unit Name
                </label>
                <input
                  type="text"
                  required
                  value={editingUnit.name}
                  onChange={(e) =>
                    setEditingUnit({ ...editingUnit, name: e.target.value })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>
              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Unit Notes
                </label>
                <textarea
                  rows={2}
                  value={editingUnit.notes}
                  onChange={(e) =>
                    setEditingUnit({ ...editingUnit, notes: e.target.value })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingUnit(null)}
                className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
              >
                Save Unit
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Chapter / Subchapter Modal */}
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
              <h3 className="text-base font-semibold">
                Edit {editingChapter.parentChapterId ? "Subchapter" : "Chapter"}
              </h3>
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
                  Name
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

              {sectionUnits.length > 0 && !editingChapter.parentChapterId && (
                <div>
                  <label className="block mb-1 text-[var(--text-secondary)]">
                    Unit
                  </label>
                  <select
                    value={editingChapter.unitId ?? ""}
                    onChange={(e) =>
                      setEditingChapter({
                        ...editingChapter,
                        unitId: e.target.value || null,
                      })
                    }
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                  >
                    <option value="">Unassigned</option>
                    {sectionUnits.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block mb-1 text-[var(--text-secondary)]">
                    Learning Status (3-4-7 Trigger)
                  </label>
                  <select
                    value={editingChapter.learningStatus}
                    onChange={(e) => {
                      const nextSt = e.target.value as ChapterLearningStatus;
                      setEditingChapter({
                        ...editingChapter,
                        learningStatus: nextSt,
                        completedDate:
                          nextSt === "completed"
                            ? editingChapter.completedDate || todayDate
                            : editingChapter.completedDate,
                      });
                    }}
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

              {editingChapter.learningStatus === "completed" && (
                <div>
                  <label className="block mb-1 text-[var(--text-secondary)]">
                    Completion Date (Day 0 for 3-4-7 Revision)
                  </label>
                  <input
                    type="date"
                    value={editingChapter.completedDate ?? todayDate}
                    onChange={(e) =>
                      setEditingChapter({
                        ...editingChapter,
                        completedDate: e.target.value || todayDate,
                      })
                    }
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                  />
                  <p className="mt-1 text-[11px] text-violet-600 dark:text-violet-300">
                    Revision #1 is automatically scheduled +3 days after this date; completing #1 schedules #2 (+4 days), then #3 (+7 days).
                  </p>
                </div>
              )}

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
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

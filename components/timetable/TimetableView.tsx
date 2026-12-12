"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  CalendarClock,
  Edit3,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { Card, PageHeader, SubjectBadge } from "@/components/shared/UI";
import type { SubjectSlug } from "@/lib/constants/subjects";
import type {
  ChapterRecord,
  SubjectRecord,
  TermRecord,
  TermSubjectRecord,
  TimetableActivityType,
  TimetableSessionRecord,
} from "@/types";

const DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

const ACTIVITY_TYPES: Array<{ value: TimetableActivityType; label: string }> = [
  { value: "study", label: "Study Session" },
  { value: "past_papers", label: "Classes / Past Papers" },
  { value: "school", label: "School" },
  { value: "classes", label: "Classes" },
  { value: "personal", label: "Personal Time" },
  { value: "available", label: "Available Time" },
  { value: "other", label: "Other" },
];

interface TimetableApiResponse {
  slots: TimetableSessionRecord[];
  terms: TermRecord[];
  subjects: SubjectRecord[];
  termSubjects: TermSubjectRecord[];
  chapters: ChapterRecord[];
}

export function TimetableView() {
  const [data, setData] = useState<TimetableApiResponse | null>(null);
  const [selectedDay, setSelectedDay] = useState<number | "all">("all");
  const [editingSlot, setEditingSlot] =
    useState<Partial<TimetableSessionRecord> | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/timetable", { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to load timetable.");
      }
      setData((await res.json()) as TimetableApiResponse);
      setError("");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load timetable."
      );
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  const handleSaveSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSlot?.title?.trim()) return;
    setSaving(true);
    try {
      const payload = {
        dayOfWeek: editingSlot.dayOfWeek ?? 0,
        title: editingSlot.title.trim(),
        activityType: editingSlot.activityType ?? "study",
        isStudySlot: Boolean(editingSlot.isStudySlot),
        isRecurring: editingSlot.isRecurring ?? true,
        startTime: editingSlot.startTime ?? "05:00",
        endTime: editingSlot.endTime ?? "06:30",
        termId: editingSlot.termId || null,
        subjectId: editingSlot.subjectId || null,
        chapterId: editingSlot.chapterId || null,
        notes: editingSlot.notes ?? "",
      };
      const res = editingSlot.id
        ? await fetch(`/api/timetable/${editingSlot.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch("/api/timetable", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
      if (res.ok) {
        setEditingSlot(null);
        await load();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    await fetch(`/api/timetable/${id}`, { method: "DELETE" });
    await load();
  };

  const handleResetDefaults = async () => {
    await fetch("/api/timetable", { method: "PUT" });
    await load();
  };

  const subjectById = new Map((data?.subjects ?? []).map((s) => [s.id, s]));
  const termById = new Map((data?.terms ?? []).map((t) => [t.id, t]));
  const chapterById = new Map((data?.chapters ?? []).map((c) => [c.id, c]));

  const visibleDays =
    selectedDay === "all" ? [0, 1, 2, 3, 4, 5, 6] : [selectedDay];

  const availableChaptersForModal = (data?.chapters ?? []).filter((ch) => {
    if (!editingSlot?.termId || !editingSlot?.subjectId) return true;
    const ts = (data?.termSubjects ?? []).find(
      (item) =>
        item.termId === editingSlot.termId &&
        item.subjectId === editingSlot.subjectId
    );
    return ts ? ch.termSubjectId === ts.id : false;
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Timetable Management"
        subtitle="Preloaded weekly routine (Asia/Colombo). Only marked study slots count as scheduled study."
        actions={
          <div className="flex flex-wrap gap-2">
            <button
              onClick={handleResetDefaults}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium hover:bg-[var(--bg-elevated)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Restore Default Schedule</span>
            </button>
            <button
              onClick={() =>
                setEditingSlot({
                  dayOfWeek: selectedDay === "all" ? 0 : selectedDay,
                  title: "",
                  activityType: "study",
                  isStudySlot: true,
                  isRecurring: true,
                  startTime: "18:00",
                  endTime: "19:30",
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              <Plus className="h-4 w-4" />
              <span>Add Slot</span>
            </button>
          </div>
        }
      />

      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Day Filter Tabs */}
      <div className="flex flex-wrap gap-1.5">
        <button
          onClick={() => setSelectedDay("all")}
          className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
            selectedDay === "all"
              ? "bg-blue-600 text-white"
              : "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
          }`}
        >
          Full Week
        </button>
        {DAYS.map((day, idx) => (
          <button
            key={day}
            onClick={() => setSelectedDay(idx)}
            className={`rounded-xl px-3 py-1.5 text-xs font-medium transition-colors ${
              selectedDay === idx
                ? "bg-blue-600 text-white"
                : "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
            }`}
          >
            {day.slice(0, 3)}
          </button>
        ))}
      </div>

      {/* Timetable Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {visibleDays.map((dow) => {
          const daySlots = (data?.slots ?? []).filter(
            (s) => s.dayOfWeek === dow
          );
          return (
            <Card key={dow}>
              <div className="flex items-center justify-between mb-3 pb-2 border-b border-[var(--border-subtle)]">
                <div className="flex items-center gap-2">
                  <CalendarClock className="h-4 w-4 text-blue-400" />
                  <h2 className="text-sm font-semibold">{DAYS[dow]}</h2>
                </div>
                <button
                  onClick={() =>
                    setEditingSlot({
                      dayOfWeek: dow,
                      title: "",
                      activityType: "study",
                      isStudySlot: true,
                      isRecurring: true,
                      startTime: "05:00",
                      endTime: "06:30",
                    })
                  }
                  className="text-xs text-blue-400 hover:underline"
                >
                  + Slot
                </button>
              </div>

              {daySlots.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)] py-4 text-center">
                  No slots scheduled for {DAYS[dow]}.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {daySlots.map((slot) => {
                    const subj = slot.subjectId
                      ? subjectById.get(slot.subjectId)
                      : null;
                    const term = slot.termId
                      ? termById.get(slot.termId)
                      : null;
                    const chap = slot.chapterId
                      ? chapterById.get(slot.chapterId)
                      : null;

                    return (
                      <div
                        key={slot.id}
                        className={`rounded-xl border p-3 ${
                          slot.isStudySlot
                            ? "border-blue-500/30 bg-blue-500/10"
                            : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-semibold text-[var(--text-primary)]">
                              {slot.title}
                            </div>
                            <div className="text-[11px] tabular-nums text-[var(--text-secondary)] mt-0.5">
                              {slot.startTime} – {slot.endTime}
                              {slot.isStudySlot && (
                                <span className="ml-2 rounded bg-blue-500/20 px-1.5 py-0.5 text-[10px] text-blue-700 dark:text-blue-300">
                                  Study Slot
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => setEditingSlot(slot)}
                              aria-label="Edit slot"
                              className="rounded-lg p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => handleDelete(slot.id)}
                              aria-label="Delete slot"
                              className="rounded-lg p-1 text-rose-400 hover:bg-rose-500/10"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {(subj || term || chap) && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                            {subj && (
                              <SubjectBadge slug={subj.slug as SubjectSlug} />
                            )}
                            {term && (
                              <span className="text-[var(--text-secondary)]">
                                {term.name}
                              </span>
                            )}
                            {chap && (
                              <span className="text-[var(--text-muted)]">
                                · {chap.name}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          );
        })}
      </div>

      {/* Add / Edit Slot Modal */}
      {editingSlot && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveSlot}
            className="w-full max-w-lg rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {editingSlot.id ? "Edit Timetable Slot" : "Add Timetable Slot"}
              </h3>
              <button
                type="button"
                onClick={() => setEditingSlot(null)}
                className="rounded-lg p-1 text-[var(--text-secondary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Day of Week
                </label>
                <select
                  value={editingSlot.dayOfWeek ?? 0}
                  onChange={(e) =>
                    setEditingSlot({
                      ...editingSlot,
                      dayOfWeek: Number(e.target.value),
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                >
                  {DAYS.map((d, idx) => (
                    <option key={d} value={idx}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Activity Type
                </label>
                <select
                  value={editingSlot.activityType ?? "study"}
                  onChange={(e) => {
                    const type = e.target.value as TimetableActivityType;
                    setEditingSlot({
                      ...editingSlot,
                      activityType: type,
                      isStudySlot:
                        type === "study" || type === "past_papers"
                          ? true
                          : false,
                    });
                  }}
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                >
                  {ACTIVITY_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Activity Title
                </label>
                <input
                  type="text"
                  required
                  value={editingSlot.title ?? ""}
                  onChange={(e) =>
                    setEditingSlot({ ...editingSlot, title: e.target.value })
                  }
                  placeholder="e.g. Morning Study"
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>

              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Start Time
                </label>
                <input
                  type="time"
                  required
                  value={editingSlot.startTime ?? "05:00"}
                  onChange={(e) =>
                    setEditingSlot({ ...editingSlot, startTime: e.target.value })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>

              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  End Time
                </label>
                <input
                  type="time"
                  required
                  value={editingSlot.endTime ?? "06:30"}
                  onChange={(e) =>
                    setEditingSlot({ ...editingSlot, endTime: e.target.value })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>

              <div className="sm:col-span-2 flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="isStudySlot"
                  checked={Boolean(editingSlot.isStudySlot)}
                  onChange={(e) =>
                    setEditingSlot({
                      ...editingSlot,
                      isStudySlot: e.target.checked,
                    })
                  }
                  className="h-4 w-4 accent-blue-600"
                />
                <label htmlFor="isStudySlot" className="text-xs font-medium">
                  Count as a scheduled study session (uncheck for Available / Personal / School time)
                </label>
              </div>

              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Assign Term (optional)
                </label>
                <select
                  value={editingSlot.termId ?? ""}
                  onChange={(e) =>
                    setEditingSlot({
                      ...editingSlot,
                      termId: e.target.value || null,
                      chapterId: null,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                >
                  <option value="">None</option>
                  {(data?.terms ?? []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Assign Subject (optional)
                </label>
                <select
                  value={editingSlot.subjectId ?? ""}
                  onChange={(e) =>
                    setEditingSlot({
                      ...editingSlot,
                      subjectId: e.target.value || null,
                      chapterId: null,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                >
                  <option value="">None</option>
                  {(data?.subjects ?? []).map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Assign Chapter (optional)
                </label>
                <select
                  value={editingSlot.chapterId ?? ""}
                  onChange={(e) =>
                    setEditingSlot({
                      ...editingSlot,
                      chapterId: e.target.value || null,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                >
                  <option value="">None</option>
                  {availableChaptersForModal.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingSlot(null)}
                className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save Slot"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}


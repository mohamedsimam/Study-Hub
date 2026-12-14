"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Edit3, Plus, Trash2, X } from "lucide-react";
import {
  Card,
  EmptyState,
  PageHeader,
  SubjectBadge,
  formatDurationSeconds,
} from "@/components/shared/UI";
import { getStudyCategoriesForSubject, type SubjectSlug } from "@/lib/constants/subjects";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import {
  colomboMidnightToUtcMs,
  toColomboDateString,
} from "@/lib/date/colombo";
import type {
  ChapterRecord,
  StudyCategory,
  StudySessionRecord,
  SubjectRecord,
  TermRecord,
} from "@/types";

interface SessionsApiResponse {
  sessions: StudySessionRecord[];
  terms: TermRecord[];
  subjects: SubjectRecord[];
  chapters: ChapterRecord[];
}

export function StudyHistoryView() {
  const [data, setData] = useState<SessionsApiResponse | null>(null);
  const [subjectFilter, setSubjectFilter] = useState("all");
  const [dateFilter, setDateFilter] = useState("");
  const [editing, setEditing] = useState<{
    id?: string;
    date: string;
    startTime: string;
    durationMinutes: number;
    termId: string;
    subjectId: string;
    chapterId: string;
    category: StudyCategory;
    notes: string;
  } | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/study-sessions", { cache: "no-store" });
    if (res.ok) {
      setData((await res.json()) as SessionsApiResponse);
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  useLiveRefresh(load, 20000);

  const subjectMap = new Map((data?.subjects ?? []).map((s) => [s.id, s]));
  const termMap = new Map((data?.terms ?? []).map((t) => [t.id, t]));
  const chapterMap = new Map((data?.chapters ?? []).map((c) => [c.id, c]));

  const filtered = (data?.sessions ?? []).filter((s) => {
    if (subjectFilter !== "all" && s.subjectId !== subjectFilter) return false;
    if (dateFilter) {
      const sDate = toColomboDateString(new Date(s.startedAt));
      if (sDate !== dateFilter) return false;
    }
    return true;
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const [hh, mm] = editing.startTime.split(":").map(Number);
    const startMs =
      colomboMidnightToUtcMs(editing.date) +
      ((hh || 0) * 60 + (mm || 0)) * 60 * 1000;
    const durSec = Math.max(60, Math.round(editing.durationMinutes * 60));
    const endMs = startMs + durSec * 1000;

    if (editing.id) {
      await fetch(`/api/study-sessions/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          termId: editing.termId,
          subjectId: editing.subjectId,
          chapterId: editing.chapterId || null,
          category: editing.category,
          startedAt: new Date(startMs).toISOString(),
          endedAt: new Date(endMs).toISOString(),
          activeDurationSeconds: durSec,
          notes: editing.notes,
        }),
      });
    } else {
      await fetch("/api/study-sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          termId: editing.termId,
          subjectId: editing.subjectId,
          chapterId: editing.chapterId || null,
          category: editing.category,
          source: "manual",
          startedAt: new Date(startMs).toISOString(),
          endedAt: new Date(endMs).toISOString(),
          activeDurationSeconds: durSec,
          notes: editing.notes,
        }),
      });
    }
    setEditing(null);
    await load();
  };

  const handleDelete = async (id: string) => {
    await fetch(`/api/study-sessions/${id}`, { method: "DELETE" });
    await load();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Study History"
        subtitle="Complete log of Study Timer sessions and manual study entries."
        actions={
          <button
            onClick={() =>
              setEditing({
                date: toColomboDateString(),
                startTime: "18:00",
                durationMinutes: 60,
                termId: data?.terms[0]?.id ?? "",
                subjectId: data?.subjects[0]?.id ?? "",
                chapterId: "",
                category: "theory",
                notes: "",
              })
            }
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" />
            <span>Log Manual Session</span>
          </button>
        }
      />

      <Card className="flex flex-wrap gap-3 text-xs">
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2"
        />
        <select
          value={subjectFilter}
          onChange={(e) => setSubjectFilter(e.target.value)}
          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2"
        >
          <option value="all">All Subjects</option>
          {(data?.subjects ?? []).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        {dateFilter && (
          <button
            onClick={() => setDateFilter("")}
            className="text-blue-400 hover:underline"
          >
            Clear date
          </button>
        )}
      </Card>

      {filtered.length === 0 ? (
        <EmptyState
          title="No study sessions recorded"
          description="Use the Study Timer or log a manual session to start building your study history."
        />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                <th className="py-2.5 pr-3">Date</th>
                <th className="py-2.5 px-3">Subject</th>
                <th className="py-2.5 px-3">Term & Chapter</th>
                <th className="py-2.5 px-3">Category</th>
                <th className="py-2.5 px-3">Window (Colombo)</th>
                <th className="py-2.5 px-3">Duration</th>
                <th className="py-2.5 pl-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filtered.map((s) => {
                const subj = subjectMap.get(s.subjectId);
                const term = termMap.get(s.termId);
                const chap = s.chapterId ? chapterMap.get(s.chapterId) : null;
                const dateStr = toColomboDateString(new Date(s.startedAt));
                const fmtTime = (iso: string) =>
                  new Intl.DateTimeFormat("en-US", {
                    timeZone: "Asia/Colombo",
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: true,
                  }).format(new Date(iso));

                return (
                  <tr key={s.id}>
                    <td className="py-2.5 pr-3 tabular-nums font-medium">
                      {dateStr}
                    </td>
                    <td className="py-2.5 px-3">
                      {subj && (
                        <SubjectBadge slug={subj.slug as SubjectSlug} />
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium">{term?.name ?? "Term"}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {chap?.name ?? "General"}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-[11px]">
                      {getStudyCategoriesForSubject(subj?.slug).find(
                        (c) => c.key === s.category
                      )?.label ?? s.category}{" "}
                      <span className="text-[var(--text-muted)]">
                        ({s.source})
                      </span>
                    </td>
                    <td className="py-2.5 px-3 tabular-nums text-[var(--text-secondary)]">
                      {fmtTime(s.startedAt)} – {fmtTime(s.endedAt)}
                    </td>
                    <td className="py-2.5 px-3 font-semibold tabular-nums">
                      {formatDurationSeconds(s.activeDurationSeconds)}
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <button
                        onClick={() =>
                          setEditing({
                            id: s.id,
                            date: dateStr,
                            startTime: "18:00",
                            durationMinutes: Math.max(
                              1,
                              Math.round(s.activeDurationSeconds / 60)
                            ),
                            termId: s.termId,
                            subjectId: s.subjectId,
                            chapterId: s.chapterId ?? "",
                            category: s.category,
                            notes: s.notes,
                          })
                        }
                        aria-label="Edit session"
                        className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] mr-1"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => handleDelete(s.id)}
                        aria-label="Delete session"
                        className="rounded p-1 text-rose-400 hover:bg-rose-500/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {editing.id ? "Correct Study Session" : "Log Manual Session"}
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded p-1 text-[var(--text-secondary)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Date
                </label>
                <input
                  type="date"
                  required
                  value={editing.date}
                  onChange={(e) =>
                    setEditing({ ...editing, date: e.target.value })
                  }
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
                  value={editing.startTime}
                  onChange={(e) =>
                    setEditing({ ...editing, startTime: e.target.value })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>
              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Duration (minutes)
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={editing.durationMinutes}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      durationMinutes: Number(e.target.value) || 1,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>
              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Category
                </label>
                <select
                  value={editing.category}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      category: e.target.value as StudyCategory,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                >
                  {getStudyCategoriesForSubject(
                    subjectMap.get(editing.subjectId)?.slug
                  ).map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Term
                </label>
                <select
                  value={editing.termId}
                  onChange={(e) =>
                    setEditing({ ...editing, termId: e.target.value })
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
                  value={editing.subjectId}
                  onChange={(e) =>
                    setEditing({ ...editing, subjectId: e.target.value })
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
            </div>
            <div>
              <label className="block mb-1 text-[var(--text-secondary)]">
                Notes
              </label>
              <input
                type="text"
                value={editing.notes}
                onChange={(e) =>
                  setEditing({ ...editing, notes: e.target.value })
                }
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-xl border border-[var(--border-subtle)] px-4 py-2"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700"
              >
                Save Session
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}


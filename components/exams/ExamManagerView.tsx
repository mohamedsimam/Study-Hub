"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Edit3, FileSpreadsheet, Plus, Trash2, X } from "lucide-react";
import {
  Card,
  EmptyState,
  PageHeader,
  SubjectBadge,
} from "@/components/shared/UI";
import { calculateExamPercentage } from "@/lib/analytics/calculations";
import type { SubjectSlug } from "@/lib/constants/subjects";
import { toColomboDateString } from "@/lib/date/colombo";
import type { ExamRecord, SubjectRecord, TermRecord } from "@/types";

interface ExamsApiResponse {
  exams: ExamRecord[];
  terms: TermRecord[];
  subjects: SubjectRecord[];
}

export function ExamManagerView() {
  const [data, setData] = useState<ExamsApiResponse | null>(null);
  const [modalExam, setModalExam] = useState<{
    id?: string;
    name: string;
    examDate: string;
    termId: string;
    subjectId: string;
    marksObtained: string;
    totalMarks: string;
    notes: string;
  } | null>(null);
  const [formError, setFormError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const handledQueryRef = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/exams", { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to load examinations.");
      }
      setData((await res.json()) as ExamsApiResponse);
      setLoadError("");
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Failed to load examinations."
      );
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/exams", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body.error || "Failed to load examinations.");
        }
        return (await res.json()) as ExamsApiResponse;
      })
      .then((json) => {
        if (!active) return;
        setData(json);
        setLoadError("");
        if (!handledQueryRef.current) {
          const params = new URLSearchParams(window.location.search);
          if (params.get("new") === "1") {
            handledQueryRef.current = true;
            window.history.replaceState({}, "", "/exams");
            setModalExam({
              name: "",
              examDate: toColomboDateString(),
              termId: json.terms[0]?.id ?? "",
              subjectId: json.subjects[0]?.id ?? "",
              marksObtained: "",
              totalMarks: "100",
              notes: "",
            });
          }
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setLoadError(
            err instanceof Error ? err.message : "Failed to load examinations."
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  // Allow Escape key to close modal cleanly
  useEffect(() => {
    if (!modalExam) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setModalExam(null);
        setFormError("");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalExam]);

  const subjectMap = new Map((data?.subjects ?? []).map((s) => [s.id, s]));
  const termMap = new Map((data?.terms ?? []).map((t) => [t.id, t]));

  const previewPercentage = (() => {
    if (!modalExam) return null;
    const obt = Number(modalExam.marksObtained);
    const tot = Number(modalExam.totalMarks);
    if (
      modalExam.marksObtained === "" ||
      modalExam.totalMarks === "" ||
      !Number.isFinite(obt) ||
      !Number.isFinite(tot) ||
      tot <= 0 ||
      obt < 0 ||
      obt > tot
    ) {
      return null;
    }
    return calculateExamPercentage(obt, tot);
  })();

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalExam) return;
    setFormError("");
    const marksObtained = Number(modalExam.marksObtained);
    const totalMarks = Number(modalExam.totalMarks);
    try {
      calculateExamPercentage(marksObtained, totalMarks);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Invalid marks.");
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: modalExam.name.trim(),
        examDate: modalExam.examDate,
        termId: modalExam.termId,
        subjectId: modalExam.subjectId,
        marksObtained,
        totalMarks,
        notes: modalExam.notes,
      };
      const res = modalExam.id
        ? await fetch(`/api/exams/${modalExam.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch("/api/exams", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to save examination.");
      }
      setModalExam(null);
      await load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to save.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    await fetch(`/api/exams/${id}`, { method: "DELETE" });
    await load();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Exam Manager"
        subtitle="Record examinations, validate marks, and compute exact percentages for Exam Analytics."
        actions={
          <button
            type="button"
            onClick={() => {
              setFormError("");
              setModalExam({
                name: "",
                examDate: toColomboDateString(),
                termId: data?.terms[0]?.id ?? "",
                subjectId: data?.subjects[0]?.id ?? "",
                marksObtained: "",
                totalMarks: "100",
                notes: "",
              });
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" />
            <span>Add Examination</span>
          </button>
        }
      />

      {loadError && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300">
          {loadError}
        </div>
      )}

      {(data?.exams ?? []).length === 0 ? (
        <EmptyState
          icon={<FileSpreadsheet className="h-5 w-5" />}
          title="No examinations recorded"
          description="Add your term tests, model papers, or class exams to track scores and trends."
        />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                <th className="py-2.5 pr-3">Date</th>
                <th className="py-2.5 px-3">Examination</th>
                <th className="py-2.5 px-3">Subject</th>
                <th className="py-2.5 px-3">Term</th>
                <th className="py-2.5 px-3">Marks</th>
                <th className="py-2.5 px-3">Percentage</th>
                <th className="py-2.5 pl-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {(data?.exams ?? []).map((exam) => {
                const subj = subjectMap.get(exam.subjectId);
                const term = termMap.get(exam.termId);
                return (
                  <tr key={exam.id}>
                    <td className="py-2.5 pr-3 tabular-nums">{exam.examDate}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-semibold">{exam.name}</div>
                      {exam.notes && (
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {exam.notes}
                        </div>
                      )}
                    </td>
                    <td className="py-2.5 px-3">
                      {subj && (
                        <SubjectBadge slug={subj.slug as SubjectSlug} />
                      )}
                    </td>
                    <td className="py-2.5 px-3">{term?.name ?? "Term"}</td>
                    <td className="py-2.5 px-3 tabular-nums">
                      {exam.marksObtained} / {exam.totalMarks}
                    </td>
                    <td className="py-2.5 px-3 font-bold tabular-nums text-emerald-400">
                      {exam.percentage.toFixed(2)}%
                    </td>
                    <td className="py-2.5 pl-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setFormError("");
                          setModalExam({
                            id: exam.id,
                            name: exam.name,
                            examDate: exam.examDate,
                            termId: exam.termId,
                            subjectId: exam.subjectId,
                            marksObtained: String(exam.marksObtained),
                            totalMarks: String(exam.totalMarks),
                            notes: exam.notes,
                          });
                        }}
                        aria-label="Edit exam"
                        className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] mr-1"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(exam.id)}
                        aria-label="Delete exam"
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

      {modalExam && (
        <div
          onClick={() => {
            setModalExam(null);
            setFormError("");
          }}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSave}
            className="w-full max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-3 text-xs shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {modalExam.id ? "Edit Examination" : "Add Examination"}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setModalExam(null);
                  setFormError("");
                }}
                aria-label="Close"
                className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {formError && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-700 dark:text-rose-300">
                {formError}
              </div>
            )}

            <div>
              <label className="block mb-1 text-[var(--text-secondary)]">
                Examination Name
              </label>
              <input
                type="text"
                required
                value={modalExam.name}
                onChange={(e) =>
                  setModalExam({ ...modalExam, name: e.target.value })
                }
                placeholder="e.g. Term 1 Physics Evaluation"
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Date
                </label>
                <input
                  type="date"
                  required
                  value={modalExam.examDate}
                  onChange={(e) =>
                    setModalExam({ ...modalExam, examDate: e.target.value })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>
              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Term
                </label>
                <select
                  value={modalExam.termId}
                  onChange={(e) =>
                    setModalExam({ ...modalExam, termId: e.target.value })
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
              <div className="col-span-2">
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Subject
                </label>
                <select
                  value={modalExam.subjectId}
                  onChange={(e) =>
                    setModalExam({ ...modalExam, subjectId: e.target.value })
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
                  Marks Obtained
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  required
                  value={modalExam.marksObtained}
                  onChange={(e) =>
                    setModalExam({
                      ...modalExam,
                      marksObtained: e.target.value,
                    })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>
              <div>
                <label className="block mb-1 text-[var(--text-secondary)]">
                  Total Marks
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={1}
                  required
                  value={modalExam.totalMarks}
                  onChange={(e) =>
                    setModalExam({ ...modalExam, totalMarks: e.target.value })
                  }
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
                />
              </div>
            </div>

            <div className="rounded-xl bg-[var(--bg-elevated)] px-3 py-2 flex items-center justify-between">
              <span className="text-[var(--text-secondary)]">
                Calculated Percentage:
              </span>
              <span className="font-bold tabular-nums text-emerald-400">
                {previewPercentage !== null ? `${previewPercentage}%` : "—"}
              </span>
            </div>

            <div>
              <label className="block mb-1 text-[var(--text-secondary)]">
                Notes
              </label>
              <textarea
                rows={2}
                value={modalExam.notes}
                onChange={(e) =>
                  setModalExam({ ...modalExam, notes: e.target.value })
                }
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setModalExam(null);
                  setFormError("");
                }}
                className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 hover:bg-[var(--bg-elevated)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save Exam"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

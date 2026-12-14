"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  BookOpenCheck,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  Moon,
  Save,
  Table2,
} from "lucide-react";
import {
  Card,
  PageHeader,
  ProgressBar,
  formatMinutesAsHours,
} from "@/components/shared/UI";
import {
  getStudyCategoriesForSubject,
  SUBJECTS,
  type SubjectSlug,
} from "@/lib/constants/subjects";
import {
  addDaysToDateString,
  formatColomboDateLabel,
  toColomboDateString,
} from "@/lib/date/colombo";
import type {
  DailyRecordBundle,
  StudyCategory,
  SubjectRecord,
} from "@/types";
import type { WeeklySummaryMetrics } from "@/lib/analytics/calculations";

interface DailyTrackerApiResponse {
  date: string;
  weekAnchor: string;
  subjects: SubjectRecord[];
  daily: DailyRecordBundle;
  weekly: DailyRecordBundle[];
  weeklyMetrics: WeeklySummaryMetrics;
}

export function DailyTrackerView() {
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    toColomboDateString()
  );
  const [tab, setTab] = useState<"daily" | "weekly">("daily");
  const [data, setData] = useState<DailyRecordBundle | null>(null);
  const [fullResponse, setFullResponse] = useState<DailyTrackerApiResponse | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingMsg, setSavingMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  // Controlled drafts so clicking Save always flushes mobile/desktop edits reliably
  const [routineChecks, setRoutineChecks] = useState<Record<string, boolean>>({});
  const [routineTimes, setRoutineTimes] = useState<Record<string, string>>({});
  const [manualStudyDrafts, setManualStudyDrafts] = useState<
    Record<string, string>
  >({});
  const [eveningSleepDraft, setEveningSleepDraft] = useState("0");
  const [nightSleepDraft, setNightSleepDraft] = useState("0");
  const [sleepingTimeDraft, setSleepingTimeDraft] = useState("");
  const [notesDraft, setNotesDraft] = useState("");

  const syncDraftsFromBundle = useCallback(
    (bundle: DailyRecordBundle, subjectsList: SubjectRecord[]) => {
      const checks: Record<string, boolean> = {};
      const times: Record<string, string> = {};
      for (const act of bundle.activities) {
        checks[act.activityKey] = act.completed;
        times[act.activityKey] = act.actualTime ?? "";
      }
      setRoutineChecks(checks);
      setRoutineTimes(times);

      const studyDrafts: Record<string, string> = {};
      for (const subj of subjectsList) {
        for (const cat of getStudyCategoriesForSubject(subj.slug)) {
          const found = bundle.manualStudyEntries.find(
            (e) => e.subjectId === subj.id && e.category === cat.key
          );
          studyDrafts[`${subj.id}:${cat.key}`] = String(
            found?.durationMinutes ?? 0
          );
        }
      }
      setManualStudyDrafts(studyDrafts);
      setEveningSleepDraft(String(bundle.sleep.eveningSleepMinutes ?? 0));
      setNightSleepDraft(String(bundle.sleep.nightSleepMinutes ?? 0));
      setSleepingTimeDraft(bundle.sleep.sleepingTime ?? "");
      setNotesDraft(bundle.notes ?? "");
    },
    []
  );

  const loadData = useCallback(
    async (targetDate: string) => {
      setLoading(true);
      try {
        const res = await fetch(
          `/api/daily-tracker?date=${encodeURIComponent(targetDate)}&weekAnchor=${encodeURIComponent(targetDate)}`,
          { cache: "no-store" }
        );
        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson.error || "Failed to load daily record.");
        }
        const json = (await res.json()) as DailyTrackerApiResponse;
        setFullResponse(json);
        setData(json.daily);
        syncDraftsFromBundle(json.daily, json.subjects);
        setErrorMsg("");
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : "Failed to load daily record."
        );
      } finally {
        setLoading(false);
      }
    },
    [syncDraftsFromBundle]
  );

  useEffect(() => {
    const id = setTimeout(() => {
      void loadData(selectedDate);
    }, 0);
    return () => clearTimeout(id);
  }, [selectedDate, loadData]);

  const flashSaved = (msg = "Saved to database") => {
    setErrorMsg("");
    setSavingMsg(msg);
    window.setTimeout(() => setSavingMsg(""), 2200);
  };

  const patchDaily = async (payload: Record<string, unknown>) => {
    setErrorMsg("");
    try {
      const res = await fetch("/api/daily-tracker", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Failed to save daily record.");
      }
      flashSaved();
      await loadData(selectedDate);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Could not save daily record."
      );
    }
  };

  const handleSaveAllDaily = async () => {
    if (!data || !fullResponse) return;
    setSaving(true);
    setErrorMsg("");
    try {
      const activities = data.activities.map((act) => ({
        activityKey: act.activityKey,
        completed: routineChecks[act.activityKey] ?? act.completed,
        actualTime: routineTimes[act.activityKey] ?? act.actualTime,
      }));

      const manualStudy: Array<{
        subjectId: string;
        category: StudyCategory;
        durationMinutes: number;
      }> = [];
      for (const subj of fullResponse.subjects) {
        for (const cat of getStudyCategoriesForSubject(subj.slug)) {
          const raw = manualStudyDrafts[`${subj.id}:${cat.key}`] ?? "0";
          manualStudy.push({
            subjectId: subj.id,
            category: cat.key,
            durationMinutes: Math.max(0, Math.round(Number(raw) || 0)),
          });
        }
      }

      const res = await fetch("/api/daily-tracker", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "batch",
          date: selectedDate,
          activities,
          manualStudy,
          sleep: {
            eveningSleepMinutes: Math.max(
              0,
              Math.round(Number(eveningSleepDraft) || 0)
            ),
            nightSleepMinutes: Math.max(
              0,
              Math.round(Number(nightSleepDraft) || 0)
            ),
            sleepingTime: sleepingTimeDraft,
          },
          notes: notesDraft,
        }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.error || "Failed to save daily record.");
      }
      flashSaved("All daily data permanently saved!");
      await loadData(selectedDate);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to save daily record."
      );
    } finally {
      setSaving(false);
    }
  };

  const daily = data;
  const subjects = fullResponse?.subjects ?? [];
  const todayColombo = toColomboDateString();

  const getSubjectTotals = (subjectId: string) => {
    const timerCats = daily?.timerSecondsBySubjectCategory[subjectId] ?? {
      mcq: 0,
      structure: 0,
      essay: 0,
      theory: 0,
    };
    const manualByCat: Record<StudyCategory, number> = {
      mcq: Math.max(
        0,
        Math.round(Number(manualStudyDrafts[`${subjectId}:mcq`] ?? 0) || 0)
      ),
      structure: Math.max(
        0,
        Math.round(Number(manualStudyDrafts[`${subjectId}:structure`] ?? 0) || 0)
      ),
      essay: Math.max(
        0,
        Math.round(Number(manualStudyDrafts[`${subjectId}:essay`] ?? 0) || 0)
      ),
      theory: Math.max(
        0,
        Math.round(Number(manualStudyDrafts[`${subjectId}:theory`] ?? 0) || 0)
      ),
    };
    const totalTimerSec =
      timerCats.mcq + timerCats.structure + timerCats.essay + timerCats.theory;
    const totalManualMin =
      manualByCat.mcq +
      manualByCat.structure +
      manualByCat.essay +
      manualByCat.theory;
    return {
      timerCats,
      manualByCat,
      totalTimerSec,
      totalManualMin,
      combinedSeconds: totalTimerSec + totalManualMin * 60,
    };
  };

  const grandTotalSeconds = subjects.reduce(
    (sum, s) => sum + getSubjectTotals(s.id).combinedSeconds,
    0
  );

  const checkableActivities = (daily?.activities ?? []).filter(
    (a) => !a.isTimeEntry
  );
  const completedActivities = checkableActivities.filter(
    (a) => routineChecks[a.activityKey] ?? a.completed
  ).length;
  const routinePct =
    checkableActivities.length > 0
      ? Math.round((completedActivities / checkableActivities.length) * 100)
      : 0;

  const totalSleepMinutes =
    Math.max(0, Math.round(Number(eveningSleepDraft) || 0)) +
    Math.max(0, Math.round(Number(nightSleepDraft) || 0));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Daily Life & Study Tracker"
        subtitle="Permanent daily record book preserved separately for every calendar date in Asia/Colombo."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {savingMsg && (
              <span className="rounded-lg bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-400">
                {savingMsg}
              </span>
            )}
            {tab === "daily" && daily && (
              <button
                type="button"
                onClick={handleSaveAllDaily}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? "Saving..." : "Save Daily Record"}</span>
              </button>
            )}
            <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1">
              <button
                type="button"
                onClick={() => setTab("daily")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  tab === "daily"
                    ? "bg-blue-600 text-white"
                    : "text-[var(--text-secondary)]"
                }`}
              >
                <BookOpenCheck className="h-3.5 w-3.5" />
                <span>Daily Sheet</span>
              </button>
              <button
                type="button"
                onClick={() => setTab("weekly")}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  tab === "weekly"
                    ? "bg-blue-600 text-white"
                    : "text-[var(--text-secondary)]"
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                <span>7-Day Table</span>
              </button>
            </div>
          </div>
        }
      />

      {errorMsg && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 p-3.5 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Date Navigation Bar */}
      <Card className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setSelectedDate((d) =>
                addDaysToDateString(d, tab === "weekly" ? -7 : -1)
              )
            }
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 hover:bg-[var(--bg-muted)]"
            aria-label="Previous"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <div className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5">
            <Calendar className="h-4 w-4 text-blue-500" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
              className="bg-transparent text-sm font-medium outline-none"
            />
          </div>

          <button
            type="button"
            onClick={() =>
              setSelectedDate((d) =>
                addDaysToDateString(d, tab === "weekly" ? 7 : 1)
              )
            }
            className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 hover:bg-[var(--bg-muted)]"
            aria-label="Next"
          >
            <ChevronRight className="h-4 w-4" />
          </button>

          {selectedDate !== todayColombo && (
            <button
              type="button"
              onClick={() => setSelectedDate(todayColombo)}
              className="rounded-xl bg-blue-600/15 border border-blue-500/30 px-3 py-1.5 text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-600/25"
            >
              Today
            </button>
          )}
        </div>

        <div className="text-xs text-[var(--text-secondary)]">
          Viewing:{" "}
          <span className="font-semibold text-[var(--text-primary)]">
            {formatColomboDateLabel(selectedDate)}
          </span>
          {selectedDate === todayColombo && (
            <span className="ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
              Today
            </span>
          )}
        </div>
      </Card>

      {loading && !daily ? (
        <Card>
          <p className="text-sm text-[var(--text-secondary)] py-8 text-center">
            Loading daily record book...
          </p>
        </Card>
      ) : tab === "daily" && daily ? (
        <div className="space-y-6">
          {/* Daily Routine Section (Completion + Actual Time only) */}
          <Card>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
              <div>
                <h2 className="text-base font-semibold">Daily Routine</h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Mark completed prayers & habits or enter wake-up/actual times. Names can be customized in Settings.
                </p>
              </div>
              <div className="w-full sm:w-48">
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-[var(--text-muted)]">Completion</span>
                  <span className="font-semibold tabular-nums">
                    {completedActivities}/{checkableActivities.length} ({routinePct}%)
                  </span>
                </div>
                <ProgressBar value={routinePct} colorHex="#10b981" />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
                    <th className="py-2.5 pr-3 font-medium w-16">Done</th>
                    <th className="py-2.5 px-3 font-medium">Activity</th>
                    <th className="py-2.5 pl-3 font-medium text-right sm:text-left">
                      Actual Time
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {daily.activities.map((act) => {
                    const checked =
                      routineChecks[act.activityKey] ?? act.completed;
                    const actualTime =
                      routineTimes[act.activityKey] ?? act.actualTime;
                    return (
                      <tr
                        key={act.activityKey}
                        className="hover:bg-[var(--bg-elevated)]/40 transition-colors"
                      >
                        <td className="py-2.5 pr-3">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              const nextChecked = e.target.checked;
                              setRoutineChecks((prev) => ({
                                ...prev,
                                [act.activityKey]: nextChecked,
                              }));
                              void patchDaily({
                                type: "activity",
                                date: selectedDate,
                                activityKey: act.activityKey,
                                completed: nextChecked,
                              });
                            }}
                            className="h-5 w-5 rounded accent-emerald-500 cursor-pointer"
                          />
                        </td>
                        <td className="py-2.5 px-3 font-medium text-[var(--text-primary)] whitespace-nowrap">
                          {act.activityLabel}
                        </td>
                        <td className="py-2.5 pl-3 text-right sm:text-left">
                          <input
                            type="time"
                            value={actualTime}
                            onChange={(e) =>
                              setRoutineTimes((prev) => ({
                                ...prev,
                                [act.activityKey]: e.target.value,
                              }))
                            }
                            onBlur={(e) => {
                              if (e.target.value !== act.actualTime) {
                                void patchDaily({
                                  type: "activity",
                                  date: selectedDate,
                                  activityKey: act.activityKey,
                                  actualTime: e.target.value,
                                });
                              }
                            }}
                            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          {/* Subject-wise Study Record */}
          <div className="space-y-3">
            <div className="flex items-start gap-2.5 rounded-xl border border-blue-500/25 bg-blue-500/10 p-3.5 text-xs text-blue-800 dark:text-blue-300">
              <Info className="h-4 w-4 shrink-0 mt-0.5" />
              <div>
                <strong>No Double-Counting Guarantee:</strong> Study Timer sessions on{" "}
                {selectedDate} are calculated automatically in the{" "}
                <strong>Timer (Auto)</strong> column. Enter{" "}
                <strong>Manual Minutes</strong> for self-study outside the timer, then tap{" "}
                <strong>Save Daily Record</strong>.
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {subjects.map((subj) => {
                const theme =
                  SUBJECTS[subj.slug as SubjectSlug] ?? SUBJECTS.physics;
                const totals = getSubjectTotals(subj.id);
                const categories = getStudyCategoriesForSubject(subj.slug);

                return (
                  <Card key={subj.id}>
                    <div className="flex items-center justify-between mb-3 pb-2.5 border-b border-[var(--border-subtle)]">
                      <div className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 rounded-full"
                          style={{ backgroundColor: theme.hex }}
                        />
                        <h3 className="text-sm font-bold uppercase tracking-wide">
                          {subj.name}
                        </h3>
                      </div>
                      <span
                        className="text-sm font-bold tabular-nums"
                        style={{ color: theme.hex }}
                      >
                        {(totals.combinedSeconds / 3600).toFixed(2)} hrs
                      </span>
                    </div>

                    <div className="space-y-2.5">
                      <div className="grid grid-cols-3 text-[11px] font-medium text-[var(--text-muted)] px-1">
                        <span>Category</span>
                        <span className="text-right">Timer (Auto)</span>
                        <span className="text-right">Manual (Min)</span>
                      </div>

                      {categories.map((cat) => {
                        const timerSec = totals.timerCats[cat.key];
                        const draftKey = `${subj.id}:${cat.key}`;
                        const draftVal = manualStudyDrafts[draftKey] ?? "0";
                        return (
                          <div
                            key={cat.key}
                            className="grid grid-cols-3 items-center gap-2 rounded-xl bg-[var(--bg-elevated)]/60 px-2.5 py-2 text-xs"
                          >
                            <span className="font-medium">{cat.label}</span>
                            <span className="text-right tabular-nums text-[var(--text-secondary)]">
                              {(timerSec / 60).toFixed(0)}m
                            </span>
                            <div className="flex justify-end">
                              <input
                                type="number"
                                min={0}
                                value={draftVal}
                                onChange={(e) =>
                                  setManualStudyDrafts((prev) => ({
                                    ...prev,
                                    [draftKey]: e.target.value,
                                  }))
                                }
                                onBlur={(e) => {
                                  const nextVal = Math.max(
                                    0,
                                    Math.round(Number(e.target.value) || 0)
                                  );
                                  const savedVal =
                                    daily.manualStudyEntries.find(
                                      (m) =>
                                        m.subjectId === subj.id &&
                                        m.category === cat.key
                                    )?.durationMinutes ?? 0;
                                  if (nextVal !== savedVal) {
                                    void patchDaily({
                                      type: "manual_study",
                                      date: selectedDate,
                                      subjectId: subj.id,
                                      category: cat.key,
                                      durationMinutes: nextVal,
                                    });
                                  }
                                }}
                                className="w-20 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-right text-xs tabular-nums outline-none focus:border-blue-500"
                              />
                            </div>
                          </div>
                        );
                      })}

                      <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between text-xs">
                        <span className="text-[var(--text-secondary)]">
                          Total (Timer {(totals.totalTimerSec / 3600).toFixed(2)}h + Manual{" "}
                          {(totals.totalManualMin / 60).toFixed(2)}h)
                        </span>
                        <span className="font-bold tabular-nums">
                          {(totals.combinedSeconds / 3600).toFixed(2)}h
                        </span>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          </div>

          {/* Daily Summary & Sleep */}
          <Card>
            <div className="flex items-center gap-2 mb-4">
              <Moon className="h-4 w-4 text-violet-500" />
              <h2 className="text-base font-semibold">Daily Summary & Sleep</h2>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
                <div className="text-xs text-[var(--text-secondary)] flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-blue-500" />
                  <span>Total Study Hours</span>
                </div>
                <div className="mt-1.5 text-2xl font-bold tabular-nums text-blue-600 dark:text-blue-400">
                  {(grandTotalSeconds / 3600).toFixed(2)} hrs
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
                <label className="block text-xs text-[var(--text-secondary)] mb-1.5">
                  Evening Sleep (minutes)
                </label>
                <input
                  type="number"
                  min={0}
                  value={eveningSleepDraft}
                  onChange={(e) => setEveningSleepDraft(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-semibold tabular-nums outline-none focus:border-blue-500"
                />
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
                <label className="block text-xs text-[var(--text-secondary)] mb-1.5">
                  Night Sleep (minutes)
                </label>
                <input
                  type="number"
                  min={0}
                  value={nightSleepDraft}
                  onChange={(e) => setNightSleepDraft(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-semibold tabular-nums outline-none focus:border-blue-500"
                />
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5">
                <label className="block text-xs text-[var(--text-secondary)] mb-1.5">
                  Sleeping Time · Total: {formatMinutesAsHours(totalSleepMinutes)}
                </label>
                <input
                  type="time"
                  value={sleepingTimeDraft}
                  onChange={(e) => setSleepingTimeDraft(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-sm font-semibold outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="mt-4 flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="Daily reflection / remarks for this date..."
                className="flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={handleSaveAllDaily}
                disabled={saving}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-60"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? "Saving..." : "Save Daily Record"}</span>
              </button>
            </div>
          </Card>
        </div>
      ) : tab === "weekly" && fullResponse ? (
        <div className="space-y-6">
          <Card className="overflow-x-auto">
            <h2 className="text-base font-semibold mb-3">
              7-Day Routine & Study Record ({fullResponse.weeklyMetrics.weekDates[0]} to{" "}
              {fullResponse.weeklyMetrics.weekDates[6]})
            </h2>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                  <th className="py-2.5 pr-3 font-semibold min-w-[160px]">
                    Activity / Subject
                  </th>
                  {fullResponse.weekly.map((day) => (
                    <th
                      key={day.recordDate}
                      className="py-2.5 px-2 text-center font-semibold min-w-[82px]"
                    >
                      <div>
                        {formatColomboDateLabel(day.recordDate, {
                          weekday: "short",
                        })}
                      </div>
                      <div className="text-[10px] font-normal text-[var(--text-secondary)]">
                        {day.recordDate.slice(5)}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {(fullResponse.weekly[0]?.activities ?? []).map((tpl) => (
                  <tr key={tpl.activityKey}>
                    <td className="py-2 pr-3 font-medium">
                      {tpl.activityLabel}
                    </td>
                    {fullResponse.weekly.map((day) => {
                      const entry = day.activities.find(
                        (a) => a.activityKey === tpl.activityKey
                      );
                      return (
                        <td key={day.recordDate} className="py-2 px-2 text-center">
                          {tpl.isTimeEntry ? (
                            <input
                              type="time"
                              defaultValue={entry?.actualTime ?? ""}
                              onBlur={(e) =>
                                void patchDaily({
                                  type: "activity",
                                  date: day.recordDate,
                                  activityKey: tpl.activityKey,
                                  actualTime: e.target.value,
                                })
                              }
                              className="w-20 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1 py-0.5 text-[11px]"
                            />
                          ) : (
                            <input
                              type="checkbox"
                              checked={Boolean(entry?.completed)}
                              onChange={(e) =>
                                void patchDaily({
                                  type: "activity",
                                  date: day.recordDate,
                                  activityKey: tpl.activityKey,
                                  completed: e.target.checked,
                                })
                              }
                              className="h-4 w-4 accent-emerald-500 cursor-pointer"
                            />
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}

                {subjects.map((subj) => (
                  <tr key={subj.id} className="bg-[var(--bg-elevated)]/40">
                    <td className="py-2 pr-3 font-semibold">
                      {subj.name} (hrs)
                    </td>
                    {fullResponse.weekly.map((day) => {
                      const timerCats = day.timerSecondsBySubjectCategory[subj.id];
                      const timerSec = timerCats
                        ? timerCats.mcq +
                          timerCats.structure +
                          timerCats.essay +
                          timerCats.theory
                        : 0;
                      const manualMin = day.manualStudyEntries
                        .filter((e) => e.subjectId === subj.id)
                        .reduce((s, e) => s + e.durationMinutes, 0);
                      const hrs = (timerSec / 3600 + manualMin / 60).toFixed(2);
                      return (
                        <td
                          key={day.recordDate}
                          className="py-2 px-2 text-center tabular-nums font-medium"
                        >
                          {hrs}h
                        </td>
                      );
                    })}
                  </tr>
                ))}

                <tr>
                  <td className="py-2 pr-3 font-medium">Total Sleep (hrs)</td>
                  {fullResponse.weekly.map((day) => {
                    const hrs = (
                      (day.sleep.nightSleepMinutes +
                        day.sleep.eveningSleepMinutes) /
                      60
                    ).toFixed(1);
                    return (
                      <td
                        key={day.recordDate}
                        className="py-2 px-2 text-center tabular-nums text-[var(--text-secondary)]"
                      >
                        {hrs}h
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </Card>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <Card>
              <div className="text-xs text-[var(--text-secondary)]">
                Total Study (Week)
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-blue-600 dark:text-blue-400">
                {fullResponse.weeklyMetrics.totalStudyHours} hrs
              </div>
            </Card>
            <Card>
              <div className="text-xs text-[var(--text-secondary)]">
                Avg / Day (7 days)
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums">
                {fullResponse.weeklyMetrics.averageStudyHoursPerDay} hrs
              </div>
            </Card>
            <Card>
              <div className="text-xs text-[var(--text-secondary)]">
                Subject Totals
              </div>
              <div className="mt-1 text-xs font-semibold tabular-nums space-y-0.5">
                <div>
                  Phy: {fullResponse.weeklyMetrics.hoursBySubject.physics}h · Chem:{" "}
                  {fullResponse.weeklyMetrics.hoursBySubject.chemistry}h
                </div>
                <div>
                  Pure: {fullResponse.weeklyMetrics.hoursBySubject["pure-mathematics"]}h ·
                  Applied: {fullResponse.weeklyMetrics.hoursBySubject["applied-mathematics"]}h
                </div>
              </div>
            </Card>
            <Card>
              <div className="text-xs text-[var(--text-secondary)]">
                Routine Completion
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {fullResponse.weeklyMetrics.routineCompletionPercent}%
              </div>
            </Card>
            <Card>
              <div className="text-xs text-[var(--text-secondary)]">
                Total Sleep (Week)
              </div>
              <div className="mt-1 text-xl font-bold tabular-nums text-violet-600 dark:text-violet-400">
                {fullResponse.weeklyMetrics.totalSleepHours} hrs
              </div>
            </Card>
          </div>
        </div>
      ) : null}
    </div>
  );
}

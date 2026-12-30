"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  BookOpen,
  Clock,
  Flame,
  Sun,
  Target,
  Timer,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Card,
  EmptyState,
  PageHeader,
  ProgressBar,
  SubjectBadge,
} from "@/components/shared/UI";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import type {
  DateRangeAnalyticsResult,
  DetailedStudyAnalyticsResult,
} from "@/lib/analytics/calculations";
import { SUBJECTS, type SubjectSlug } from "@/lib/constants/subjects";
import { addDaysToDateString, toColomboDateString } from "@/lib/date/colombo";
import type { StudyCategory, TermSummary } from "@/types";

type AnalyticsMode = "daily" | "weekly" | "monthly" | "yearly" | "custom";
type LogSubjectFilter = "all" | SubjectSlug;
type LogSourceFilter = "all" | "timer" | "manual";

interface AnalyticsApiResponse {
  mode: AnalyticsMode;
  today: string;
  dailyTargetHours: number;
  current: DateRangeAnalyticsResult;
  previous: DateRangeAnalyticsResult;
  monthlySeries: Array<{
    month: string;
    totalHours: number;
    physics: number;
    chemistry: number;
    pureMaths: number;
    appliedMaths: number;
    combinedMaths: number;
  }>;
  terms: TermSummary[];
  details?: DetailedStudyAnalyticsResult;
}

function formatDurationMinutes(mins: number): string {
  const m = Math.max(0, Math.round(mins));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem === 0 ? `${h}h` : `${h}h ${rem}m`;
}

function formatCategoryLabel(slug: SubjectSlug, cat: StudyCategory): string {
  if (cat === "mcq") {
    return slug === "pure-mathematics" ||
      slug === "applied-mathematics" ||
      slug === "combined-mathematics"
      ? "Sir's Practice Q"
      : "MCQ";
  }
  if (cat === "structure") return "Structure";
  if (cat === "essay") return "Essay";
  return "Theory";
}

export function StudyAnalyticsView() {
  const today = toColomboDateString();
  const [mode, setMode] = useState<AnalyticsMode>("weekly");
  const [mathsView, setMathsView] = useState<"combined" | "split">("combined");
  const [anchor, setAnchor] = useState(today);
  const [customStart, setCustomStart] = useState(addDaysToDateString(today, -6));
  const [customEnd, setCustomEnd] = useState(today);
  const [logSubjectFilter, setLogSubjectFilter] =
    useState<LogSubjectFilter>("all");
  const [logSourceFilter, setLogSourceFilter] =
    useState<LogSourceFilter>("all");
  const [data, setData] = useState<AnalyticsApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const loadedKeyRef = useRef("");
  const queryKey = `${mode}|${anchor}|${customStart}|${customEnd}`;

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({
        mode,
        anchor,
        start: customStart,
        end: customEnd,
      });
      const res = await fetch(`/api/analytics?${qs.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        loadedKeyRef.current = queryKey;
        setData((await res.json()) as AnalyticsApiResponse);
      }
    } finally {
      setLoading(false);
    }
  }, [mode, anchor, customStart, customEnd, queryKey]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      if (loadedKeyRef.current !== queryKey) {
        setLoading(true);
      }
      void load();
    }, 0);
    return () => window.clearTimeout(id);
  }, [load, queryKey]);

  useLiveRefresh(load, 20000);

  const current = data?.current;
  const previous = data?.previous;
  const details = data?.details;

  const subjectData = current
    ? mathsView === "combined"
      ? [
          {
            subject: "Physics",
            hours: current.bySubject.physics,
            fill: SUBJECTS.physics.hex,
          },
          {
            subject: "Chemistry",
            hours: current.bySubject.chemistry,
            fill: SUBJECTS.chemistry.hex,
          },
          {
            subject: "Combined Maths",
            hours: current.bySubject["combined-mathematics"],
            fill: SUBJECTS["combined-mathematics"].hex,
          },
        ]
      : [
          {
            subject: "Physics",
            hours: current.bySubject.physics,
            fill: SUBJECTS.physics.hex,
          },
          {
            subject: "Chemistry",
            hours: current.bySubject.chemistry,
            fill: SUBJECTS.chemistry.hex,
          },
          {
            subject: "Pure Maths",
            hours: current.bySubject["pure-mathematics"],
            fill: SUBJECTS["pure-mathematics"].hex,
          },
          {
            subject: "Applied Maths",
            hours: current.bySubject["applied-mathematics"],
            fill: SUBJECTS["applied-mathematics"].hex,
          },
        ]
    : [];

  const categoryData = current
    ? [
        { category: "Theory", hours: current.byCategory.theory },
        { category: "MCQ / Sir's Q", hours: current.byCategory.mcq },
        { category: "Structure", hours: current.byCategory.structure },
        { category: "Essay", hours: current.byCategory.essay },
      ]
    : [];

  const deltaHours =
    current && previous
      ? Number((current.totalHours - previous.totalHours).toFixed(2))
      : 0;

  const targetHours = data?.dailyTargetHours ?? 6;
  const periodTargetPct =
    current && targetHours > 0
      ? Math.min(
          100,
          Math.round(
            (current.totalHours / (targetHours * current.dayCount)) * 100
          )
        )
      : 0;

  const rollingTargetMet =
    (details?.rolling7DayAvgHours ?? 0) >= targetHours && targetHours > 0;

  const pureHours = current?.bySubject["pure-mathematics"] ?? 0;
  const appliedHours = current?.bySubject["applied-mathematics"] ?? 0;
  const combinedHours = current?.bySubject["combined-mathematics"] ?? 0;
  const pureShareOfMaths =
    combinedHours > 0 ? Math.round((pureHours / combinedHours) * 100) : 0;
  const appliedShareOfMaths =
    combinedHours > 0 ? 100 - pureShareOfMaths : 0;

  const filteredLogs = (details?.sessionLogs ?? []).filter((log) => {
    if (logSourceFilter !== "all" && log.source !== logSourceFilter) {
      return false;
    }
    if (logSubjectFilter === "all") return true;
    if (logSubjectFilter === "combined-mathematics") {
      return (
        log.subjectSlug === "pure-mathematics" ||
        log.subjectSlug === "applied-mathematics" ||
        log.subjectSlug === "combined-mathematics"
      );
    }
    return log.subjectSlug === logSubjectFilter;
  });

  const dayStatusColors = {
    target_met: "#10b981",
    partial: "#3b82f6",
    none: "#64748b",
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Study Analytics"
        subtitle="Complete analysis of Physics, Chemistry, Combined Mathematics (Overall), and individual Pure & Applied Mathematics with real studying times."
        actions={
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                "daily",
                "weekly",
                "monthly",
                "yearly",
                "custom",
              ] as AnalyticsMode[]
            ).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`rounded-xl px-3.5 py-1.5 text-xs font-medium capitalize transition-colors ${
                  mode === m
                    ? "bg-blue-600 text-white"
                    : "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        }
      />

      {/* Mode Controls & View Switcher */}
      <Card className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
            <button
              type="button"
              onClick={() => setMathsView("combined")}
              className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                mathsView === "combined"
                  ? "bg-indigo-600 text-white"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              Combined Maths (Overall)
            </button>
            <button
              type="button"
              onClick={() => setMathsView("split")}
              className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                mathsView === "split"
                  ? "bg-violet-600 text-white"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              Pure &amp; Applied Individual
            </button>
          </div>
          {current && (
            <span className="text-[var(--text-muted)]">
              Window: {current.startDate} → {current.endDate} (Target:{" "}
              {targetHours}h/day)
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {mode === "custom" ? (
            <>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5"
              />
              <span className="text-[var(--text-muted)]">to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5"
              />
            </>
          ) : (
            <input
              type="date"
              value={anchor}
              onChange={(e) => e.target.value && setAnchor(e.target.value)}
              className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5"
            />
          )}
        </div>
      </Card>

      {loading && !data ? (
        <Card>
          <p className="text-sm text-[var(--text-secondary)] py-8 text-center">
            Analyzing your study records and timing windows...
          </p>
        </Card>
      ) : current ? (
        <>
          {/* Live Status Banner — Like Sleep Analytics */}
          <Card className="border-blue-500/25">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-blue-500">
                    Current Study Momentum ({targetHours}h Daily Target)
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                      rollingTargetMet
                        ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : "border-blue-500/35 bg-blue-500/15 text-blue-700 dark:text-blue-300"
                    }`}
                  >
                    <Flame className="h-3 w-3" />
                    <span>
                      7-Day Avg: {details?.rolling7DayAvgHours ?? 0}h/day
                      {rollingTargetMet ? " · Target Met" : ""}
                    </span>
                  </span>
                  {(details?.currentStreakDays ?? 0) > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300">
                      Streak: {details!.currentStreakDays}d (Best:{" "}
                      {details!.longestStreakDays}d)
                    </span>
                  )}
                </div>

                <h2 className="text-lg font-bold text-[var(--text-primary)]">
                  Today ({data.today}): {details?.todayHours ?? 0} hrs studied ·{" "}
                  {current.totalHours} hrs total in selected window
                </h2>

                <p className="text-xs text-[var(--text-secondary)]">
                  {details?.peakTimeWindow
                    ? `Peak study window: ${details.peakTimeWindow}`
                    : "Record sessions in Study Timer to see your peak time-of-day study window"}
                  {details?.bestDay
                    ? ` · Best day: ${details.bestDay.date} (${details.bestDay.hours}h)`
                    : ""}
                </p>
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3 text-xs shrink-0">
                <div className="text-[var(--text-muted)]">
                  Period Shift vs Prior Window
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-sm font-bold tabular-nums">
                  {deltaHours >= 0 ? (
                    <TrendingUp className="h-4 w-4 text-emerald-500" />
                  ) : (
                    <TrendingDown className="h-4 w-4 text-amber-500" />
                  )}
                  <span>
                    {deltaHours >= 0 ? `+${deltaHours}` : deltaHours} hrs (prev:{" "}
                    {previous?.totalHours ?? 0}h)
                  </span>
                </div>
              </div>
            </div>
          </Card>

          {/* Summary KPI Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Total Study Hours</span>
                <Clock className="h-4 w-4 text-blue-500" />
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums text-blue-600 dark:text-blue-400">
                {current.totalHours} hrs
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                Timer: {details?.timerHours ?? 0}h · Manual:{" "}
                {details?.manualHours ?? 0}h
              </div>
              {(details?.totalPausedMinutes ?? 0) > 0 && (
                <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  Paused excluded: {formatDurationMinutes(details!.totalPausedMinutes)}
                </div>
              )}
            </Card>

            <Card>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Daily Average &amp; Target</span>
                <Target className="h-4 w-4 text-emerald-500" />
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums">
                {current.averageDailyHours} hrs/day
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                Target hit: {details?.targetHitDaysCount ?? 0}/{current.dayCount}d ·
                Active: {current.activeDaysCount}d · Zero:{" "}
                {details?.zeroStudyDaysCount ?? 0}d
              </div>
              <div className="mt-2">
                <ProgressBar value={periodTargetPct} colorHex="#10b981" showLabel />
              </div>
            </Card>

            <Card>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Usual Studying Times</span>
                <Sun className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums">
                {details?.usualStartTime && details?.usualEndTime
                  ? `${details.usualStartTime} – ${details.usualEndTime}`
                  : "—"}
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                Earliest start: {details?.earliestStartTime ?? "—"} · Latest end:{" "}
                {details?.latestEndTime ?? "—"}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                {details?.peakTimeWindow ?? "No timed sessions in range"}
              </div>
            </Card>

            <Card>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Sessions &amp; Focus Length</span>
                <Timer className="h-4 w-4 text-violet-500" />
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums">
                {current.sessionCount} sessions
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                Avg: {formatDurationMinutes(details?.averageSessionMinutes ?? 0)} ·
                Longest:{" "}
                {formatDurationMinutes(details?.longestSessionMinutes ?? 0)}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                Consistency:{" "}
                {Math.round((current.activeDaysCount / current.dayCount) * 100)}%
              </div>
            </Card>
          </div>

          {/* All 5 Subject Cards: Physics | Chemistry | Combined Maths (Overall) | Pure Maths | Applied Maths */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
            {(details?.subjectBreakdowns ?? []).map((sb) => {
              const theme = SUBJECTS[sb.slug] ?? SUBJECTS.physics;
              const isCombined = sb.slug === "combined-mathematics";
              return (
                <Card key={sb.slug} className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)] truncate">
                      {sb.name}
                    </span>
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: theme.hex }}
                    />
                  </div>
                  <div
                    className="text-xl font-bold tabular-nums"
                    style={{ color: theme.hex }}
                  >
                    {sb.totalHours} hrs
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                    Timer {sb.timerHours}h · Manual {sb.manualHours}h ·{" "}
                    {sb.sharePercent}% share
                  </div>
                  {isCombined ? (
                    <div className="pt-1 space-y-1">
                      <div className="flex justify-between text-[10px] text-[var(--text-secondary)]">
                        <span>Pure {pureShareOfMaths}%</span>
                        <span>Applied {appliedShareOfMaths}%</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[var(--bg-muted)] overflow-hidden flex">
                        <div
                          style={{
                            width: `${pureShareOfMaths}%`,
                            backgroundColor: SUBJECTS["pure-mathematics"].hex,
                          }}
                        />
                        <div
                          style={{
                            width: `${appliedShareOfMaths}%`,
                            backgroundColor:
                              SUBJECTS["applied-mathematics"].hex,
                          }}
                        />
                      </div>
                    </div>
                  ) : (
                    <ProgressBar
                      value={sb.sharePercent}
                      colorHex={theme.hex}
                      heightClass="h-1.5"
                    />
                  )}
                </Card>
              );
            })}
          </div>

          {/* Trend & Deep Breakdown Charts */}
          {current.totalHours === 0 ? (
            <EmptyState
              icon={<BarChart3 className="h-5 w-5" />}
              title="No study data in this date range"
              description="Record sessions in Study Timer or enter study hours in Daily Tracker to see subject trends, Pure/Applied breakdowns, and studying-time analytics."
              action={
                <Link
                  href="/timer"
                  className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
                >
                  Open Study Timer
                </Link>
              }
            />
          ) : (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card>
                  <h2 className="text-sm font-semibold mb-3">
                    {mode === "yearly"
                      ? "Month-by-Month Study Hours"
                      : "Daily Study Trend (Hours by Subject)"}
                  </h2>
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      {mode === "yearly" ? (
                        <BarChart data={data.monthlySeries}>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke="rgba(148,163,184,0.15)"
                          />
                          <XAxis dataKey="month" stroke="#94a3b8" fontSize={11} />
                          <YAxis stroke="#94a3b8" fontSize={11} unit="h" />
                          <Tooltip formatter={(v) => [`${v} hrs`]} />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Bar
                            dataKey="physics"
                            name="Physics"
                            stackId="a"
                            fill={SUBJECTS.physics.hex}
                          />
                          <Bar
                            dataKey="chemistry"
                            name="Chemistry"
                            stackId="a"
                            fill={SUBJECTS.chemistry.hex}
                          />
                          {mathsView === "combined" ? (
                            <Bar
                              dataKey="combinedMaths"
                              name="Combined Maths"
                              stackId="a"
                              fill={SUBJECTS["combined-mathematics"].hex}
                            />
                          ) : (
                            <>
                              <Bar
                                dataKey="pureMaths"
                                name="Pure Maths"
                                stackId="a"
                                fill={SUBJECTS["pure-mathematics"].hex}
                              />
                              <Bar
                                dataKey="appliedMaths"
                                name="Applied Maths"
                                stackId="a"
                                fill={SUBJECTS["applied-mathematics"].hex}
                              />
                            </>
                          )}
                        </BarChart>
                      ) : (
                        <LineChart data={current.dailySeries}>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke="rgba(148,163,184,0.15)"
                          />
                          <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} />
                          <YAxis stroke="#94a3b8" fontSize={11} unit="h" />
                          <Tooltip formatter={(v) => [`${v} hrs`]} />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <ReferenceLine
                            y={targetHours}
                            stroke="#10b981"
                            strokeDasharray="4 4"
                            label={{
                              value: `Target ${targetHours}h`,
                              position: "insideTopRight",
                              fill: "#10b981",
                              fontSize: 10,
                            }}
                          />
                          <Line
                            type="monotone"
                            dataKey="totalHours"
                            name="Total"
                            stroke="var(--text-primary)"
                            strokeWidth={2}
                            dot={false}
                          />
                          <Line
                            type="monotone"
                            dataKey="physics"
                            name="Physics"
                            stroke={SUBJECTS.physics.hex}
                            strokeWidth={2}
                          />
                          <Line
                            type="monotone"
                            dataKey="chemistry"
                            name="Chemistry"
                            stroke={SUBJECTS.chemistry.hex}
                            strokeWidth={2}
                          />
                          {mathsView === "combined" ? (
                            <Line
                              type="monotone"
                              dataKey="combinedMaths"
                              name="Combined Maths"
                              stroke={SUBJECTS["combined-mathematics"].hex}
                              strokeWidth={2}
                            />
                          ) : (
                            <>
                              <Line
                                type="monotone"
                                dataKey="pureMaths"
                                name="Pure Maths"
                                stroke={SUBJECTS["pure-mathematics"].hex}
                                strokeWidth={2}
                              />
                              <Line
                                type="monotone"
                                dataKey="appliedMaths"
                                name="Applied Maths"
                                stroke={SUBJECTS["applied-mathematics"].hex}
                                strokeWidth={2}
                              />
                            </>
                          )}
                        </LineChart>
                      )}
                    </ResponsiveContainer>
                  </div>
                </Card>

                {/* Dedicated Pure vs Applied vs Combined Maths Analysis */}
                <Card>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <h2 className="text-sm font-semibold">
                      Combined Maths: Pure vs Applied Individual Analysis
                    </h2>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      Total: {combinedHours}h (Pure {pureHours}h + Applied{" "}
                      {appliedHours}h)
                    </span>
                  </div>
                  <div className="h-72 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      {mode === "yearly" ? (
                        <BarChart data={data.monthlySeries}>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke="rgba(148,163,184,0.15)"
                          />
                          <XAxis dataKey="month" stroke="#94a3b8" fontSize={11} />
                          <YAxis stroke="#94a3b8" fontSize={11} unit="h" />
                          <Tooltip formatter={(v) => [`${v} hrs`]} />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Bar
                            dataKey="pureMaths"
                            name="Pure Maths"
                            stackId="cm"
                            fill={SUBJECTS["pure-mathematics"].hex}
                          />
                          <Bar
                            dataKey="appliedMaths"
                            name="Applied Maths"
                            stackId="cm"
                            fill={SUBJECTS["applied-mathematics"].hex}
                            radius={[4, 4, 0, 0]}
                          />
                        </BarChart>
                      ) : (
                        <BarChart data={current.dailySeries}>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke="rgba(148,163,184,0.15)"
                          />
                          <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} />
                          <YAxis stroke="#94a3b8" fontSize={11} unit="h" />
                          <Tooltip formatter={(v) => [`${v} hrs`]} />
                          <Legend wrapperStyle={{ fontSize: 11 }} />
                          <Bar
                            dataKey="pureMaths"
                            name="Pure Maths"
                            stackId="cm"
                            fill={SUBJECTS["pure-mathematics"].hex}
                          />
                          <Bar
                            dataKey="appliedMaths"
                            name="Applied Maths"
                            stackId="cm"
                            fill={SUBJECTS["applied-mathematics"].hex}
                            radius={[4, 4, 0, 0]}
                          />
                        </BarChart>
                      )}
                    </ResponsiveContainer>
                  </div>
                </Card>

                {/* Time-of-Day Studying Windows */}
                <Card>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <h2 className="text-sm font-semibold">
                      When You Study (Time-of-Day Windows)
                    </h2>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      Asia/Colombo clock hours
                    </span>
                  </div>
                  <div className="h-64 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={details?.timeOfDayBuckets ?? []}>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="rgba(148,163,184,0.15)"
                        />
                        <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} />
                        <YAxis stroke="#94a3b8" fontSize={11} unit="h" />
                        <Tooltip
                          formatter={(val) => [`${val} hrs`, "Study Time"]}
                          labelFormatter={(lbl, payload) => {
                            const row = payload?.[0]?.payload as
                              | { rangeLabel?: string; sessionCount?: number }
                              | undefined;
                            return row
                              ? `${lbl} (${row.rangeLabel}) · ${row.sessionCount} sessions`
                              : String(lbl);
                          }}
                        />
                        <Bar
                          dataKey="hours"
                          name="Hours"
                          fill="#6366f1"
                          radius={[6, 6, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                {/* Subject Totals & Category Distribution */}
                <Card>
                  <h2 className="text-sm font-semibold mb-3">
                    Subject Comparison &amp; Study Categories
                  </h2>
                  <div className="grid grid-cols-1 gap-4">
                    <div className="h-32 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={subjectData} layout="vertical">
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke="rgba(148,163,184,0.15)"
                          />
                          <XAxis
                            type="number"
                            stroke="#94a3b8"
                            fontSize={11}
                            unit="h"
                          />
                          <YAxis
                            dataKey="subject"
                            type="category"
                            width={110}
                            stroke="#94a3b8"
                            fontSize={11}
                          />
                          <Tooltip formatter={(v) => [`${v} hrs`]} />
                          <Bar dataKey="hours" name="Hours" radius={[0, 6, 6, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="h-28 w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={categoryData}>
                          <CartesianGrid
                            strokeDasharray="3 3"
                            stroke="rgba(148,163,184,0.15)"
                          />
                          <XAxis
                            dataKey="category"
                            stroke="#94a3b8"
                            fontSize={11}
                          />
                          <YAxis stroke="#94a3b8" fontSize={11} unit="h" />
                          <Tooltip formatter={(v) => [`${v} hrs`]} />
                          <Bar
                            dataKey="hours"
                            name="Hours"
                            fill="#3b82f6"
                            radius={[6, 6, 0, 0]}
                          />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>
                </Card>
              </div>

              {/* Daily Target Attainment Chart */}
              {mode !== "yearly" && (details?.dailyStatusSeries.length ?? 0) > 0 && (
                <Card>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <h2 className="text-sm font-semibold">
                      Daily Target Attainment Breakdown
                    </h2>
                    <span className="text-xs text-[var(--text-muted)]">
                      Green: Met {targetHours}h target · Blue: Studied under
                      target
                    </span>
                  </div>
                  <div className="h-52 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={details!.dailyStatusSeries}>
                        <CartesianGrid
                          strokeDasharray="3 3"
                          stroke="rgba(148,163,184,0.15)"
                        />
                        <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} />
                        <YAxis stroke="#94a3b8" fontSize={11} unit="h" />
                        <Tooltip formatter={(v) => [`${v} hrs`, "Studied"]} />
                        <ReferenceLine
                          y={targetHours}
                          stroke="#10b981"
                          strokeDasharray="3 3"
                        />
                        <Bar dataKey="totalHours" radius={[4, 4, 0, 0]}>
                          {details!.dailyStatusSeries.map((entry) => (
                            <Cell
                              key={entry.date}
                              fill={dayStatusColors[entry.status]}
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
              )}

              {/* Subject x Category Matrix Table */}
              <Card>
                <div className="flex items-center gap-2 mb-3">
                  <BookOpen className="h-4 w-4 text-blue-500" />
                  <h2 className="text-sm font-semibold">
                    Subject &amp; Category Matrix (Combined Maths Overall + Pure
                    &amp; Applied Individual)
                  </h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                        <th className="py-2 pr-3 font-medium">Subject</th>
                        <th className="py-2 px-2 font-medium text-right">
                          Theory
                        </th>
                        <th className="py-2 px-2 font-medium text-right">
                          MCQ / Practice Q
                        </th>
                        <th className="py-2 px-2 font-medium text-right">
                          Structure
                        </th>
                        <th className="py-2 px-2 font-medium text-right">
                          Essay
                        </th>
                        <th className="py-2 px-2 font-medium text-right">
                          Timer
                        </th>
                        <th className="py-2 px-2 font-medium text-right">
                          Manual
                        </th>
                        <th className="py-2 px-2 font-medium text-right">
                          Total
                        </th>
                        <th className="py-2 pl-2 font-medium text-right">
                          Share
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {(details?.subjectBreakdowns ?? []).map((row) => (
                        <tr
                          key={row.slug}
                          className={
                            row.slug === "combined-mathematics"
                              ? "bg-indigo-500/5 font-semibold"
                              : "hover:bg-[var(--bg-elevated)]/40"
                          }
                        >
                          <td className="py-2 pr-3">
                            <SubjectBadge slug={row.slug} />
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums">
                            {row.byCategory.theory}h
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums">
                            {row.byCategory.mcq}h
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums">
                            {row.byCategory.structure}h
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums">
                            {row.byCategory.essay}h
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums text-[var(--text-secondary)]">
                            {row.timerHours}h
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums text-[var(--text-secondary)]">
                            {row.manualHours}h
                          </td>
                          <td className="py-2 px-2 text-right tabular-nums font-bold">
                            {row.totalHours}h
                          </td>
                          <td className="py-2 pl-2 text-right tabular-nums text-[var(--text-muted)]">
                            {row.sharePercent}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>

              {/* Detailed Studying Times & Session Log Table */}
              <Card>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h2 className="text-sm font-semibold">
                    Detailed Studying Times &amp; Session Log (
                    {filteredLogs.length})
                  </h2>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <select
                      value={logSubjectFilter}
                      onChange={(e) =>
                        setLogSubjectFilter(e.target.value as LogSubjectFilter)
                      }
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 outline-none"
                    >
                      <option value="all">All Subjects</option>
                      <option value="physics">Physics</option>
                      <option value="chemistry">Chemistry</option>
                      <option value="combined-mathematics">
                        Combined Maths (Pure + Applied)
                      </option>
                      <option value="pure-mathematics">Pure Mathematics</option>
                      <option value="applied-mathematics">
                        Applied Mathematics
                      </option>
                    </select>
                    <select
                      value={logSourceFilter}
                      onChange={(e) =>
                        setLogSourceFilter(e.target.value as LogSourceFilter)
                      }
                      className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 outline-none"
                    >
                      <option value="all">Timer &amp; Manual</option>
                      <option value="timer">Timer Only</option>
                      <option value="manual">Manual Entries</option>
                    </select>
                  </div>
                </div>

                {filteredLogs.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[var(--text-muted)]">
                    No timestamped sessions match the selected filters in this
                    window (manual daily tracker minutes are included in the
                    charts and matrix above).
                  </p>
                ) : (
                  <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead className="sticky top-0 bg-[var(--bg-surface)] z-10">
                        <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                          <th className="py-2 pr-3 font-medium">Date</th>
                          <th className="py-2 px-2 font-medium">Study Time</th>
                          <th className="py-2 px-2 font-medium">Subject</th>
                          <th className="py-2 px-2 font-medium">
                            Term &amp; Chapter
                          </th>
                          <th className="py-2 px-2 font-medium">Category</th>
                          <th className="py-2 px-2 font-medium">Source</th>
                          <th className="py-2 px-2 font-medium text-right">
                            Active
                          </th>
                          <th className="py-2 pl-2 font-medium text-right">
                            Paused
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {filteredLogs.map((log) => (
                          <tr
                            key={log.id}
                            className="hover:bg-[var(--bg-elevated)]/40"
                          >
                            <td className="py-2 pr-3 tabular-nums whitespace-nowrap">
                              {log.date}
                            </td>
                            <td className="py-2 px-2 tabular-nums whitespace-nowrap font-medium">
                              {log.startClock} → {log.endClock}
                            </td>
                            <td className="py-2 px-2 whitespace-nowrap">
                              <SubjectBadge slug={log.subjectSlug} />
                            </td>
                            <td className="py-2 px-2">
                              <span className="font-medium">{log.termName}</span>
                              {log.chapterName ? ` · ${log.chapterName}` : ""}
                            </td>
                            <td className="py-2 px-2 whitespace-nowrap">
                              {formatCategoryLabel(
                                log.subjectSlug,
                                log.category
                              )}
                            </td>
                            <td className="py-2 px-2 capitalize text-[var(--text-secondary)]">
                              {log.source}
                            </td>
                            <td className="py-2 px-2 text-right tabular-nums font-semibold">
                              {formatDurationMinutes(log.activeMinutes)}
                            </td>
                            <td className="py-2 pl-2 text-right tabular-nums text-[var(--text-muted)]">
                              {log.pausedMinutes > 0
                                ? formatDurationMinutes(log.pausedMinutes)
                                : "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}

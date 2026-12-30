"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BarChart3 } from "lucide-react";
import { Card, EmptyState, PageHeader, ProgressBar } from "@/components/shared/UI";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { SUBJECTS } from "@/lib/constants/subjects";
import { addDaysToDateString, toColomboDateString } from "@/lib/date/colombo";
import type { DateRangeAnalyticsResult } from "@/lib/analytics/calculations";
import type { TermSummary } from "@/types";

type AnalyticsMode = "daily" | "weekly" | "monthly" | "yearly" | "custom";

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
}

export function StudyAnalyticsView() {
  const today = toColomboDateString();
  const [mode, setMode] = useState<AnalyticsMode>("weekly");
  const [mathsView, setMathsView] = useState<"combined" | "split">("combined");
  const [anchor, setAnchor] = useState(today);
  const [customStart, setCustomStart] = useState(addDaysToDateString(today, -6));
  const [customEnd, setCustomEnd] = useState(today);
  const [data, setData] = useState<AnalyticsApiResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const loadedKeyRef = useRef("");
  const queryKey = `${mode}|${anchor}|${customStart}|${customEnd}`;

  const load = useCallback(async () => {
    if (loadedKeyRef.current !== queryKey) setLoading(true);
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
    load();
  }, [load]);

  useLiveRefresh(load, 20000);

  const current = data?.current;
  const previous = data?.previous;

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
        { category: "MCQ / Practice Q", hours: current.byCategory.mcq },
        { category: "Structure", hours: current.byCategory.structure },
        { category: "Essay", hours: current.byCategory.essay },
      ]
    : [];

  const deltaHours =
    current && previous
      ? Number((current.totalHours - previous.totalHours).toFixed(2))
      : 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Study Analytics"
        subtitle="100% computed from stored study sessions and daily tracker entries (midnight split in Asia/Colombo)."
      />

      {/* Mode Selector & Range Controls */}
      <Card className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {(["daily", "weekly", "monthly", "yearly", "custom"] as AnalyticsMode[]).map(
            (m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`rounded-xl px-3.5 py-1.5 text-xs font-medium capitalize transition-colors ${
                  mode === m
                    ? "bg-blue-600 text-white"
                    : "border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                }`}
              >
                {m}
              </button>
            )
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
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
              Pure + Applied Split
            </button>
          </div>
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
            Calculating analytics...
          </p>
        </Card>
      ) : current ? (
        <>
          {/* Summary KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <div className="text-xs text-[var(--text-secondary)]">
                Total Study Hours ({current.startDate} → {current.endDate})
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums text-blue-600 dark:text-blue-400">
                {current.totalHours} hrs
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                vs previous period: {deltaHours >= 0 ? `+${deltaHours}` : deltaHours} hrs
              </div>
            </Card>

            <Card>
              <div className="text-xs text-[var(--text-secondary)]">
                Daily Average ({current.dayCount} days)
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums">
                {current.averageDailyHours} hrs
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                Active study days: {current.activeDaysCount}/{current.dayCount}
              </div>
            </Card>

            <Card>
              <div className="text-xs text-[var(--text-secondary)]">
                Period Target Completion
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {data.dailyTargetHours > 0
                  ? Math.min(
                      100,
                      Math.round(
                        (current.totalHours /
                          (data.dailyTargetHours * current.dayCount)) *
                          100
                      )
                    )
                  : 0}
                %
              </div>
              <div className="mt-2">
                <ProgressBar
                  value={
                    data.dailyTargetHours > 0
                      ? (current.totalHours /
                          (data.dailyTargetHours * current.dayCount)) *
                        100
                      : 0
                  }
                  colorHex="#10b981"
                />
              </div>
            </Card>

            <Card>
              <div className="text-xs text-[var(--text-secondary)]">
                Recorded Sessions
              </div>
              <div className="mt-1.5 text-2xl font-bold tabular-nums">
                {current.sessionCount}
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                Consistency:{" "}
                {Math.round((current.activeDaysCount / current.dayCount) * 100)}%
              </div>
            </Card>
          </div>

          {/* Subject Overall Totals (Combined Mathematics combines Pure + Applied) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Card>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Physics</span>
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: SUBJECTS.physics.hex }}
                />
              </div>
              <div className="mt-1.5 text-xl font-bold tabular-nums">
                {current.bySubject.physics} hrs
              </div>
            </Card>
            <Card>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Chemistry</span>
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: SUBJECTS.chemistry.hex }}
                />
              </div>
              <div className="mt-1.5 text-xl font-bold tabular-nums">
                {current.bySubject.chemistry} hrs
              </div>
            </Card>
            <Card>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Combined Mathematics (Overall)</span>
                <span
                  className="h-2.5 w-2.5 rounded-full"
                  style={{ backgroundColor: SUBJECTS["combined-mathematics"].hex }}
                />
              </div>
              <div className="mt-1.5 text-xl font-bold tabular-nums text-indigo-500">
                {current.bySubject["combined-mathematics"]} hrs
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                Pure: {current.bySubject["pure-mathematics"]}h · Applied:{" "}
                {current.bySubject["applied-mathematics"]}h
              </div>
            </Card>
          </div>

          {/* Trend Charts */}
          {current.totalHours === 0 ? (
            <EmptyState
              icon={<BarChart3 className="h-5 w-5" />}
              title="No study data in this date range"
              description="Record sessions in Study Timer or enter study hours in Daily Tracker to see real charts here."
            />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card>
                <h2 className="text-sm font-semibold mb-4">
                  {mode === "yearly"
                    ? "Month-by-Month Study Hours"
                    : "Daily Study Trend (Hours by Subject)"}
                </h2>
                <div className="h-72 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    {mode === "yearly" ? (
                      <BarChart data={data.monthlySeries}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                        <XAxis dataKey="month" stroke="#94a3b8" fontSize={11} />
                        <YAxis stroke="#94a3b8" fontSize={11} />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="physics" name="Physics" stackId="a" fill={SUBJECTS.physics.hex} />
                        <Bar dataKey="chemistry" name="Chemistry" stackId="a" fill={SUBJECTS.chemistry.hex} />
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
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                        <XAxis dataKey="label" stroke="#94a3b8" fontSize={11} />
                        <YAxis stroke="#94a3b8" fontSize={11} />
                        <Tooltip />
                        <Legend />
                        <Line type="monotone" dataKey="totalHours" name="Total" stroke="var(--text-primary)" strokeWidth={2} dot={false} />
                        <Line type="monotone" dataKey="physics" name="Physics" stroke={SUBJECTS.physics.hex} strokeWidth={2} />
                        <Line type="monotone" dataKey="chemistry" name="Chemistry" stroke={SUBJECTS.chemistry.hex} strokeWidth={2} />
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

              <Card>
                <h2 className="text-sm font-semibold mb-4">
                  Subject & Category Breakdown (Hours)
                </h2>
                <div className="grid grid-cols-1 gap-4">
                  <div className="h-36 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={subjectData} layout="vertical">
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                        <XAxis type="number" stroke="#94a3b8" fontSize={11} />
                        <YAxis dataKey="subject" type="category" width={110} stroke="#94a3b8" fontSize={11} />
                        <Tooltip />
                        <Bar dataKey="hours" name="Hours" radius={[0, 6, 6, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="h-32 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={categoryData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                        <XAxis dataKey="category" stroke="#94a3b8" fontSize={11} />
                        <YAxis stroke="#94a3b8" fontSize={11} />
                        <Tooltip />
                        <Bar dataKey="hours" name="Hours" fill="#3b82f6" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </Card>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}


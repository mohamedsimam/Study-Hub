"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BedDouble,
  CheckCircle2,
  Clock,
  Moon,
  Sun,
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
  formatMinutesAsHours,
} from "@/components/shared/UI";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { addDaysToDateString, toColomboDateString } from "@/lib/date/colombo";
import {
  formatMinutesToReadableDuration,
  type SleepAnalyticsResult,
  type SleepDayStatus,
} from "@/lib/sleep/calculations";

type SleepMode = "weekly" | "monthly" | "yearly" | "all" | "custom";
type LogFilter = "all" | "optimal" | "harm_excess" | "deficit";

interface SleepAnalyticsApiResponse {
  mode: SleepMode;
  today: string;
  analytics: SleepAnalyticsResult;
}

function formatAxisBedHour(hour: number): string {
  const normalized = ((hour % 24) + 24) % 24;
  const h = Math.floor(normalized);
  const m = Math.round((normalized - h) * 60) % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function statusMeta(status: SleepDayStatus): {
  label: string;
  badgeClass: string;
} {
  if (status === "optimal") {
    return {
      label: "Optimal (6h)",
      badgeClass:
        "border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    };
  }
  if (status === "harm_excess") {
    return {
      label: "Harm Sleep (>6h)",
      badgeClass:
        "border-rose-500/35 bg-rose-500/15 text-rose-700 dark:text-rose-300",
    };
  }
  if (status === "deficit") {
    return {
      label: "Less Than 6h",
      badgeClass:
        "border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300",
    };
  }
  return {
    label: "Not Logged",
    badgeClass:
      "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)]",
  };
}

export function SleepAnalyticsView() {
  const today = toColomboDateString();
  const [mode, setMode] = useState<SleepMode>("weekly");
  const [anchor, setAnchor] = useState(today);
  const [customStart, setCustomStart] = useState(addDaysToDateString(today, -13));
  const [customEnd, setCustomEnd] = useState(today);
  const [logFilter, setLogFilter] = useState<LogFilter>("all");
  const [data, setData] = useState<SleepAnalyticsApiResponse | null>(null);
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
      const res = await fetch(`/api/sleep-analytics?${qs.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        loadedKeyRef.current = queryKey;
        setData((await res.json()) as SleepAnalyticsApiResponse);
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

  const analytics = data?.analytics;

  const durationChartData = (analytics?.dailySeries ?? []).map((d) => ({
    date: d.recordDate.slice(5),
    fullDate: d.recordDate,
    nightHours: d.nightSleepHours,
    eveningHours: d.eveningSleepHours,
    totalHours: d.totalSleepHours,
    status: d.status,
  }));

  const scheduleChartData = (analytics?.dailySeries ?? [])
    .filter((d) => d.bedtimeAxisHour !== null || d.wakeAxisHour !== null)
    .map((d) => ({
      date: d.recordDate.slice(5),
      bedtimeHour: d.bedtimeAxisHour,
      wakeHour: d.wakeAxisHour,
      bedtimeLabel: d.sleepingTime || "—",
      wakeLabel: d.wakeUpTime || "—",
    }));

  const loggedRows = [...(analytics?.dailySeries ?? [])]
    .reverse()
    .filter((d) => {
      if (
        d.status === "unlogged" &&
        !d.sleepingTime &&
        !d.wakeUpTime &&
        !d.eveningSleepStart
      ) {
        return false;
      }
      if (logFilter === "all") return true;
      return d.status === logFilter;
    });

  const rollingDiff =
    (analytics?.rolling7DayAvgMinutes ?? 0) -
    (analytics?.optimalTargetMinutes ?? 360);

  const barColors: Record<SleepDayStatus, string> = {
    optimal: "#10b981",
    harm_excess: "#f43f5e",
    deficit: "#f59e0b",
    unlogged: "#64748b",
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sleep Time Analytics"
        subtitle="Strict 6-hour daily sleep benchmark: tracks bedtime, wake-up window, evening naps, harm sleep (>6h), and deficit (<6h)."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/daily-tracker"
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Open Daily Tracker
            </Link>
            {(["weekly", "monthly", "yearly", "all", "custom"] as const).map(
              (m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                    mode === m
                      ? "bg-blue-600 text-white"
                      : "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                  }`}
                >
                  {m === "all" ? "All Logged" : m}
                </button>
              )
            )}
          </div>
        }
      />

      {/* Period Filters */}
      {mode !== "all" && (
        <Card className="flex flex-wrap items-center gap-4 text-xs">
          {mode === "custom" ? (
            <>
              <label className="flex items-center gap-2">
                <span className="text-[var(--text-secondary)]">From:</span>
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5"
                />
              </label>
              <label className="flex items-center gap-2">
                <span className="text-[var(--text-secondary)]">To:</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5"
                />
              </label>
            </>
          ) : (
            <label className="flex items-center gap-2">
              <span className="text-[var(--text-secondary)]">Reference Date:</span>
              <input
                type="date"
                value={anchor}
                onChange={(e) => e.target.value && setAnchor(e.target.value)}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5"
              />
            </label>
          )}
          {analytics && (
            <span className="text-[var(--text-muted)]">
              Window: {analytics.startDate} → {analytics.endDate} (
              {analytics.loggedDaysCount} logged of {analytics.totalDaysInRange}{" "}
              days)
            </span>
          )}
        </Card>
      )}

      {loading && !analytics ? (
        <Card>
          <p className="py-10 text-center text-sm text-[var(--text-secondary)]">
            Analyzing your sleep records...
          </p>
        </Card>
      ) : !analytics || analytics.loggedDaysCount === 0 && !analytics.latestLoggedDay ? (
        <EmptyState
          icon={<Moon className="h-5 w-5" />}
          title="No sleep records logged yet"
          description="Enter your Sleeping Time, Wake-up Time, or Evening Sleep Start & Waked Up times in the Daily Tracker to unlock sleep timing and 6-hour health analytics."
          action={
            <Link
              href="/daily-tracker"
              className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              Log Today&apos;s Sleep
            </Link>
          }
        />
      ) : (
        <>
          {/* Current Status Banner — "How it's going now" */}
          <Card className="border-violet-500/25">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-violet-500">
                    Current Sleep Status (6h Target)
                  </span>
                  {analytics.rolling7DayAvgMinutes > 0 && (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusMeta(analytics.rolling7DayStatus).badgeClass}`}
                    >
                      {analytics.rolling7DayStatus === "optimal" ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <AlertTriangle className="h-3 w-3" />
                      )}
                      <span>
                        7-Day Avg: {statusMeta(analytics.rolling7DayStatus).label}
                      </span>
                    </span>
                  )}
                </div>

                <h2 className="text-lg font-bold text-[var(--text-primary)]">
                  {analytics.rolling7DayAvgMinutes === 0
                    ? "Log this week's sleep to see your live 7-day trend."
                    : analytics.rolling7DayStatus === "optimal"
                      ? "Right on your 6h 00m daily sleep target this week."
                      : analytics.rolling7DayStatus === "harm_excess"
                        ? `Averaging ${formatMinutesAsHours(analytics.rolling7DayAvgMinutes)}/day (+${formatMinutesToReadableDuration(rollingDiff)} Harm Sleep above 6h).`
                        : `Averaging ${formatMinutesAsHours(analytics.rolling7DayAvgMinutes)}/day (${formatMinutesToReadableDuration(rollingDiff)} short of 6h target).`}
                </h2>

                {analytics.latestLoggedDay && (
                  <p className="text-xs text-[var(--text-secondary)]">
                    Latest logged day ({analytics.latestLoggedDay.recordDate}):{" "}
                    <strong>
                      {formatMinutesAsHours(
                        analytics.latestLoggedDay.totalSleepMinutes
                      )}
                    </strong>{" "}
                    (Night{" "}
                    {formatMinutesAsHours(
                      analytics.latestLoggedDay.nightSleepMinutes
                    )}
                    {analytics.latestLoggedDay.eveningSleepMinutes > 0
                      ? ` + Evening ${formatMinutesAsHours(
                          analytics.latestLoggedDay.eveningSleepMinutes
                        )}`
                      : ""}
                    )
                    {analytics.latestLoggedDay.previousDaySleepingTime &&
                    analytics.latestLoggedDay.wakeUpTime
                      ? ` · ${analytics.latestLoggedDay.previousDaySleepingTime} → ${analytics.latestLoggedDay.wakeUpTime}`
                      : ""}
                  </p>
                )}
              </div>

              {analytics.trendVsPreviousMinutes !== null && (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-3 text-xs shrink-0">
                  <div className="text-[var(--text-muted)]">
                    Period Shift vs Prior Window
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-sm font-bold tabular-nums">
                    {analytics.trendVsPreviousMinutes >= 0 ? (
                      <TrendingUp className="h-4 w-4 text-blue-500" />
                    ) : (
                      <TrendingDown className="h-4 w-4 text-amber-500" />
                    )}
                    <span>
                      {analytics.trendVsPreviousMinutes >= 0 ? "+" : "-"}
                      {formatMinutesToReadableDuration(
                        analytics.trendVsPreviousMinutes
                      )}
                      /day
                    </span>
                  </div>
                </div>
              )}
            </div>
          </Card>

          {/* Summary KPI Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Average Sleep / Day</span>
                <Moon className="h-4 w-4 text-violet-500" />
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums">
                {formatMinutesAsHours(analytics.averageTotalMinutes)}
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                Night {formatMinutesAsHours(analytics.averageNightMinutes)} ·
                Evening {formatMinutesAsHours(analytics.averageEveningMinutes)}
              </div>
              <div className="mt-2">
                <ProgressBar
                  value={Math.min(
                    100,
                    Math.round((analytics.averageTotalMinutes / 360) * 100)
                  )}
                  colorHex={
                    analytics.averageTotalMinutes > 360
                      ? "#f43f5e"
                      : analytics.averageTotalMinutes === 360
                        ? "#10b981"
                        : "#f59e0b"
                  }
                />
              </div>
            </Card>

            <Card>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Harm Sleep (&gt;6h) &amp; Deficit (&lt;6h)</span>
                <AlertTriangle className="h-4 w-4 text-rose-500" />
              </div>
              <div className="mt-2 flex items-baseline gap-3 text-sm font-bold tabular-nums">
                <span className="text-emerald-600 dark:text-emerald-400">
                  {analytics.optimalDaysCount} optimal
                </span>
                <span className="text-rose-600 dark:text-rose-400">
                  {analytics.harmExcessDaysCount} harm
                </span>
                <span className="text-amber-600 dark:text-amber-400">
                  {analytics.deficitDaysCount} less
                </span>
              </div>
              <div className="mt-2 text-[11px] text-[var(--text-muted)] space-y-0.5">
                <div>
                  Total Excess (&gt;6h):{" "}
                  <strong className="text-rose-500">
                    +{formatMinutesToReadableDuration(analytics.totalHarmExcessMinutes)}
                  </strong>
                </div>
                <div>
                  Total Deficit (&lt;6h):{" "}
                  <strong className="text-amber-500">
                    -{formatMinutesToReadableDuration(analytics.totalDeficitMinutes)}
                  </strong>
                </div>
              </div>
            </Card>

            <Card>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Usual Bedtime Window</span>
                <BedDouble className="h-4 w-4 text-blue-500" />
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums">
                {analytics.averageBedtime ?? "—"}
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                Earliest {analytics.earliestBedtime ?? "—"} · Latest{" "}
                {analytics.latestBedtime ?? "—"}
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                {analytics.bedtimeConsistencyMinutes !== null
                  ? `Bedtime variation: ±${analytics.bedtimeConsistencyMinutes}m`
                  : "Log 2+ bedtimes for consistency"}
              </div>
            </Card>

            <Card>
              <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Wake-up &amp; Evening Naps</span>
                <Sun className="h-4 w-4 text-amber-500" />
              </div>
              <div className="mt-2 text-2xl font-bold tabular-nums">
                {analytics.averageWakeTime ?? "—"}
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                Range: {analytics.earliestWakeTime ?? "—"} to{" "}
                {analytics.latestWakeTime ?? "—"}
              </div>
              <div className="mt-1 text-[11px] text-[var(--text-secondary)]">
                {analytics.eveningNapDaysCount} evening nap day
                {analytics.eveningNapDaysCount === 1 ? "" : "s"}
                {analytics.averageEveningStart && analytics.averageEveningEnd
                  ? ` (${analytics.averageEveningStart}–${analytics.averageEveningEnd})`
                  : ""}
              </div>
            </Card>
          </div>

          {/* Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-sm font-semibold">
                  Daily Sleep Duration vs 6h Target
                </h2>
                <span className="text-[11px] text-[var(--text-muted)]">
                  Line at 6.0 hrs (above = Harm Sleep)
                </span>
              </div>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={durationChartData}>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="rgba(148,163,184,0.15)"
                    />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} unit="h" />
                    <Tooltip
                      formatter={(val, name) => [`${val} hrs`, name]}
                      labelFormatter={(lbl, payload) => {
                        const row = payload?.[0]?.payload as
                          | { fullDate?: string; totalHours?: number; status?: SleepDayStatus }
                          | undefined;
                        if (!row) return String(lbl);
                        return `${row.fullDate} · Total ${row.totalHours}h (${statusMeta(row.status ?? "unlogged").label})`;
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <ReferenceLine
                      y={6}
                      stroke="#f43f5e"
                      strokeDasharray="4 4"
                      label={{
                        value: "6h Max Needed",
                        position: "insideTopRight",
                        fill: "#f43f5e",
                        fontSize: 10,
                      }}
                    />
                    <Bar
                      dataKey="nightHours"
                      stackId="sleep"
                      name="Night Sleep"
                      fill="#6366f1"
                      radius={[0, 0, 0, 0]}
                    />
                    <Bar
                      dataKey="eveningHours"
                      stackId="sleep"
                      name="Evening Sleep"
                      fill="#a855f7"
                      radius={[4, 4, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h2 className="text-sm font-semibold">
                  When You Sleep &amp; Wake Schedule
                </h2>
                <span className="text-[11px] text-[var(--text-muted)]">
                  24:00 = Midnight · 25:00 = 01:00 AM
                </span>
              </div>
              {scheduleChartData.length === 0 ? (
                <div className="h-72 flex items-center justify-center text-xs text-[var(--text-muted)]">
                  Enter Sleeping Time and Wake-up Time in Daily Tracker to plot
                  your sleep schedule.
                </div>
              ) : (
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={scheduleChartData}>
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke="rgba(148,163,184,0.15)"
                      />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis
                        yAxisId="left"
                        tick={{ fontSize: 11 }}
                        domain={["auto", "auto"]}
                        tickFormatter={(v) => formatAxisBedHour(Number(v))}
                      />
                      <Tooltip
                        formatter={(val, name) => [
                          formatAxisBedHour(Number(val)),
                          name,
                        ]}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Line
                        yAxisId="left"
                        type="monotone"
                        dataKey="bedtimeHour"
                        name="Sleeping Time"
                        stroke="#8b5cf6"
                        strokeWidth={2}
                        connectNulls
                      />
                      <Line
                        yAxisId="left"
                        type="monotone"
                        dataKey="wakeHour"
                        name="Wake-up Time"
                        stroke="#f59e0b"
                        strokeWidth={2}
                        connectNulls
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </div>

          {/* Sleep Status Distribution Bar */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-violet-500" />
                <h2 className="text-sm font-semibold">
                  6-Hour Threshold Outcome Breakdown
                </h2>
              </div>
              <span className="text-xs text-[var(--text-muted)]">
                Each day color-coded by Optimal (6h), Harm Excess (&gt;6h), or
                Deficit (&lt;6h)
              </span>
            </div>
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={durationChartData}>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    stroke="rgba(148,163,184,0.15)"
                  />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} unit="h" />
                  <Tooltip formatter={(val) => [`${val} hrs`, "Total Sleep"]} />
                  <ReferenceLine y={6} stroke="#10b981" strokeDasharray="3 3" />
                  <Bar dataKey="totalHours" radius={[4, 4, 0, 0]}>
                    {durationChartData.map((entry) => (
                      <Cell
                        key={entry.fullDate}
                        fill={barColors[entry.status]}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          {/* Daily Sleep History Table */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h2 className="text-sm font-semibold">Detailed Sleep Log</h2>
              <div className="flex flex-wrap gap-1.5 text-xs">
                {(
                  [
                    { key: "all", label: "All Logged" },
                    { key: "optimal", label: "Optimal (6h)" },
                    { key: "harm_excess", label: "Harm (>6h)" },
                    { key: "deficit", label: "Less (<6h)" },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => setLogFilter(f.key)}
                    className={`rounded-lg px-2.5 py-1 font-medium ${
                      logFilter === f.key
                        ? "bg-blue-600 text-white"
                        : "border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {loggedRows.length === 0 ? (
              <p className="py-6 text-center text-xs text-[var(--text-muted)]">
                No sleep rows match this filter in the selected date range.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                      <th className="py-2 pr-3 font-medium">Date</th>
                      <th className="py-2 px-2 font-medium">Prev Bedtime</th>
                      <th className="py-2 px-2 font-medium">Wake-up</th>
                      <th className="py-2 px-2 font-medium">Night Sleep</th>
                      <th className="py-2 px-2 font-medium">Evening Nap</th>
                      <th className="py-2 px-2 font-medium">Total</th>
                      <th className="py-2 px-2 font-medium">Vs 6h</th>
                      <th className="py-2 px-2 font-medium">Tonight Bed</th>
                      <th className="py-2 pl-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {loggedRows.map((row) => {
                      const meta = statusMeta(row.status);
                      return (
                        <tr
                          key={row.recordDate}
                          className="hover:bg-[var(--bg-elevated)]/40"
                        >
                          <td className="py-2 pr-3 font-medium whitespace-nowrap">
                            {row.recordDate}
                          </td>
                          <td className="py-2 px-2 tabular-nums text-[var(--text-secondary)]">
                            {row.previousDaySleepingTime || "—"}
                          </td>
                          <td className="py-2 px-2 tabular-nums text-[var(--text-secondary)]">
                            {row.wakeUpTime || "—"}
                          </td>
                          <td className="py-2 px-2 tabular-nums">
                            {formatMinutesAsHours(row.nightSleepMinutes)}
                          </td>
                          <td className="py-2 px-2 tabular-nums text-[var(--text-secondary)]">
                            {row.eveningSleepMinutes > 0
                              ? `${formatMinutesAsHours(row.eveningSleepMinutes)}${
                                  row.eveningSleepStart && row.eveningSleepEnd
                                    ? ` (${row.eveningSleepStart}–${row.eveningSleepEnd})`
                                    : ""
                                }`
                              : "—"}
                          </td>
                          <td className="py-2 px-2 tabular-nums font-semibold">
                            {formatMinutesAsHours(row.totalSleepMinutes)}
                          </td>
                          <td
                            className={`py-2 px-2 tabular-nums font-medium ${
                              row.status === "harm_excess"
                                ? "text-rose-500"
                                : row.status === "deficit"
                                  ? "text-amber-500"
                                  : "text-emerald-500"
                            }`}
                          >
                            {row.status === "unlogged"
                              ? "—"
                              : row.varianceMinutes === 0
                                ? "0m"
                                : `${row.varianceMinutes > 0 ? "+" : "-"}${formatMinutesToReadableDuration(row.varianceMinutes)}`}
                          </td>
                          <td className="py-2 px-2 tabular-nums text-[var(--text-secondary)]">
                            {row.sleepingTime || "—"}
                          </td>
                          <td className="py-2 pl-2">
                            <span
                              className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-medium whitespace-nowrap ${meta.badgeClass}`}
                            >
                              {meta.label}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}

"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { TrendingUp } from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/shared/UI";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { EXAM_SUBJECT_SLUGS, SUBJECTS, type SubjectSlug } from "@/lib/constants/subjects";
import type { SubjectExamStats } from "@/lib/analytics/calculations";
import type { ExamRecord, SubjectRecord } from "@/types";

interface ExamsApiResponse {
  exams: ExamRecord[];
  subjects: SubjectRecord[];
  subjectStats: SubjectExamStats[];
}

export function ExamAnalyticsView() {
  const [data, setData] = useState<ExamsApiResponse | null>(null);
  const [selectedTab, setSelectedTab] = useState<
    "comparison" | SubjectSlug
  >("comparison");

  const load = useCallback(async () => {
    const res = await fetch("/api/exams", { cache: "no-store" });
    if (res.ok) {
      setData((await res.json()) as ExamsApiResponse);
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void load();
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  useLiveRefresh(load, 20000);

  const stats = data?.subjectStats ?? [];
  const activeSubjectStat = stats.find((s) => s.subjectSlug === selectedTab);

  const comparisonChartData = stats.map((s) => ({
    subject: s.subjectName,
    average: s.averagePercentage,
    highest: s.highestPercentage,
    lowest: s.lowestPercentage,
    fill: SUBJECTS[s.subjectSlug].hex,
  }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Exam Analytics"
        subtitle="Dedicated performance dashboards for Physics, Chemistry, Combined Mathematics, Pure Mathematics, and Applied Mathematics."
      />

      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setSelectedTab("comparison")}
          className={`rounded-xl px-4 py-2 text-xs font-semibold transition-colors ${
            selectedTab === "comparison"
              ? "bg-blue-600 text-white"
              : "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
          }`}
        >
          Subject Comparison
        </button>
        {EXAM_SUBJECT_SLUGS.map((slug) => {
          const theme = SUBJECTS[slug];
          const active = selectedTab === slug;
          return (
            <button
              key={slug}
              onClick={() => setSelectedTab(slug)}
              className={`rounded-xl border px-4 py-2 text-xs font-semibold transition-colors ${
                active
                  ? "text-white"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
              }`}
              style={
                active
                  ? { backgroundColor: theme.hex, borderColor: theme.hex }
                  : undefined
              }
            >
              {theme.name}
            </button>
          );
        })}
      </div>

      {selectedTab === "comparison" ? (
        (data?.exams ?? []).length === 0 ? (
          <EmptyState
            icon={<TrendingUp className="h-5 w-5" />}
            title="No exam results yet"
            description="Add examinations in Exam Manager to unlock subject averages, trends, and comparisons."
          />
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
              {stats.map((s) => (
                <Card key={s.subjectSlug}>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold">
                      {s.subjectName}
                    </span>
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: SUBJECTS[s.subjectSlug].hex }}
                    />
                  </div>
                  <div className="mt-2 text-2xl font-bold tabular-nums">
                    {s.averagePercentage}%
                  </div>
                  <div className="mt-2 grid grid-cols-3 text-[11px] text-[var(--text-secondary)]">
                    <div>
                      <span className="text-[var(--text-muted)] block">
                        Exams
                      </span>
                      <span className="font-semibold tabular-nums">
                        {s.count}
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] block">
                        Highest
                      </span>
                      <span className="font-semibold tabular-nums text-emerald-400">
                        {s.highestPercentage}%
                      </span>
                    </div>
                    <div>
                      <span className="text-[var(--text-muted)] block">
                        Lowest
                      </span>
                      <span className="font-semibold tabular-nums text-amber-400">
                        {s.lowestPercentage}%
                      </span>
                    </div>
                  </div>
                </Card>
              ))}
            </div>

            <Card>
              <h2 className="text-sm font-semibold mb-4">
                Subject Comparison (Average / Highest / Lowest %)
              </h2>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={comparisonChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                    <XAxis dataKey="subject" stroke="#94a3b8" fontSize={11} />
                    <YAxis domain={[0, 100]} stroke="#94a3b8" fontSize={11} />
                    <Tooltip />
                    <Bar dataKey="average" name="Average %" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="highest" name="Highest %" fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="lowest" name="Lowest %" fill="#f59e0b" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>
        )
      ) : activeSubjectStat ? (
        activeSubjectStat.count === 0 ? (
          <EmptyState
            icon={<TrendingUp className="h-5 w-5" />}
            title={`No ${activeSubjectStat.subjectName} exams recorded`}
            description="Add an exam for this subject in Exam Manager to see date-wise performance trends."
          />
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
              <Card>
                <div className="text-xs text-[var(--text-secondary)]">
                  Average Score
                </div>
                <div className="mt-1 text-2xl font-bold tabular-nums">
                  {activeSubjectStat.averagePercentage}%
                </div>
              </Card>
              <Card>
                <div className="text-xs text-[var(--text-secondary)]">
                  Highest
                </div>
                <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-400">
                  {activeSubjectStat.highestPercentage}%
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {activeSubjectStat.highestMarksLabel}
                </div>
              </Card>
              <Card>
                <div className="text-xs text-[var(--text-secondary)]">
                  Lowest
                </div>
                <div className="mt-1 text-2xl font-bold tabular-nums text-amber-400">
                  {activeSubjectStat.lowestPercentage}%
                </div>
                <div className="text-[11px] text-[var(--text-muted)]">
                  {activeSubjectStat.lowestMarksLabel}
                </div>
              </Card>
              <Card>
                <div className="text-xs text-[var(--text-secondary)]">
                  Total Exams
                </div>
                <div className="mt-1 text-2xl font-bold tabular-nums">
                  {activeSubjectStat.count}
                </div>
              </Card>
            </div>

            <Card>
              <h2 className="text-sm font-semibold mb-4">
                {activeSubjectStat.subjectName} — Date-wise Performance Trend
              </h2>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={activeSubjectStat.exams.map((e) => ({
                      date: e.examDate,
                      name: e.name,
                      label: `${e.name} — ${e.examDate}`,
                      percentage: e.percentage,
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.15)" />
                    <XAxis
                      dataKey="label"
                      stroke="#94a3b8"
                      fontSize={11}
                      angle={-30}
                      textAnchor="end"
                      height={70}
                    />
                    <YAxis domain={[0, 100]} stroke="#94a3b8" fontSize={11} />
                    <Tooltip />
                    <Line
                      type="monotone"
                      dataKey="percentage"
                      name="Score %"
                      stroke={SUBJECTS[activeSubjectStat.subjectSlug].hex}
                      strokeWidth={2.5}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="overflow-x-auto">
              <h2 className="text-sm font-semibold mb-3">Exam History</h2>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-2 pr-3">Date</th>
                    <th className="py-2 px-3">Exam</th>
                    <th className="py-2 px-3">Marks</th>
                    <th className="py-2 pl-3">Percentage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {activeSubjectStat.exams.map((e) => (
                    <tr key={e.id}>
                      <td className="py-2 pr-3 tabular-nums">{e.examDate}</td>
                      <td className="py-2 px-3 font-medium">{e.name}</td>
                      <td className="py-2 px-3 tabular-nums">
                        {e.marksObtained} / {e.totalMarks}
                      </td>
                      <td className="py-2 pl-3 font-bold tabular-nums text-emerald-400">
                        {e.percentage}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        )
      ) : null}
    </div>
  );
}


"use client";

import React from "react";
import { SUBJECTS, type SubjectSlug } from "@/lib/constants/subjects";
import type { TaskPriority, TaskStatus, TermStatus } from "@/types";

export function formatDurationSeconds(totalSeconds: number): string {
  const secs = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function formatHoursFromSeconds(totalSeconds: number): string {
  return `${(Math.max(0, totalSeconds) / 3600).toFixed(2)} hrs`;
}

export function formatMinutesAsHours(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (h === 0) return `${rem}m`;
  if (rem === 0) return `${h}h`;
  return `${h}h ${rem}m`;
}

export function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 sm:p-5 shadow-sm transition-colors ${className}`}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function ProgressBar({
  value,
  colorHex,
  heightClass = "h-2",
  showLabel = false,
}: {
  value: number;
  colorHex?: string;
  heightClass?: string;
  showLabel?: boolean;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <div className="flex items-center gap-2.5">
      <div
        className={`w-full overflow-hidden rounded-full bg-[var(--bg-muted)] ${heightClass}`}
      >
        <div
          className="h-full rounded-full transition-all duration-500 ease-out"
          style={{
            width: `${clamped}%`,
            backgroundColor: colorHex ?? "var(--accent-primary)",
          }}
        />
      </div>
      {showLabel && (
        <span className="w-10 text-right text-xs font-medium tabular-nums text-[var(--text-secondary)]">
          {clamped}%
        </span>
      )}
    </div>
  );
}

export function SubjectBadge({ slug }: { slug: SubjectSlug }) {
  const theme = SUBJECTS[slug] ?? SUBJECTS.physics;
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium"
      style={{
        borderColor: `${theme.hex}44`,
        backgroundColor: `${theme.hex}18`,
        color: theme.hex,
      }}
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: theme.hex }}
      />
      {theme.shortName}
    </span>
  );
}

export function TermStatusBadge({ status }: { status: TermStatus }) {
  const config: Record<TermStatus, { label: string; cls: string }> = {
    not_started: {
      label: "Not Started",
      cls: "border-slate-500/30 bg-slate-500/10 text-[var(--text-secondary)]",
    },
    active: {
      label: "Active",
      cls: "border-blue-500/30 bg-blue-500/15 text-blue-700 dark:text-blue-400",
    },
    completed: {
      label: "Completed",
      cls: "border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    },
  };
  const item = config[status];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${item.cls}`}
    >
      {item.label}
    </span>
  );
}

export function TaskStatusBadge({
  status,
  isOverdue,
}: {
  status: TaskStatus;
  isOverdue?: boolean;
}) {
  if (isOverdue && status !== "completed") {
    return (
      <span className="inline-flex items-center rounded-full border border-rose-500/30 bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-700 dark:text-rose-400">
        Overdue
      </span>
    );
  }
  const map: Record<TaskStatus, { label: string; cls: string }> = {
    not_started: {
      label: "Not Started",
      cls: "border-slate-500/30 bg-slate-500/10 text-[var(--text-secondary)]",
    },
    in_progress: {
      label: "In Progress",
      cls: "border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-400",
    },
    completed: {
      label: "Completed",
      cls: "border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
    },
  };
  const item = map[status];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${item.cls}`}
    >
      {item.label}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: TaskPriority }) {
  const map: Record<TaskPriority, string> = {
    low: "border-slate-500/25 bg-slate-500/10 text-[var(--text-secondary)]",
    medium: "border-sky-500/25 bg-sky-500/10 text-sky-700 dark:text-sky-400",
    high: "border-amber-500/30 bg-amber-500/15 text-amber-700 dark:text-amber-400",
    urgent: "border-rose-500/35 bg-rose-500/15 text-rose-700 dark:text-rose-400",
  };
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium capitalize ${map[priority]}`}
    >
      {priority}
    </span>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)] px-6 py-10 text-center">
      {icon && (
        <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[var(--bg-muted)] text-[var(--text-secondary)]">
          {icon}
        </div>
      )}
      <h3 className="text-sm font-semibold text-[var(--text-primary)]">
        {title}
      </h3>
      <p className="mt-1 max-w-md text-xs text-[var(--text-secondary)]">
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

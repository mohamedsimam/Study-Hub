"use client";

import React, { useEffect, useState } from "react";
import { CalendarClock } from "lucide-react";
import {
  getCountdownToTarget,
  type CountdownParts,
} from "@/lib/date/colombo";

export function CountdownCard() {
  const [countdown, setCountdown] = useState<CountdownParts | null>(null);

  useEffect(() => {
    const update = () => setCountdown(getCountdownToTarget(Date.now()));
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, []);

  const cells = [
    { label: "Days", value: countdown ? String(countdown.days) : "--" },
    {
      label: "Hours",
      value: countdown ? String(countdown.hours).padStart(2, "0") : "--",
    },
    {
      label: "Minutes",
      value: countdown ? String(countdown.minutes).padStart(2, "0") : "--",
    },
    {
      label: "Seconds",
      value: countdown ? String(countdown.seconds).padStart(2, "0") : "--",
    },
  ];

  return (
    <div className="rounded-xl border border-[var(--border-strong)] border-t-2 border-t-blue-600 bg-[var(--bg-surface)] p-4 sm:p-6 shadow-sm">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="min-w-0">
          <div className="inline-flex items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] sm:text-xs font-medium text-[var(--text-secondary)]">
            <CalendarClock className="h-3.5 w-3.5 shrink-0 text-blue-500" />
            <span>Target Date: August 1, 2028 · 12:00 AM (Asia/Colombo)</span>
          </div>
          <h2 className="mt-3 text-lg sm:text-xl font-semibold tracking-tight text-[var(--text-primary)]">
            {countdown?.isComplete
              ? "Target Examination Date Reached"
              : "Examination Countdown"}
          </h2>
          <p className="mt-1 text-xs sm:text-sm text-[var(--text-secondary)]">
            Live remaining time calculated from Sri Lanka Standard Time (UTC+05:30).
          </p>
        </div>

        <div className="grid grid-cols-4 gap-2 sm:gap-3 w-full md:w-auto">
          {cells.map((cell) => (
            <div
              key={cell.label}
              className="flex flex-col items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] min-w-0 px-1.5 py-2.5 sm:px-4 sm:py-3 sm:min-w-[84px]"
            >
              <span className="text-xl sm:text-3xl font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
                {cell.value}
              </span>
              <span className="mt-0.5 text-[10px] sm:text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
                {cell.label}
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

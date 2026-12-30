"use client";

import React from "react";
import Link from "next/link";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="mx-auto max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center space-y-4 my-10">
      <h2 className="text-base font-semibold text-[var(--text-primary)]">
        Something went wrong loading this view
      </h2>
      <p className="text-xs text-[var(--text-secondary)]">
        {error?.message || "A temporary error occurred while rendering this page."}
      </p>
      <div className="flex items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={() => reset()}
          className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
        >
          Reload View
        </button>
        <Link
          href="/dashboard"
          className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2 text-xs font-medium text-[var(--text-primary)]"
        >
          Dashboard
        </Link>
      </div>
    </div>
  );
}

"use client";

import React from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-[#0a0f1a] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-slate-700/40 bg-[#101726] p-6 text-center space-y-4">
          <h2 className="text-base font-semibold">
            STUDY HUB hit an unexpected error
          </h2>
          <p className="text-xs text-slate-400">
            {error?.message || "Please reload the page to continue."}
          </p>
          <div className="flex items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => reset()}
              className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              Reload
            </button>
            <button
              type="button"
              onClick={() => window.history.back()}
              className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200"
            >
              Back
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}

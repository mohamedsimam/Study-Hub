"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Lock, LogIn, Mail, UserPlus } from "lucide-react";
import { notifyAuthChange } from "@/components/layout/AppShell";
import { Card } from "@/components/shared/UI";

export function LoginView() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [dbHint, setDbHint] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/status", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { databaseReady?: boolean; databaseHint?: string | null } | null) => {
        if (active && data && data.databaseReady === false && data.databaseHint) {
          setDbHint(data.databaseHint);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || "Sign in failed.");
        return;
      }
      notifyAuthChange();
      router.replace("/dashboard");
    } catch {
      setError("Network error while signing in.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="mx-auto w-full max-w-md space-y-5 p-6">
      <div className="space-y-1 text-center">
        <h1 className="text-xl font-semibold text-[var(--text-primary)]">
          Sign In to STUDY HUB
        </h1>
        <p className="text-xs text-[var(--text-secondary)]">
          Access your personal timetable, daily tracker, chapters, tasks, and exam records.
        </p>
      </div>

      {dbHint && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-500" />
          <span>{dbHint}</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-400">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="login-email"
            className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
          >
            Email Address
          </label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              id="login-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="student@example.com"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] pl-9 pr-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="login-password"
            className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]"
          >
            Password
          </label>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              id="login-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] pl-9 pr-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
        >
          <LogIn className="h-4 w-4" />
          <span>{submitting ? "Signing in..." : "Sign In"}</span>
        </button>
      </form>

      <div className="border-t border-[var(--border-subtle)] pt-4 text-center text-xs text-[var(--text-secondary)]">
        <span>Don&apos;t have a profile yet? </span>
        <Link
          href="/signup"
          className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-blue-400 hover:underline"
        >
          <UserPlus className="h-3.5 w-3.5" />
          <span>Create Student Profile</span>
        </Link>
      </div>
    </Card>
  );
}

"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, LogIn, UserPlus } from "lucide-react";
import { notifyAuthChange } from "@/components/layout/AppShell";
import { Card } from "@/components/shared/UI";
import type { Gender } from "@/types";

export function SignupView() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [address, setAddress] = useState("");
  const [phoneNo, setPhoneNo] = useState("");
  const [zipCode, setZipCode] = useState("");
  const [school, setSchool] = useState("");
  const [gender, setGender] = useState<Gender>("Male");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [nic, setNic] = useState("");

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
    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          fullName,
          address,
          phoneNo,
          zipCode,
          school,
          gender,
          dateOfBirth,
          nic,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error || "Could not create account.");
        return;
      }
      notifyAuthChange();
      router.replace("/dashboard");
    } catch {
      setError("Network error while creating your profile.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="mx-auto w-full max-w-2xl space-y-5 p-5 sm:p-6">
      <div className="space-y-1 text-center">
        <h1 className="text-xl font-semibold text-[var(--text-primary)]">
          Create Your STUDY HUB Account
        </h1>
        <p className="text-xs text-[var(--text-secondary)]">
          Every record — terms, daily tracker, timetable, tasks, and exams — is saved privately under your profile.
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
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="sm:col-span-2">
            <label
              htmlFor="signup-name"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Full Name *
            </label>
            <input
              id="signup-name"
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Mohamed Simam"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="signup-email"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Email Address *
            </label>
            <input
              id="signup-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="student@example.com"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label
              htmlFor="signup-password"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Password (min 6 chars) *
            </label>
            <input
              id="signup-password"
              type="password"
              required
              minLength={6}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Create password"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label
              htmlFor="signup-confirm"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Confirm Password *
            </label>
            <input
              id="signup-confirm"
              type="password"
              required
              minLength={6}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter password"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label
              htmlFor="signup-phone"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Phone No *
            </label>
            <input
              id="signup-phone"
              type="tel"
              required
              value={phoneNo}
              onChange={(e) => setPhoneNo(e.target.value)}
              placeholder="+94 77 123 4567"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label
              htmlFor="signup-nic"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              NIC Number *
            </label>
            <input
              id="signup-nic"
              type="text"
              required
              value={nic}
              onChange={(e) => setNic(e.target.value)}
              placeholder="e.g. 200912345678"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="signup-school"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              School *
            </label>
            <input
              id="signup-school"
              type="text"
              required
              value={school}
              onChange={(e) => setSchool(e.target.value)}
              placeholder="Enter your school name"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="signup-address"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Address *
            </label>
            <input
              id="signup-address"
              type="text"
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Street, Town / City"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label
              htmlFor="signup-zip"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Zip Code *
            </label>
            <input
              id="signup-zip"
              type="text"
              required
              value={zipCode}
              onChange={(e) => setZipCode(e.target.value)}
              placeholder="e.g. 10150"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label
              htmlFor="signup-dob"
              className="mb-1 block text-xs font-medium text-[var(--text-secondary)]"
            >
              Date of Birth *
            </label>
            <input
              id="signup-dob"
              type="date"
              required
              value={dateOfBirth}
              onChange={(e) => setDateOfBirth(e.target.value)}
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div className="sm:col-span-2">
            <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
              Gender *
            </span>
            <div className="grid grid-cols-2 gap-2.5">
              {(["Male", "Female"] as Gender[]).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setGender(option)}
                  className={`rounded-xl border py-2.5 text-sm font-medium transition-colors ${
                    gender === option
                      ? "border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-400"
                      : "border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 py-2.5 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
        >
          <UserPlus className="h-4 w-4" />
          <span>{submitting ? "Creating Profile..." : "Sign Up & Open Workspace"}</span>
        </button>
      </form>

      <div className="border-t border-[var(--border-subtle)] pt-4 text-center text-xs text-[var(--text-secondary)]">
        <span>Already have an account? </span>
        <Link
          href="/login"
          className="inline-flex items-center gap-1 font-semibold text-blue-600 dark:text-blue-400 hover:underline"
        >
          <LogIn className="h-3.5 w-3.5" />
          <span>Sign In</span>
        </Link>
      </div>
    </Card>
  );
}

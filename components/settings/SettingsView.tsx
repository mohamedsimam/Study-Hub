"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Database,
  Download,
  Moon,
  Save,
  ShieldCheck,
  Smartphone,
  Sun,
  UserCircle2,
} from "lucide-react";
import { Card, PageHeader } from "@/components/shared/UI";
import { useTheme } from "@/components/shared/ThemeProvider";
import type { RoutineActivityTemplate, UserSettingsRecord } from "@/types";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

interface SettingsApiResponse {
  settings: UserSettingsRecord;
  storageMode: "supabase" | "local";
  supabaseConfigured: boolean;
  pinProtectionEnabled: boolean;
}

export function SettingsView() {
  const { theme, setTheme } = useTheme();
  const [data, setData] = useState<SettingsApiResponse | null>(null);
  const [targetHours, setTargetHours] = useState("6");
  const [activities, setActivities] = useState<RoutineActivityTemplate[]>([]);
  const [savedMsg, setSavedMsg] = useState("");
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [installStatus, setInstallStatus] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/settings", { cache: "no-store" });
    if (res.ok) {
      const json = (await res.json()) as SettingsApiResponse;
      setData(json);
      setTargetHours(
        String(Number((json.settings.dailyStudyTargetMinutes / 60).toFixed(2)))
      );
      setActivities(json.settings.routineActivities);
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      void load();
    }, 0);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);

    return () => {
      clearTimeout(id);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
    };
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const minutes = Math.max(
      30,
      Math.min(1440, Math.round((Number(targetHours) || 6) * 60))
    );
    const res = await fetch("/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        theme,
        dailyStudyTargetMinutes: minutes,
        routineActivities: activities,
      }),
    });
    if (res.ok) {
      setSavedMsg("Settings saved.");
      setTimeout(() => setSavedMsg(""), 2000);
      await load();
    }
  };

  const handleInstallPhone = async () => {
    if (installPrompt) {
      await installPrompt.prompt();
      const result = await installPrompt.userChoice;
      if (result.outcome === "accepted") {
        setInstallPrompt(null);
        setInstallStatus("STUDY HUB is being installed on your device.");
      }
      return;
    }
    setInstallStatus(
      "Android Chrome: Tap menu (⋮) → Add to Home screen / Install app. iPhone Safari: Tap Share (↑) → Add to Home Screen."
    );
  };

  const handleExport = async () => {
    const res = await fetch("/api/settings", { method: "POST" });
    if (!res.ok) return;
    const json = await res.json();
    const blob = new Blob([JSON.stringify(json, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `study-hub-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        subtitle="Customize theme, daily study target, Daily Tracker routine labels, phone installation, and profile backup."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              href="/profile"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--bg-elevated)]"
            >
              <UserCircle2 className="h-3.5 w-3.5 text-blue-500" />
              <span>Edit Profile</span>
            </Link>
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-medium hover:bg-[var(--bg-elevated)]"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export JSON Backup</span>
            </button>
          </div>
        }
      />

      {savedMsg && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
          {savedMsg}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Appearance & Study Target */}
          <Card className="space-y-4">
            <h2 className="text-base font-semibold">Appearance & Targets</h2>

            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-2">
                Interface Theme
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setTheme("dark")}
                  className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-medium ${
                    theme === "dark"
                      ? "border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-400"
                      : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                  }`}
                >
                  <Moon className="h-4 w-4" />
                  <span>Dark (Default)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setTheme("light")}
                  className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-xs font-medium ${
                    theme === "light"
                      ? "border-blue-500 bg-blue-500/15 text-blue-600 dark:text-blue-400"
                      : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                  }`}
                >
                  <Sun className="h-4 w-4" />
                  <span>Light</span>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs text-[var(--text-secondary)] mb-1.5">
                Daily Study Target (Hours)
              </label>
              <input
                type="number"
                step="0.5"
                min={0.5}
                max={24}
                value={targetHours}
                onChange={(e) => setTargetHours(e.target.value)}
                className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2 text-sm tabular-nums outline-none focus:border-blue-500"
              />
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold">
                  <Smartphone className="h-4 w-4 text-blue-500" />
                  <span>Install App on Phone (PWA)</span>
                </div>
                <button
                  type="button"
                  onClick={handleInstallPhone}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-blue-700"
                >
                  {installPrompt ? "Install Now" : "How to Install"}
                </button>
              </div>
              <p className="text-[var(--text-secondary)]">
                Install STUDY HUB on Android Chrome or iOS Safari for full-screen mobile app access.
              </p>
              {installStatus && (
                <p className="rounded-lg border border-blue-500/25 bg-blue-500/10 p-2 text-[11px] text-[var(--text-primary)]">
                  {installStatus}
                </p>
              )}
            </div>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-xs space-y-1.5">
              <div className="flex items-center gap-2 font-semibold">
                <Database className="h-4 w-4 text-blue-500" />
                <span>Database & Access Model</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Active Mode:</span>
                <span className="font-semibold">
                  {data?.storageMode === "supabase"
                    ? "Supabase PostgreSQL"
                    : "Local File Store (data/study-hub-local.json)"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Default Timezone:</span>
                <span className="font-semibold">Asia/Colombo (UTC+05:30)</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">Owner PIN Gate:</span>
                <span className="font-semibold inline-flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
                  {data?.pinProtectionEnabled
                    ? "Enabled via STUDY_HUB_ACCESS_PIN"
                    : "Optional (Not set)"}
                </span>
              </div>
            </div>
          </Card>

          {/* Editable Daily Routine Names */}
          <Card className="space-y-4">
            <div>
              <h2 className="text-base font-semibold">
                Daily Tracker Activity Labels
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                Customize the 12 daily routine row names shown in Daily Tracker.
              </p>
            </div>

            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {activities.map((act, idx) => (
                <div key={act.key} className="flex items-center gap-2 text-xs">
                  <span className="w-6 text-right tabular-nums text-[var(--text-muted)]">
                    {idx + 1}.
                  </span>
                  <input
                    type="text"
                    value={act.label}
                    onChange={(e) => {
                      const next = [...activities];
                      next[idx] = { ...act, label: e.target.value };
                      setActivities(next);
                    }}
                    className="flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 outline-none focus:border-blue-500"
                  />
                  <label className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={act.isTimeEntry}
                      onChange={(e) => {
                        const next = [...activities];
                        next[idx] = { ...act, isTimeEntry: e.target.checked };
                        setActivities(next);
                      }}
                    />
                    <span>Time</span>
                  </label>
                </div>
              ))}
            </div>
          </Card>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
          >
            <Save className="h-4 w-4" />
            <span>Save Settings</span>
          </button>
        </div>
      </form>
    </div>
  );
}

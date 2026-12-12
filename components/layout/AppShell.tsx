"use client";

import React, { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Download,
  GraduationCap,
  Lock,
  Menu,
  Moon,
  Sun,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { NAV_GROUPS, NAV_ITEMS } from "@/lib/constants/navigation";
import {
  formatColomboDateLabel,
  formatColomboTime,
  toColomboDateString,
} from "@/lib/date/colombo";
import { useTheme } from "@/components/shared/ThemeProvider";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function subscribeOnline(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { theme, toggleTheme } = useTheme();
  const [moreOpen, setMoreOpen] = useState(false);
  const isOnline = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true
  );
  const [nowLabel, setNowLabel] = useState<string>("");
  const [todayLabel, setTodayLabel] = useState<string>("");
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [pinGate, setPinGate] = useState<{
    checked: boolean;
    locked: boolean;
  }>({ checked: false, locked: false });
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");

  useEffect(() => {
    const updateClock = () => {
      const now = Date.now();
      setNowLabel(formatColomboTime(now));
      setTodayLabel(
        formatColomboDateLabel(toColomboDateString(now), {
          weekday: "short",
          month: "short",
          day: "numeric",
        })
      );
    };
    updateClock();
    const timer = setInterval(updateClock, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }

    fetch("/api/auth/status")
      .then((r) => r.json())
      .then((data: { pinEnabled?: boolean; authorized?: boolean }) => {
        setPinGate({
          checked: true,
          locked: Boolean(data.pinEnabled && !data.authorized),
        });
      })
      .catch(() => setPinGate({ checked: true, locked: false }));

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
    };
  }, []);

  useEffect(() => {
    if (!pinGate.checked || pinGate.locked) return;
    if (typeof Notification === "undefined") return;

    const storageKey = "study-hub-shown-reminders";
    const readShown = () => {
      try {
        const parsed = JSON.parse(
          window.sessionStorage.getItem(storageKey) || "[]"
        ) as string[];
        return new Set(parsed);
      } catch {
        return new Set<string>();
      }
    };

    const tick = async () => {
      if (Notification.permission !== "granted") return;
      if (document.visibilityState === "hidden") return;
      try {
        const res = await fetch("/api/notifications", { cache: "no-store" });
        if (!res.ok) return;
        const json = (await res.json()) as {
          reminders?: { id: string; title: string; detail: string }[];
        };
        const shown = readShown();
        let changed = false;
        for (const reminder of json.reminders ?? []) {
          if (shown.has(reminder.id)) continue;
          shown.add(reminder.id);
          changed = true;
          new Notification(reminder.title, {
            body: reminder.detail,
            icon: "/icons/icon-192.png",
          });
        }
        if (changed) {
          window.sessionStorage.setItem(
            storageKey,
            JSON.stringify([...shown])
          );
        }
      } catch {
        // Reminders stay on the Notifications page if the browser blocks them.
      }
    };

    const first = window.setTimeout(tick, 4000);
    const id = window.setInterval(tick, 60000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, [pinGate.checked, pinGate.locked]);

  const handleInstallClick = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const res = await installPrompt.userChoice;
    if (res.outcome === "accepted") {
      setInstallPrompt(null);
    }
  };

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError("");
    const res = await fetch("/api/auth/status", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: pinInput }),
    });
    if (res.ok) {
      setPinGate({ checked: true, locked: false });
      setPinInput("");
      window.location.reload();
    } else {
      setPinError("Incorrect access passcode.");
    }
  };

  const isRouteActive = (href: string) => {
    if (href === "/dashboard" && pathname === "/") return true;
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const mobilePrimaryItems = NAV_ITEMS.filter((i) => i.mobilePrimary);

  return (
    <div className="min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] z-30">
        <div className="flex items-center gap-3 px-5 h-16 border-b border-[var(--border-subtle)]">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
            <GraduationCap className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold tracking-wide">STUDY HUB</div>
            <div className="text-[11px] text-[var(--text-muted)]">
              Asia/Colombo
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {NAV_GROUPS.map((group) => {
            const items = NAV_ITEMS.filter((i) => i.group === group.key);
            return (
              <div key={group.key}>
                <div className="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  {group.label}
                </div>
                <div className="space-y-0.5">
                  {items.map((item) => {
                    const Icon = item.icon;
                    const active = isRouteActive(item.href);
                    return (
                      <Link
                        key={item.id}
                        href={item.href}
                        className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
                          active
                            ? "bg-blue-600/15 text-blue-400 border border-blue-500/25"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        <span>{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="p-3 border-t border-[var(--border-subtle)] text-xs text-[var(--text-muted)] flex items-center justify-between">
          <span>Target: Aug 1, 2028</span>
          <button
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="rounded-lg p-1.5 hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)]"
          >
            {theme === "dark" ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 h-14 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 lg:hidden">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
              <GraduationCap className="h-4 w-4" />
            </div>
            <span className="text-sm font-bold tracking-wide">STUDY HUB</span>
          </div>

          <div className="hidden sm:flex items-center gap-2 text-xs text-[var(--text-secondary)] tabular-nums">
            <span className="font-medium text-[var(--text-primary)]">
              {todayLabel || "—"}
            </span>
            <span>·</span>
            <span>{nowLabel || "—"}</span>
            <span className="rounded-md bg-[var(--bg-muted)] px-1.5 py-0.5 text-[10px]">
              Asia/Colombo
            </span>
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {installPrompt && (
              <button
                onClick={handleInstallClick}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Install App</span>
                <span className="sm:hidden">Install</span>
              </button>
            )}

            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium ${
                isOnline
                  ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-400"
                  : "border-rose-500/35 bg-rose-500/15 text-rose-400"
              }`}
            >
              {isOnline ? (
                <>
                  <Wifi className="h-3 w-3" />
                  <span className="hidden sm:inline">Online</span>
                </>
              ) : (
                <>
                  <WifiOff className="h-3 w-3" />
                  <span>Offline</span>
                </>
              )}
            </span>

            <button
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
          </div>
        </header>

        {!isOnline && (
          <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 text-xs text-amber-300 text-center">
            You are currently offline. Viewing cached shell — database updates require an active connection.
          </div>
        )}

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:pb-8 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)]">
        <div className="grid grid-cols-5 h-16">
          {mobilePrimaryItems.map((item) => {
            const Icon = item.icon;
            const active = isRouteActive(item.href);
            return (
              <Link
                key={item.id}
                href={item.href}
                className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium ${
                  active
                    ? "text-blue-400"
                    : "text-[var(--text-secondary)]"
                }`}
              >
                <Icon className="h-5 w-5" />
                <span>{item.shortLabel}</span>
              </Link>
            );
          })}
          <button
            onClick={() => setMoreOpen(true)}
            className="flex flex-col items-center justify-center gap-1 text-[11px] font-medium text-[var(--text-secondary)]"
          >
            <Menu className="h-5 w-5" />
            <span>More</span>
          </button>
        </div>
      </nav>

      {/* Mobile "More" Drawer */}
      {moreOpen && (
        <div className="lg:hidden fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end">
          <div className="w-full rounded-t-3xl border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 max-h-[82vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <span className="text-sm font-semibold">All Modules</span>
              <button
                onClick={() => setMoreOpen(false)}
                className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = isRouteActive(item.href);
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    onClick={() => setMoreOpen(false)}
                    className={`flex items-center gap-2.5 rounded-xl border p-3 text-sm font-medium ${
                      active
                        ? "border-blue-500/40 bg-blue-500/15 text-blue-400"
                        : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Optional Single-User Owner Passcode Lock (only if STUDY_HUB_ACCESS_PIN is configured) */}
      {pinGate.checked && pinGate.locked && (
        <div className="fixed inset-0 z-50 bg-[var(--bg-app)]/95 backdrop-blur-md flex items-center justify-center p-4">
          <form
            onSubmit={handleUnlock}
            className="w-full max-w-sm rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600/15 text-blue-400">
                <Lock className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold">STUDY HUB Lock</h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Enter your personal access passcode to unlock.
                </p>
              </div>
            </div>
            <input
              type="password"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="Personal passcode"
              className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-sm outline-none focus:border-blue-500"
              autoFocus
            />
            {pinError && (
              <p className="text-xs text-rose-400">{pinError}</p>
            )}
            <button
              type="submit"
              className="w-full rounded-xl bg-blue-600 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
            >
              Unlock Workspace
            </button>
          </form>
        </div>
      )}
    </div>
  );
}


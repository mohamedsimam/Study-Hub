"use client";

import React, { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Download,
  GraduationCap,
  Lock,
  LogIn,
  LogOut,
  Menu,
  Moon,
  Share2,
  Smartphone,
  Sun,
  UserCircle2,
  UserPlus,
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
import {
  flushOfflineMutationQueue,
  getTotalOfflinePendingCount,
  installOfflineFetchInterceptor,
  OFFLINE_QUEUE_EVENT,
  OFFLINE_SYNCED_EVENT,
} from "@/lib/offline/api-bridge";
import {
  cacheAuthState,
  clearCachedAuthState,
  flushQueuedStudySessions,
  readCachedAuthState,
} from "@/lib/offline/sync";
import type { UserProfile } from "@/types";

if (typeof window !== "undefined") {
  installOfflineFetchInterceptor();
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const AUTH_EVENT = "study-hub-auth-change";
const PUBLIC_AUTH_ROUTES = ["/login", "/signup"];

export function notifyAuthChange() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(AUTH_EVENT));
  }
}

function subscribeOnline(callback: () => void) {
  window.addEventListener("online", callback);
  window.addEventListener("offline", callback);
  return () => {
    window.removeEventListener("online", callback);
    window.removeEventListener("offline", callback);
  };
}

function subscribeStandalone(callback: () => void) {
  const mql = window.matchMedia("(display-mode: standalone)");
  mql.addEventListener?.("change", callback);
  return () => mql.removeEventListener?.("change", callback);
}

function getStandaloneSnapshot(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    Boolean(nav.standalone)
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [moreOpenRoute, setMoreOpenRoute] = useState<string | null>(null);
  const [showInstallModal, setShowInstallModal] = useState(false);

  const moreOpen = moreOpenRoute === pathname;
  const isAuthPage = PUBLIC_AUTH_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`)
  );

  const isOnline = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true
  );
  const isStandalone = useSyncExternalStore(
    subscribeStandalone,
    getStandaloneSnapshot,
    () => false
  );

  const [nowLabel, setNowLabel] = useState<string>("");
  const [todayLabel, setTodayLabel] = useState<string>("");
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);

  const [authState, setAuthState] = useState<{
    checked: boolean;
    pinLocked: boolean;
    authenticated: boolean;
    profile: UserProfile | null;
  }>({
    checked: false,
    pinLocked: false,
    authenticated: false,
    profile: null,
  });

  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [syncNotice, setSyncNotice] = useState("");

  const syncOfflineData = useCallback(async () => {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setPendingSyncCount(getTotalOfflinePendingCount());
      return;
    }
    const [sessionsRes, mutationsRes] = await Promise.all([
      flushQueuedStudySessions(),
      flushOfflineMutationQueue(),
    ]);
    const remaining = getTotalOfflinePendingCount();
    setPendingSyncCount(remaining);
    const totalFlushed = sessionsRes.flushed + mutationsRes.flushed;
    if (totalFlushed > 0) {
      setSyncNotice(
        `Synced ${totalFlushed} offline change${totalFlushed === 1 ? "" : "s"} to the database.`
      );
      window.setTimeout(() => setSyncNotice(""), 5000);
    }
  }, []);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/status", { cache: "no-store" });
      if (!res.ok) {
        const cached = readCachedAuthState();
        if (cached) {
          setAuthState({
            checked: true,
            pinLocked: Boolean(cached.pinEnabled && !cached.authorized),
            authenticated: Boolean(cached.authenticated && cached.profile),
            profile: cached.profile ?? null,
          });
          return;
        }
        setAuthState((prev) => ({
          ...prev,
          checked: true,
        }));
        return;
      }
      const data = (await res.json()) as {
        pinEnabled?: boolean;
        authorized?: boolean;
        authenticated?: boolean;
        profile?: UserProfile | null;
      };
      const next = {
        checked: true,
        pinLocked: Boolean(data.pinEnabled && !data.authorized),
        authenticated: Boolean(data.authenticated && data.profile),
        profile: data.profile ?? null,
      };
      setAuthState(next);
      cacheAuthState({
        pinEnabled: Boolean(data.pinEnabled),
        authorized: Boolean(data.authorized),
        authenticated: next.authenticated,
        profile: next.profile,
      });
    } catch {
      const cached = readCachedAuthState();
      if (cached) {
        setAuthState({
          checked: true,
          pinLocked: Boolean(cached.pinEnabled && !cached.authorized),
          authenticated: Boolean(cached.authenticated && cached.profile),
          profile: cached.profile ?? null,
        });
        return;
      }
      setAuthState((prev) => ({ ...prev, checked: true }));
    }
  }, []);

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
    const initTimeout = window.setTimeout(updateClock, 0);
    const timer = window.setInterval(updateClock, 1000);
    return () => {
      window.clearTimeout(initTimeout);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstallPrompt(null);
      setShowInstallModal(false);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onAppInstalled);

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js")
        .then((reg) => reg.update().catch(() => undefined))
        .catch(() => undefined);
    }

    const initId = window.setTimeout(() => {
      setPendingSyncCount(getTotalOfflinePendingCount());
      void syncOfflineData();
    }, 0);

    const onOnline = () => {
      void syncOfflineData();
    };
    const onFocus = () => {
      if (getTotalOfflinePendingCount() > 0) {
        void syncOfflineData();
      }
    };
    const onQueueUpdate = () => {
      setPendingSyncCount(getTotalOfflinePendingCount());
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("focus", onFocus);
    window.addEventListener(OFFLINE_QUEUE_EVENT, onQueueUpdate);
    window.addEventListener(OFFLINE_SYNCED_EVENT, onQueueUpdate);

    return () => {
      window.clearTimeout(initId);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onAppInstalled);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(OFFLINE_QUEUE_EVENT, onQueueUpdate);
      window.removeEventListener(OFFLINE_SYNCED_EVENT, onQueueUpdate);
    };
  }, [syncOfflineData]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void refreshAuthStatus();
    }, 0);
    const onAuthEvent = () => {
      void refreshAuthStatus();
    };
    window.addEventListener(AUTH_EVENT, onAuthEvent);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener(AUTH_EVENT, onAuthEvent);
    };
  }, [pathname, refreshAuthStatus]);

  useEffect(() => {
    if (
      authState.checked &&
      !authState.pinLocked &&
      !authState.authenticated &&
      !isAuthPage
    ) {
      router.replace("/login");
    }
  }, [
    authState.checked,
    authState.pinLocked,
    authState.authenticated,
    isAuthPage,
    router,
  ]);

  useEffect(() => {
    if (!moreOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMoreOpenRoute(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [moreOpen]);

  useEffect(() => {
    if (
      !authState.checked ||
      authState.pinLocked ||
      !authState.authenticated ||
      isAuthPage
    ) {
      return;
    }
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
        // Reminders stay on the Notifications page if blocked.
      }
    };

    const first = window.setTimeout(tick, 4000);
    const id = window.setInterval(tick, 60000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(id);
    };
  }, [
    authState.checked,
    authState.pinLocked,
    authState.authenticated,
    isAuthPage,
  ]);

  const handleInstallClick = async () => {
    if (installPrompt) {
      await installPrompt.prompt();
      const res = await installPrompt.userChoice;
      if (res.outcome === "accepted") {
        setInstallPrompt(null);
      }
      return;
    }
    setShowInstallModal(true);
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
      setPinInput("");
      await refreshAuthStatus();
    } else {
      setPinError("Incorrect access passcode.");
    }
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    clearCachedAuthState();
    setMoreOpenRoute(null);
    setAuthState((prev) => ({
      ...prev,
      authenticated: false,
      profile: null,
    }));
    notifyAuthChange();
    router.replace("/login");
  };

  const isRouteActive = (href: string) => {
    if (href === "/dashboard" && pathname === "/") return true;
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  const mobilePrimaryItems = NAV_ITEMS.filter((i) => i.mobilePrimary);

  if (isAuthPage) {
    return (
      <div className="min-h-screen bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col">
        <header
          className="sticky top-0 z-20 h-14 border-b border-[var(--border-subtle)] px-4 sm:px-6 flex items-center justify-between gap-3"
          style={{ backgroundColor: "var(--bg-header)" }}
        >
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
              <GraduationCap className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-wide">STUDY HUB</div>
              <div className="text-[10px] text-[var(--text-muted)]">
                Asia/Colombo
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {!isStandalone && (
              <button
                type="button"
                onClick={handleInstallClick}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-muted)]"
              >
                <Download className="h-3.5 w-3.5 text-blue-500" />
                <span>Install App</span>
              </button>
            )}
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center px-4 py-8">
          <div className="w-full max-w-2xl">{children}</div>
        </main>

        {showInstallModal && (
          <InstallGuideModal
            onClose={() => setShowInstallModal(false)}
            canPrompt={Boolean(installPrompt)}
            onPrompt={handleInstallClick}
          />
        )}
      </div>
    );
  }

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
                            ? "bg-blue-600/15 text-blue-600 dark:text-blue-400 border border-blue-500/25"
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

        <div className="p-3 border-t border-[var(--border-subtle)] space-y-2.5">
          {authState.profile && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2">
              <Link
                href="/profile"
                className="flex items-center gap-2 min-w-0 flex-1 hover:opacity-85"
              >
                <UserCircle2 className="h-5 w-5 shrink-0 text-blue-500" />
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                    {authState.profile.fullName}
                  </div>
                  <div className="truncate text-[10px] text-[var(--text-muted)]">
                    {authState.profile.school}
                  </div>
                </div>
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                title="Sign out"
                aria-label="Sign out"
                className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-rose-500"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}

          <div className="text-xs text-[var(--text-muted)] flex items-center justify-between px-1">
            <span>Target: Aug 1, 2028</span>
            <button
              type="button"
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
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        {/* Top Bar */}
        <header
          className="sticky top-0 z-20 h-14 border-b border-[var(--border-subtle)] backdrop-blur-md px-3.5 sm:px-6 flex items-center justify-between gap-2.5"
          style={{ backgroundColor: "var(--bg-header)" }}
        >
          <div className="flex items-center gap-2 lg:hidden min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white">
              <GraduationCap className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <span className="text-sm font-bold tracking-wide block truncate">
                STUDY HUB
              </span>
              {authState.profile && (
                <Link
                  href="/profile"
                  className="text-[10px] text-[var(--text-secondary)] block truncate"
                >
                  {authState.profile.fullName}
                </Link>
              )}
            </div>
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

          <div className="flex items-center gap-1.5 sm:gap-2 ml-auto">
            {!isStandalone && (
              <button
                type="button"
                onClick={handleInstallClick}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 transition-colors"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Install App</span>
                <span className="sm:hidden">Install</span>
              </button>
            )}

            {pendingSyncCount > 0 && isOnline && (
              <button
                type="button"
                onClick={() => void syncOfflineData()}
                className="inline-flex items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/15 px-2.5 py-1 text-[11px] font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-500/25"
              >
                <span>Sync ({pendingSyncCount})</span>
              </button>
            )}

            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium ${
                isOnline
                  ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  : "border-rose-500/35 bg-rose-500/15 text-rose-700 dark:text-rose-400"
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
              type="button"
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
          <div className="bg-amber-500/15 border-b border-amber-500/30 px-4 py-2 text-xs text-amber-800 dark:text-amber-300 text-center">
            You are offline. Changes, tasks, daily records, and stopwatch
            sessions are saved on this device
            {pendingSyncCount > 0 ? ` (${pendingSyncCount} pending sync)` : ""}{" "}
            and will sync automatically when you reconnect.
          </div>
        )}

        {isOnline && syncNotice && (
          <div className="bg-emerald-500/15 border-b border-emerald-500/30 px-4 py-2 text-xs text-emerald-800 dark:text-emerald-300 text-center">
            {syncNotice}
          </div>
        )}

        <main className="flex-1 px-3.5 sm:px-6 lg:px-8 py-5 sm:py-6 pb-[calc(6.5rem+env(safe-area-inset-bottom))] lg:pb-8 max-w-7xl w-full mx-auto">
          {!authState.checked ? (
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center text-sm text-[var(--text-secondary)]">
              Loading your Study Hub profile...
            </div>
          ) : !authState.authenticated && !authState.pinLocked ? (
            <div className="mx-auto max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 text-center space-y-4">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600/15 text-blue-500">
                <UserCircle2 className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Sign in to STUDY HUB
                </h2>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Each student profile keeps its own private terms, chapters,
                  tasks, daily tracker records, and exam scores.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <Link
                  href="/login"
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-700"
                >
                  <LogIn className="h-4 w-4" />
                  <span>Sign In</span>
                </Link>
                <Link
                  href="/signup"
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-muted)]"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>Sign Up</span>
                </Link>
              </div>
            </div>
          ) : (
            children
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        className="lg:hidden fixed bottom-0 inset-x-0 z-40 border-t border-[var(--border-subtle)] backdrop-blur-md pb-[env(safe-area-inset-bottom)]"
        style={{ backgroundColor: "var(--bg-mobile-nav)" }}
      >
        <div className="grid grid-cols-5 h-16">
          {mobilePrimaryItems.map((item) => {
            const Icon = item.icon;
            const active = isRouteActive(item.href);
            return (
              <Link
                key={item.id}
                href={item.href}
                className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium touch-manipulation min-h-[48px] ${
                  active
                    ? "text-blue-600 dark:text-blue-400"
                    : "text-[var(--text-secondary)]"
                }`}
              >
                <Icon className="h-5 w-5" />
                <span>{item.shortLabel}</span>
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpenRoute(pathname)}
            aria-expanded={moreOpen}
            aria-label="Open all modules menu"
            className={`flex flex-col items-center justify-center gap-1 text-[11px] font-medium touch-manipulation min-h-[48px] ${
              moreOpen
                ? "text-blue-600 dark:text-blue-400"
                : "text-[var(--text-secondary)]"
            }`}
          >
            <Menu className="h-5 w-5" />
            <span>More</span>
          </button>
        </div>
      </nav>

      {/* Mobile "More" Drawer */}
      {moreOpen && (
        <div
          className="lg:hidden fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-end"
          onClick={() => setMoreOpenRoute(null)}
        >
          <div
            className="w-full rounded-t-3xl border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] max-h-[85vh] overflow-y-auto shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <div>
                <span className="text-sm font-semibold text-[var(--text-primary)]">
                  All Modules & Account
                </span>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {todayLabel || "Today"} · {nowLabel || "Asia/Colombo"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpenRoute(null)}
                aria-label="Close modules menu"
                className="rounded-lg p-2 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {authState.profile && (
              <div className="mb-4 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 flex items-center justify-between gap-2">
                <Link
                  href="/profile"
                  onClick={() => setMoreOpenRoute(null)}
                  className="flex items-center gap-2.5 min-w-0 flex-1"
                >
                  <UserCircle2 className="h-6 w-6 shrink-0 text-blue-500" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate text-[var(--text-primary)]">
                      {authState.profile.fullName}
                    </div>
                    <div className="text-[11px] truncate text-[var(--text-secondary)]">
                      {authState.profile.email}
                    </div>
                  </div>
                </Link>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1 rounded-xl border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 mb-4">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = isRouteActive(item.href);
                return (
                  <Link
                    key={item.id}
                    href={item.href}
                    onClick={() => setMoreOpenRoute(null)}
                    className={`flex items-center gap-2.5 rounded-xl border p-3 text-sm font-medium ${
                      active
                        ? "border-blue-500/40 bg-blue-500/15 text-blue-600 dark:text-blue-400"
                        : "border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </Link>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={toggleTheme}
                className="flex items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-2.5 text-xs font-medium text-[var(--text-primary)]"
              >
                {theme === "dark" ? (
                  <>
                    <Sun className="h-4 w-4 text-amber-500" />
                    <span>Light Theme</span>
                  </>
                ) : (
                  <>
                    <Moon className="h-4 w-4 text-blue-500" />
                    <span>Dark Theme</span>
                  </>
                )}
              </button>

              {!isStandalone && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreOpenRoute(null);
                    void handleInstallClick();
                  }}
                  className="flex items-center justify-center gap-2 rounded-xl bg-blue-600 py-2.5 text-xs font-medium text-white"
                >
                  <Smartphone className="h-4 w-4" />
                  <span>Install on Phone</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {showInstallModal && (
        <InstallGuideModal
          onClose={() => setShowInstallModal(false)}
          canPrompt={Boolean(installPrompt)}
          onPrompt={handleInstallClick}
        />
      )}

      {/* Optional Single-User Owner Passcode Lock (only if STUDY_HUB_ACCESS_PIN is configured) */}
      {authState.checked && authState.pinLocked && (
        <div
          className="fixed inset-0 z-50 backdrop-blur-md flex items-center justify-center p-4"
          style={{ backgroundColor: "var(--bg-header)" }}
        >
          <form
            onSubmit={handleUnlock}
            className="w-full max-w-sm rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 space-y-4 shadow-xl"
          >
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600/15 text-blue-500">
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
              <p className="text-xs text-rose-600 dark:text-rose-400">{pinError}</p>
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

function InstallGuideModal({
  onClose,
  canPrompt,
  onPrompt,
}: {
  onClose: () => void;
  canPrompt: boolean;
  onPrompt: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600/15 text-blue-500">
              <Smartphone className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-[var(--text-primary)]">
                Install STUDY HUB on Your Phone
              </h3>
              <p className="text-xs text-[var(--text-secondary)]">
                Launch full-screen from your home screen like a native app.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install guide"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 text-xs text-[var(--text-secondary)]">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 space-y-1">
            <div className="font-semibold text-[var(--text-primary)]">
              Android (Google Chrome / Edge)
            </div>
            <p>
              1. Open STUDY HUB over HTTPS (e.g. your deployed Vercel/domain URL) in Chrome.
            </p>
            <p>
              2. Tap the <span className="font-semibold text-[var(--text-primary)]">⋮ Menu</span> icon at the top right →{" "}
              <span className="font-semibold text-[var(--text-primary)]">Add to Home screen</span> →{" "}
              <span className="font-semibold text-[var(--text-primary)]">Install</span>.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 space-y-1">
            <div className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
              <Share2 className="h-3.5 w-3.5 text-blue-500" />
              <span>iPhone / iPad (Safari)</span>
            </div>
            <p>
              1. Tap the <span className="font-semibold text-[var(--text-primary)]">Share</span> button at the bottom of Safari.
            </p>
            <p>
              2. Scroll down and tap{" "}
              <span className="font-semibold text-[var(--text-primary)]">Add to Home Screen</span>.
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          {canPrompt && (
            <button
              type="button"
              onClick={onPrompt}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Install Now</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[var(--border-subtle)] px-4 py-2 text-xs font-medium text-[var(--text-primary)]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

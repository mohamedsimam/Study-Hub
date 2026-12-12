"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  Send,
} from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/shared/UI";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import type { NotificationPreferencesRecord } from "@/types";

interface ReminderItem {
  id: string;
  kind: string;
  title: string;
  detail: string;
  severity: "urgent" | "warning" | "info";
  href: string;
}

interface NotificationsApiResponse {
  preferences: NotificationPreferencesRecord;
  reminders: ReminderItem[];
  subscriptionCount: number;
  vapidConfigured: boolean;
  vapidPublicKey: string | null;
}

function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray.buffer;
}

export function NotificationsView() {
  const [data, setData] = useState<NotificationsApiResponse | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [statusMsg, setStatusMsg] = useState("");
  const [isSubscribed, setIsSubscribed] = useState(false);

  const load = useCallback(async () => {
    const res = await fetch("/api/notifications", { cache: "no-store" });
    if (res.ok) {
      setData((await res.json()) as NotificationsApiResponse);
    }
  }, []);

  useLiveRefresh(load, 20000);

  useEffect(() => {
    const id = setTimeout(() => {
      void load();
      if (typeof window !== "undefined") {
        if (!("Notification" in window)) {
          setPermission("unsupported");
        } else {
          setPermission(Notification.permission);
        }
        if ("serviceWorker" in navigator) {
          navigator.serviceWorker.ready
            .then((reg) => reg.pushManager.getSubscription())
            .then((sub) => setIsSubscribed(Boolean(sub)))
            .catch(() => undefined);
        }
      }
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  const updatePref = async (
    patch: Partial<Omit<NotificationPreferencesRecord, "id">>
  ) => {
    const res = await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      setStatusMsg("Preferences saved.");
      await load();
    }
  };

  const handleEnablePush = async () => {
    setStatusMsg("");
    if (permission === "unsupported") {
      setStatusMsg("This browser does not support Notifications.");
      return;
    }
    const result = await Notification.requestPermission();
    setPermission(result);
    if (result !== "granted") {
      setStatusMsg(
        "Notification permission was not granted. Reminders cannot be delivered until permission is allowed."
      );
      return;
    }

    if (!data?.vapidConfigured || !data.vapidPublicKey) {
      setStatusMsg(
        "Browser permission granted for in-tab notifications. Add VAPID keys to .env.local to enable background Web Push when the app is closed."
      );
      return;
    }

    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setStatusMsg("PushManager is unavailable in this browser.");
      return;
    }

    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(data.vapidPublicKey),
    });
    const json = sub.toJSON();
    const res = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        endpoint: json.endpoint,
        keys: json.keys,
        userAgent: navigator.userAgent,
      }),
    });
    if (res.ok) {
      setIsSubscribed(true);
      setStatusMsg("Background Web Push subscription saved for this device.");
      await load();
    }
  };

  const handleUnsubscribe = async () => {
    if (!("serviceWorker" in navigator)) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await fetch("/api/push/subscribe", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      });
      await sub.unsubscribe();
    }
    setIsSubscribed(false);
    setStatusMsg("Push subscription removed.");
    await load();
  };

  const handleSendTest = async () => {
    setStatusMsg("");
    if (permission !== "granted") {
      setStatusMsg("Cannot send notification because browser permission is not granted.");
      return;
    }
    if (isSubscribed && data?.vapidConfigured) {
      const res = await fetch("/api/push/send-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "STUDY HUB Test Alert",
          body: "Web Push notifications are working on this device.",
        }),
      });
      const json = await res.json();
      setStatusMsg(
        res.ok
          ? `Push sent to ${json.delivered} subscription(s).`
          : json.error || "Failed to send Web Push."
      );
    } else if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification("STUDY HUB Local Notification", {
        body: "Browser notifications are enabled on this device.",
        icon: "/icons/icon-192.png",
      });
      setStatusMsg("Displayed local service worker notification.");
    }
  };

  const prefs = data?.preferences;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Notifications & Reminders"
        subtitle="Timetable, study session, pending/overdue task, and examination alerts."
      />

      {statusMsg && (
        <div className="rounded-xl border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-xs text-blue-700 dark:text-blue-300">
          {statusMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Preferences & Web Push Setup */}
        <Card className="space-y-4">
          <h2 className="text-base font-semibold">Reminder Preferences</h2>

          {prefs && (
            <div className="space-y-2.5 text-xs">
              {[
                {
                  key: "timetableReminders" as const,
                  label: "Timetable activity reminders",
                },
                {
                  key: "studySessionReminders" as const,
                  label: "Scheduled study session reminders",
                },
                {
                  key: "pendingTaskReminders" as const,
                  label: "Pending & due-today task reminders",
                },
                {
                  key: "overdueTaskNotifications" as const,
                  label: "Overdue task alerts",
                },
                {
                  key: "examReminders" as const,
                  label: "Upcoming examination reminders",
                },
              ].map((item) => (
                <label
                  key={item.key}
                  className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2.5 cursor-pointer"
                >
                  <span className="font-medium">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={prefs[item.key]}
                    onChange={(e) =>
                      updatePref({ [item.key]: e.target.checked })
                    }
                    className="h-4 w-4 accent-blue-600"
                  />
                </label>
              ))}

              <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2.5">
                <span className="font-medium">Reminder lead time (minutes)</span>
                <input
                  type="number"
                  min={1}
                  max={180}
                  defaultValue={prefs.reminderLeadMinutes}
                  onBlur={(e) =>
                    updatePref({
                      reminderLeadMinutes: Math.max(
                        1,
                        Math.min(180, Number(e.target.value) || 15)
                      ),
                    })
                  }
                  className="w-20 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-right tabular-nums"
                />
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
            <div className="text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">
                  Browser Permission:
                </span>
                <span className="font-semibold capitalize">{permission}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-secondary)]">
                  Background Push (VAPID):
                </span>
                <span className="font-semibold">
                  {data?.vapidConfigured
                    ? `Configured (${data.subscriptionCount} device)`
                    : "VAPID keys not configured"}
                </span>
              </div>
            </div>

            {permission === "denied" && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                <BellOff className="h-4 w-4 shrink-0 mt-0.5" />
                <span>
                  Notifications are blocked in your browser site settings. Re-enable permission in Chrome settings to receive push reminders.
                </span>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {!isSubscribed ? (
                <button
                  onClick={handleEnablePush}
                  disabled={permission === "denied" || permission === "unsupported"}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  <Bell className="h-3.5 w-3.5" />
                  <span>Enable Push Notifications</span>
                </button>
              ) : (
                <button
                  onClick={handleUnsubscribe}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-strong)] px-3.5 py-2 text-xs font-medium text-rose-400"
                >
                  <BellOff className="h-3.5 w-3.5" />
                  <span>Disable Push</span>
                </button>
              )}

              <button
                onClick={handleSendTest}
                disabled={permission !== "granted"}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-medium disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send Test Notification</span>
              </button>
            </div>
          </div>
        </Card>

        {/* Live Active Reminders */}
        <Card className="space-y-4">
          <h2 className="text-base font-semibold">Active Reminders Feed</h2>
          {(data?.reminders ?? []).length === 0 ? (
            <EmptyState
              icon={<CheckCircle2 className="h-5 w-5 text-emerald-400" />}
              title="All clear right now"
              description="No overdue tasks, immediate timetable slots, or upcoming exams matching your enabled alerts."
            />
          ) : (
            <div className="space-y-2.5">
              {(data?.reminders ?? []).map((rem) => (
                <Link
                  key={rem.id}
                  href={rem.href}
                  className={`block rounded-xl border p-3 transition-colors ${
                    rem.severity === "urgent"
                      ? "border-rose-500/35 bg-rose-500/10"
                      : rem.severity === "warning"
                        ? "border-amber-500/35 bg-amber-500/10"
                        : "border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                  }`}
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      className={`h-4 w-4 shrink-0 mt-0.5 ${
                        rem.severity === "urgent"
                          ? "text-rose-400"
                          : rem.severity === "warning"
                            ? "text-amber-400"
                            : "text-blue-400"
                      }`}
                    />
                    <div>
                      <div className="text-xs font-semibold">{rem.title}</div>
                      <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                        {rem.detail}
                      </div>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}


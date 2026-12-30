"use client";

import { useEffect } from "react";

/**
 * Re-fetch while the tab is visible so dashboards stay aligned with saved records.
 */
export function useLiveRefresh(refresh: () => void, intervalMs = 20000) {
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const onSyncOrOnline = () => {
      refresh();
    };
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("online", onSyncOrOnline);
    window.addEventListener("study-hub-offline-synced", onSyncOrOnline);
    const id = window.setInterval(tick, intervalMs);
    return () => {
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("online", onSyncOrOnline);
      window.removeEventListener("study-hub-offline-synced", onSyncOrOnline);
      window.clearInterval(id);
    };
  }, [refresh, intervalMs]);
}

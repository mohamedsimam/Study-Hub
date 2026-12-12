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
    document.addEventListener("visibilitychange", tick);
    const id = window.setInterval(tick, intervalMs);
    return () => {
      document.removeEventListener("visibilitychange", tick);
      window.clearInterval(id);
    };
  }, [refresh, intervalMs]);
}

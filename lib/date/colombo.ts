export const DEFAULT_TIMEZONE = "Asia/Colombo";
export const COLOMBO_UTC_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/**
 * Target exam / milestone date: August 1, 2028, 12:00 AM Sri Lanka time (UTC+05:30).
 * Represented as an exact UTC epoch timestamp in milliseconds.
 */
export const TARGET_EXAM_TIMESTAMP_MS =
  Date.UTC(2028, 7, 1, 0, 0, 0) - COLOMBO_UTC_OFFSET_MS;

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  totalMilliseconds: number;
  isComplete: boolean;
}

/**
 * Dynamically calculates remaining days, hours, minutes, and seconds
 * from `nowMs` until August 1, 2028 00:00:00 Asia/Colombo.
 */
export function getCountdownToTarget(
  nowMs: number = Date.now(),
  targetMs: number = TARGET_EXAM_TIMESTAMP_MS
): CountdownParts {
  const diff = Math.max(0, targetMs - nowMs);

  if (diff === 0) {
    return {
      days: 0,
      hours: 0,
      minutes: 0,
      seconds: 0,
      totalMilliseconds: 0,
      isComplete: true,
    };
  }

  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return {
    days,
    hours,
    minutes,
    seconds,
    totalMilliseconds: diff,
    isComplete: false,
  };
}

/**
 * Formats an instant (Date or epoch ms) into YYYY-MM-DD in Asia/Colombo timezone.
 */
export function toColomboDateString(input: Date | number = Date.now()): string {
  const date = typeof input === "number" ? new Date(input) : input;
  const shifted = new Date(date.getTime() + COLOMBO_UTC_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const day = String(shifted.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Returns the UTC epoch ms for midnight (00:00:00.000) of a given YYYY-MM-DD date in Asia/Colombo.
 */
export function colomboMidnightToUtcMs(dateStr: string): number {
  const [year, month, day] = dateStr.split("-").map(Number);
  return Date.UTC(year, month - 1, day, 0, 0, 0, 0) - COLOMBO_UTC_OFFSET_MS;
}

/**
 * Adds `deltaDays` calendar days to a YYYY-MM-DD string safely.
 */
export function addDaysToDateString(dateStr: string, deltaDays: number): string {
  const utcMid = colomboMidnightToUtcMs(dateStr);
  return toColomboDateString(utcMid + deltaDays * 86400 * 1000);
}

/**
 * Returns the 0-based weekday index (0 = Monday ... 6 = Sunday) in Asia/Colombo for a YYYY-MM-DD date.
 */
export function getColomboWeekdayMondayFirst(dateStr: string): number {
  const [year, month, day] = dateStr.split("-").map(Number);
  const jsDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0=Sun..6=Sat
  return (jsDay + 6) % 7;
}

/**
 * Returns an array of 7 YYYY-MM-DD date strings (Mon..Sun) containing `anchorDateStr`.
 */
export function getWeekDatesMondayFirst(anchorDateStr: string): string[] {
  const offset = getColomboWeekdayMondayFirst(anchorDateStr);
  const monday = addDaysToDateString(anchorDateStr, -offset);
  return Array.from({ length: 7 }, (_, i) => addDaysToDateString(monday, i));
}

/**
 * Formats a YYYY-MM-DD date string for readable display (e.g., "Fri, Dec 11, 2026").
 */
export function formatColomboDateLabel(
  dateStr: string,
  options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }
): string {
  const utcMs = colomboMidnightToUtcMs(dateStr) + 12 * 3600 * 1000;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: DEFAULT_TIMEZONE,
    ...options,
  }).format(new Date(utcMs));
}

/**
 * Formats current time in Asia/Colombo (e.g., "11:05:12 PM").
 */
export function formatColomboTime(input: Date | number = Date.now()): string {
  const date = typeof input === "number" ? new Date(input) : input;
  return new Intl.DateTimeFormat("en-US", {
    timeZone: DEFAULT_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  }).format(date);
}

/**
 * Splits a study session [startMs, endMs] across Asia/Colombo calendar date boundaries.
 * Paused duration is proportionally subtracted across segments if non-zero, or attributed
 * proportionally to active duration so daily totals always sum exactly to activeDurationSeconds.
 */
export function splitSessionByColomboDate(
  startMs: number,
  endMs: number,
  activeDurationSeconds: number
): Array<{ date: string; seconds: number }> {
  if (endMs <= startMs || activeDurationSeconds <= 0) {
    return [];
  }

  const rawSegments: Array<{ date: string; spanMs: number }> = [];
  let cursor = startMs;

  while (cursor < endMs) {
    const date = toColomboDateString(cursor);
    const nextMidnight = colomboMidnightToUtcMs(addDaysToDateString(date, 1));
    const segmentEnd = Math.min(endMs, nextMidnight);
    rawSegments.push({ date, spanMs: Math.max(0, segmentEnd - cursor) });
    cursor = segmentEnd;
  }

  const totalSpanMs = rawSegments.reduce((sum, s) => sum + s.spanMs, 0);
  if (totalSpanMs <= 0) return [];

  let allocated = 0;
  return rawSegments.map((seg, idx) => {
    if (idx === rawSegments.length - 1) {
      return {
        date: seg.date,
        seconds: Math.max(0, activeDurationSeconds - allocated),
      };
    }
    const segSeconds = Math.round(
      (seg.spanMs / totalSpanMs) * activeDurationSeconds
    );
    allocated += segSeconds;
    return { date: seg.date, seconds: segSeconds };
  });
}


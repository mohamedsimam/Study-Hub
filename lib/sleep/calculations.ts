import { addDaysToDateString } from "@/lib/date/colombo";

export const OPTIMAL_SLEEP_MINUTES = 360; // Strictly 6 hours

export type SleepDayStatus =
  | "optimal"
  | "harm_excess"
  | "deficit"
  | "unlogged";

export interface SleepNotesMeta {
  eveningSleepStart?: string;
  eveningSleepEnd?: string;
  nightSleepManualOverride?: boolean;
  isSaved?: boolean;
}

const META_PREFIX = "STUDY_HUB_SLEEP_META:";

/**
 * Parses a HH:MM string into minutes since midnight [0..1439].
 */
export function parseTimeToMinutes(timeStr?: string | null): number | null {
  if (!timeStr) return null;
  const trimmed = timeStr.trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return null;
  }
  return hours * 60 + minutes;
}

export function formatMinutesAsClockTime(minutes: number): string {
  const normalized = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function formatMinutesToReadableDuration(minutes: number): string {
  const abs = Math.abs(Math.round(minutes));
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

/**
 * Calculates evening nap duration in minutes between start and wake-up time.
 */
export function calculateEveningSleepMinutes(
  startTime?: string | null,
  endTime?: string | null
): number | null {
  const start = parseTimeToMinutes(startTime);
  const end = parseTimeToMinutes(endTime);
  if (start === null || end === null) return null;
  if (end >= start) return end - start;
  return 1440 - start + end;
}

/**
 * Calculates night sleep duration in minutes from Day (D-1)'s bedtime (`previousSleepingTime`)
 * to Day D's `wakeUpTime`. Handles both pre-midnight (e.g. 23:00 -> 05:00 = 360m)
 * and post-midnight bedtimes (e.g. 00:30 -> 06:00 = 330m).
 */
export function calculateNightSleepMinutes(
  previousSleepingTime?: string | null,
  wakeUpTime?: string | null
): number | null {
  const sleepMin = parseTimeToMinutes(previousSleepingTime);
  const wakeMin = parseTimeToMinutes(wakeUpTime);
  if (sleepMin === null || wakeMin === null) return null;

  // Post-midnight bedtime logged on night of Day D-1 (e.g., 00:30 AM, waking 05:30 AM)
  if (sleepMin < 12 * 60 && wakeMin >= sleepMin) {
    return wakeMin - sleepMin;
  }
  if (sleepMin >= wakeMin) {
    return 1440 - sleepMin + wakeMin;
  }
  return wakeMin - sleepMin;
}

export function decodeSleepNotesWithMeta(rawNotes?: string | null): {
  plainNotes: string;
  meta: SleepNotesMeta;
} {
  if (!rawNotes) return { plainNotes: "", meta: {} };
  const idx = rawNotes.indexOf(META_PREFIX);
  if (idx === -1) return { plainNotes: rawNotes, meta: {} };

  const plainPart = rawNotes.slice(0, idx).trim();
  const jsonPart = rawNotes.slice(idx + META_PREFIX.length).trim();
  try {
    const parsed = JSON.parse(jsonPart) as SleepNotesMeta;
    return {
      plainNotes: plainPart,
      meta: parsed && typeof parsed === "object" ? parsed : {},
    };
  } catch {
    return { plainNotes: plainPart, meta: {} };
  }
}

export function encodeSleepNotesWithMeta(
  plainNotes: string,
  meta: SleepNotesMeta
): string {
  const cleanPlain = plainNotes.trim();
  const payload: SleepNotesMeta = {};
  if (meta.eveningSleepStart) payload.eveningSleepStart = meta.eveningSleepStart;
  if (meta.eveningSleepEnd) payload.eveningSleepEnd = meta.eveningSleepEnd;
  if (meta.nightSleepManualOverride) payload.nightSleepManualOverride = true;
  if (meta.isSaved) payload.isSaved = true;

  if (Object.keys(payload).length === 0) return cleanPlain;
  const serialized = `${META_PREFIX}${JSON.stringify(payload)}`;
  return cleanPlain ? `${cleanPlain}\n${serialized}` : serialized;
}

export interface SleepAnalyticsDayInput {
  recordDate: string;
  wakeUpTime: string;
  sleepingTime: string; // Night sleep bedtime logged on this calendar date
  nightSleepMinutes: number;
  eveningSleepMinutes: number;
  eveningSleepStart?: string;
  eveningSleepEnd?: string;
  nightSleepManualOverride?: boolean;
}

export interface SleepAnalyticsDayEntry {
  recordDate: string;
  wakeUpTime: string;
  sleepingTime: string;
  previousDaySleepingTime: string;
  nightSleepMinutes: number;
  eveningSleepMinutes: number;
  eveningSleepStart: string;
  eveningSleepEnd: string;
  totalSleepMinutes: number;
  totalSleepHours: number;
  nightSleepHours: number;
  eveningSleepHours: number;
  varianceMinutes: number; // total - 360 (+ = excess/harm, - = deficit)
  status: SleepDayStatus;
  bedtimeAxisHour: number | null; // Noon-centered [12..36), e.g., 23:30 => 23.5, 00:30 => 24.5
  wakeAxisHour: number | null; // [0..24)
}

export interface SleepAnalyticsResult {
  optimalTargetMinutes: number;
  optimalTargetHours: number;
  startDate: string;
  endDate: string;
  totalDaysInRange: number;
  loggedDaysCount: number;
  unloggedDaysCount: number;
  optimalDaysCount: number;
  harmExcessDaysCount: number;
  deficitDaysCount: number;
  eveningNapDaysCount: number;
  averageTotalMinutes: number;
  averageTotalHours: number;
  averageNightMinutes: number;
  averageEveningMinutes: number;
  totalHarmExcessMinutes: number;
  totalDeficitMinutes: number;
  averageBedtime: string | null;
  earliestBedtime: string | null;
  latestBedtime: string | null;
  bedtimeConsistencyMinutes: number | null;
  averageWakeTime: string | null;
  earliestWakeTime: string | null;
  latestWakeTime: string | null;
  averageEveningStart: string | null;
  averageEveningEnd: string | null;
  rolling7DayAvgMinutes: number;
  rolling7DayAvgHours: number;
  rolling7DayStatus: SleepDayStatus;
  trendVsPreviousMinutes: number | null; // Current window avg - previous equal window avg
  latestLoggedDay: SleepAnalyticsDayEntry | null;
  dailySeries: SleepAnalyticsDayEntry[];
}

export function classifySleepMinutes(totalMinutes: number): SleepDayStatus {
  if (totalMinutes <= 0) return "unlogged";
  if (totalMinutes === OPTIMAL_SLEEP_MINUTES) return "optimal";
  if (totalMinutes > OPTIMAL_SLEEP_MINUTES) return "harm_excess";
  return "deficit";
}

function bedtimeMinutesCentered(timeStr?: string | null): number | null {
  const mins = parseTimeToMinutes(timeStr);
  if (mins === null) return null;
  // Center bedtimes around midnight: 12:00..23:59 stay 720..1439, 00:00..11:59 become 1440..2159
  return mins < 12 * 60 ? mins + 1440 : mins;
}

function stdDev(values: number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance =
    values.reduce((sum, val) => sum + (val - mean) ** 2, 0) / values.length;
  return Math.round(Math.sqrt(variance));
}

export function computeSleepAnalytics(params: {
  allRecords: SleepAnalyticsDayInput[];
  startDate: string;
  endDate: string;
  todayDate: string;
}): SleepAnalyticsResult {
  const { allRecords, startDate, endDate, todayDate } = params;
  const byDate = new Map(allRecords.map((r) => [r.recordDate, r]));

  const enrichEntry = (rec: SleepAnalyticsDayInput): SleepAnalyticsDayEntry => {
    const prevDate = addDaysToDateString(rec.recordDate, -1);
    const prevRec = byDate.get(prevDate);
    const totalSleepMinutes =
      Math.max(0, rec.nightSleepMinutes) + Math.max(0, rec.eveningSleepMinutes);
    const status = classifySleepMinutes(totalSleepMinutes);
    const centeredBed = bedtimeMinutesCentered(rec.sleepingTime);
    const wakeMin = parseTimeToMinutes(rec.wakeUpTime);
    return {
      recordDate: rec.recordDate,
      wakeUpTime: rec.wakeUpTime || "",
      sleepingTime: rec.sleepingTime || "",
      previousDaySleepingTime: prevRec?.sleepingTime || "",
      nightSleepMinutes: Math.max(0, rec.nightSleepMinutes),
      eveningSleepMinutes: Math.max(0, rec.eveningSleepMinutes),
      eveningSleepStart: rec.eveningSleepStart || "",
      eveningSleepEnd: rec.eveningSleepEnd || "",
      totalSleepMinutes,
      totalSleepHours: Number((totalSleepMinutes / 60).toFixed(2)),
      nightSleepHours: Number((Math.max(0, rec.nightSleepMinutes) / 60).toFixed(2)),
      eveningSleepHours: Number((Math.max(0, rec.eveningSleepMinutes) / 60).toFixed(2)),
      varianceMinutes:
        totalSleepMinutes > 0 ? totalSleepMinutes - OPTIMAL_SLEEP_MINUTES : 0,
      status,
      bedtimeAxisHour:
        centeredBed !== null ? Number((centeredBed / 60).toFixed(2)) : null,
      wakeAxisHour: wakeMin !== null ? Number((wakeMin / 60).toFixed(2)) : null,
    };
  };

  // Build ordered dates in range [startDate .. endDate]
  const dailySeries: SleepAnalyticsDayEntry[] = [];
  let cursor = startDate;
  let guard = 0;
  while (cursor <= endDate && guard < 1500) {
    const existing = byDate.get(cursor);
    dailySeries.push(
      enrichEntry(
        existing ?? {
          recordDate: cursor,
          wakeUpTime: "",
          sleepingTime: "",
          nightSleepMinutes: 0,
          eveningSleepMinutes: 0,
          eveningSleepStart: "",
          eveningSleepEnd: "",
        }
      )
    );
    cursor = addDaysToDateString(cursor, 1);
    guard += 1;
  }

  const logged = dailySeries.filter((d) => d.status !== "unlogged");
  const optimalDays = logged.filter((d) => d.status === "optimal");
  const harmDays = logged.filter((d) => d.status === "harm_excess");
  const deficitDays = logged.filter((d) => d.status === "deficit");
  const eveningNapDays = logged.filter((d) => d.eveningSleepMinutes > 0);

  const totalMinutesSum = logged.reduce((s, d) => s + d.totalSleepMinutes, 0);
  const nightMinutesSum = logged.reduce((s, d) => s + d.nightSleepMinutes, 0);
  const eveningMinutesSum = logged.reduce((s, d) => s + d.eveningSleepMinutes, 0);

  const averageTotalMinutes =
    logged.length > 0 ? Math.round(totalMinutesSum / logged.length) : 0;
  const averageNightMinutes =
    logged.length > 0 ? Math.round(nightMinutesSum / logged.length) : 0;
  const averageEveningMinutes =
    logged.length > 0 ? Math.round(eveningMinutesSum / logged.length) : 0;

  const bedCenteredValues = dailySeries
    .map((d) => bedtimeMinutesCentered(d.sleepingTime))
    .filter((v): v is number => v !== null);
  const wakeValues = dailySeries
    .map((d) => parseTimeToMinutes(d.wakeUpTime))
    .filter((v): v is number => v !== null);
  const eveningStarts = dailySeries
    .map((d) => parseTimeToMinutes(d.eveningSleepStart))
    .filter((v): v is number => v !== null);
  const eveningEnds = dailySeries
    .map((d) => parseTimeToMinutes(d.eveningSleepEnd))
    .filter((v): v is number => v !== null);

  const sortedBeds = [...bedCenteredValues].sort((a, b) => a - b);
  const sortedWakes = [...wakeValues].sort((a, b) => a - b);

  // Rolling 7-day window ending at todayDate (across all records, independent of range filter)
  const sevenDaysStart = addDaysToDateString(todayDate, -6);
  const rollingRecords = allRecords
    .filter((r) => r.recordDate >= sevenDaysStart && r.recordDate <= todayDate)
    .map(enrichEntry)
    .filter((d) => d.status !== "unlogged");
  const rolling7DayAvgMinutes =
    rollingRecords.length > 0
      ? Math.round(
          rollingRecords.reduce((s, d) => s + d.totalSleepMinutes, 0) /
            rollingRecords.length
        )
      : 0;

  // Previous equal-length window comparison
  const spanDays = Math.max(1, dailySeries.length);
  const prevEnd = addDaysToDateString(startDate, -1);
  const prevStart = addDaysToDateString(prevEnd, -(spanDays - 1));
  const prevLogged = allRecords
    .filter((r) => r.recordDate >= prevStart && r.recordDate <= prevEnd)
    .map(enrichEntry)
    .filter((d) => d.status !== "unlogged");
  const prevAvg =
    prevLogged.length > 0
      ? Math.round(
          prevLogged.reduce((s, d) => s + d.totalSleepMinutes, 0) /
            prevLogged.length
        )
      : null;

  const allLoggedSorted = [...allRecords]
    .sort((a, b) => b.recordDate.localeCompare(a.recordDate))
    .map(enrichEntry)
    .filter((d) => d.status !== "unlogged");

  return {
    optimalTargetMinutes: OPTIMAL_SLEEP_MINUTES,
    optimalTargetHours: 6,
    startDate,
    endDate,
    totalDaysInRange: dailySeries.length,
    loggedDaysCount: logged.length,
    unloggedDaysCount: dailySeries.length - logged.length,
    optimalDaysCount: optimalDays.length,
    harmExcessDaysCount: harmDays.length,
    deficitDaysCount: deficitDays.length,
    eveningNapDaysCount: eveningNapDays.length,
    averageTotalMinutes,
    averageTotalHours: Number((averageTotalMinutes / 60).toFixed(2)),
    averageNightMinutes,
    averageEveningMinutes,
    totalHarmExcessMinutes: harmDays.reduce(
      (s, d) => s + Math.max(0, d.varianceMinutes),
      0
    ),
    totalDeficitMinutes: deficitDays.reduce(
      (s, d) => s + Math.max(0, -d.varianceMinutes),
      0
    ),
    averageBedtime:
      bedCenteredValues.length > 0
        ? formatMinutesAsClockTime(
            bedCenteredValues.reduce((a, b) => a + b, 0) /
              bedCenteredValues.length
          )
        : null,
    earliestBedtime:
      sortedBeds.length > 0 ? formatMinutesAsClockTime(sortedBeds[0]) : null,
    latestBedtime:
      sortedBeds.length > 0
        ? formatMinutesAsClockTime(sortedBeds[sortedBeds.length - 1])
        : null,
    bedtimeConsistencyMinutes: stdDev(bedCenteredValues),
    averageWakeTime:
      wakeValues.length > 0
        ? formatMinutesAsClockTime(
            wakeValues.reduce((a, b) => a + b, 0) / wakeValues.length
          )
        : null,
    earliestWakeTime:
      sortedWakes.length > 0 ? formatMinutesAsClockTime(sortedWakes[0]) : null,
    latestWakeTime:
      sortedWakes.length > 0
        ? formatMinutesAsClockTime(sortedWakes[sortedWakes.length - 1])
        : null,
    averageEveningStart:
      eveningStarts.length > 0
        ? formatMinutesAsClockTime(
            eveningStarts.reduce((a, b) => a + b, 0) / eveningStarts.length
          )
        : null,
    averageEveningEnd:
      eveningEnds.length > 0
        ? formatMinutesAsClockTime(
            eveningEnds.reduce((a, b) => a + b, 0) / eveningEnds.length
          )
        : null,
    rolling7DayAvgMinutes,
    rolling7DayAvgHours: Number((rolling7DayAvgMinutes / 60).toFixed(2)),
    rolling7DayStatus: classifySleepMinutes(rolling7DayAvgMinutes),
    trendVsPreviousMinutes:
      prevAvg !== null && logged.length > 0
        ? averageTotalMinutes - prevAvg
        : null,
    latestLoggedDay: allLoggedSorted[0] ?? null,
    dailySeries,
  };
}

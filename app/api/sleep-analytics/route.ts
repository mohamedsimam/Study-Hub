import { NextResponse } from "next/server";
import {
  handleApiError,
  requireAuthenticatedProfile,
} from "@/lib/api/route-helpers";
import {
  addDaysToDateString,
  getWeekDatesMondayFirst,
  toColomboDateString,
} from "@/lib/date/colombo";
import { getRepository } from "@/lib/db";
import { computeSleepAnalytics } from "@/lib/sleep/calculations";

export async function GET(req: Request) {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;

  try {
    const profileId = auth.profile.id;
    const url = new URL(req.url);
    const today = toColomboDateString();
    const mode = url.searchParams.get("mode") || "weekly";
    const anchor = url.searchParams.get("anchor") || today;
    const customStart =
      url.searchParams.get("start") || addDaysToDateString(today, -13);
    const customEnd = url.searchParams.get("end") || today;

    const allRecords =
      await getRepository().getSleepAnalyticsRecords(profileId);

    let startDate = today;
    let endDate = today;

    if (mode === "weekly") {
      const weekDates = getWeekDatesMondayFirst(anchor);
      startDate = weekDates[0];
      endDate = weekDates[6];
    } else if (mode === "monthly") {
      const [y, m] = anchor.split("-").map(Number);
      startDate = `${y}-${String(m).padStart(2, "0")}-01`;
      const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
      endDate = `${y}-${String(m).padStart(2, "0")}-${String(daysInMonth).padStart(2, "0")}`;
    } else if (mode === "yearly") {
      const [y] = anchor.split("-").map(Number);
      startDate = `${y}-01-01`;
      endDate = `${y}-12-31`;
    } else if (mode === "all") {
      const loggedDates = allRecords
        .filter(
          (r) =>
            r.nightSleepMinutes > 0 ||
            r.eveningSleepMinutes > 0 ||
            Boolean(r.sleepingTime) ||
            Boolean(r.wakeUpTime)
        )
        .map((r) => r.recordDate)
        .sort();
      startDate = loggedDates[0] ?? addDaysToDateString(today, -29);
      endDate =
        loggedDates[loggedDates.length - 1] &&
        loggedDates[loggedDates.length - 1] > today
          ? loggedDates[loggedDates.length - 1]
          : today;
    } else {
      startDate = customStart <= customEnd ? customStart : customEnd;
      endDate = customEnd >= customStart ? customEnd : customStart;
    }

    const analytics = computeSleepAnalytics({
      allRecords,
      startDate,
      endDate,
      todayDate: today,
    });

    return NextResponse.json({
      mode,
      today,
      analytics,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

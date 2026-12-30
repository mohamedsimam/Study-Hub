import { NextResponse } from "next/server";
import { isTaskOverdue } from "@/lib/analytics/calculations";
import {
  handleApiError,
  requireAuthenticatedProfile,
} from "@/lib/api/route-helpers";
import {
  addDaysToDateString,
  COLOMBO_UTC_OFFSET_MS,
  getColomboWeekdayMondayFirst,
  toColomboDateString,
} from "@/lib/date/colombo";
import { getRepository } from "@/lib/db";

export interface GeneratedReminder {
  id: string;
  kind:
    | "overdue_task"
    | "pending_task"
    | "started_task"
    | "exam"
    | "timetable"
    | "study_session";
  title: string;
  detail: string;
  severity: "urgent" | "warning" | "info";
  href: string;
}

export async function GET() {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const profileId = auth.profile.id;
    const repo = getRepository();
    const [preferences, workspace, examSubjects, timetable, exams, subscriptions] =
      await Promise.all([
        repo.getNotificationPreferences(profileId),
        repo.getAcademicWorkspace(profileId),
        repo.listExamSubjects(),
        repo.listTimetable(profileId),
        repo.listExams(profileId),
        repo.listPushSubscriptions(profileId),
      ]);

    const today = toColomboDateString();
    const inThreeDays = addDaysToDateString(today, 3);
    const subjMap = new Map(examSubjects.map((s) => [s.id, s.name]));
    const reminders: GeneratedReminder[] = [];

    if (preferences.overdueTaskNotifications) {
      for (const task of workspace.tasks) {
        if (isTaskOverdue(task, today)) {
          const isRev = Boolean(task.revisionChapterId && task.revisionStage);
          reminders.push({
            id: `overdue-${task.id}`,
            kind: "overdue_task",
            title: isRev
              ? `Missed 3-4-7 Revision #${task.revisionStage}: ${task.title}`
              : `Overdue: ${task.title}`,
            detail: `${subjMap.get(task.subjectId) ?? "Subject"} · Due ${task.dueDate}`,
            severity: "urgent",
            href: "/tasks?filter=overdue",
          });
        }
      }
    }

    if (preferences.pendingTaskReminders) {
      for (const task of workspace.tasks) {
        // "Active now": the planned start date has arrived and the task is live.
        if (
          task.startDate === today &&
          task.status !== "completed" &&
          task.status !== "not_started"
        ) {
          reminders.push({
            id: `started-${task.id}`,
            kind: "started_task",
            title: `Active Now: ${task.title}`,
            detail: `${subjMap.get(task.subjectId) ?? "Subject"} · Started ${task.startDate}${
              task.dueDate ? ` · Due ${task.dueDate}` : ""
            }`,
            severity: "info",
            href: "/tasks?filter=pending",
          });
        }
        if (
          task.status !== "completed" &&
          task.dueDate &&
          task.dueDate >= today &&
          task.dueDate <= inThreeDays
        ) {
          const isRev = Boolean(task.revisionChapterId && task.revisionStage);
          reminders.push({
            id: `pending-${task.id}`,
            kind: "pending_task",
            title: isRev
              ? task.dueDate === today
                ? `3-4-7 Revision Due Today (#${task.revisionStage}): ${task.title}`
                : `Upcoming 3-4-7 Revision (#${task.revisionStage}): ${task.title}`
              : task.dueDate === today
                ? `Due Today: ${task.title}`
                : `Upcoming Task: ${task.title}`,
            detail: `${subjMap.get(task.subjectId) ?? "Subject"} · Due ${task.dueDate}`,
            severity:
              task.dueDate === today
                ? isRev
                  ? "urgent"
                  : "warning"
                : "info",
            href: task.dueDate === today ? "/tasks?filter=today" : "/tasks",
          });
        }
      }
    }

    if (preferences.examReminders) {
      const inSevenDays = addDaysToDateString(today, 7);
      for (const exam of exams) {
        if (exam.examDate >= today && exam.examDate <= inSevenDays) {
          reminders.push({
            id: `exam-${exam.id}`,
            kind: "exam",
            title: `Exam Alert: ${exam.name}`,
            detail: `${subjMap.get(exam.subjectId) ?? "Subject"} · ${exam.examDate}`,
            severity: exam.examDate === today ? "urgent" : "warning",
            href: "/exams",
          });
        }
      }
    }

    if (preferences.timetableReminders || preferences.studySessionReminders) {
      const todayDow = getColomboWeekdayMondayFirst(today);
      const colomboNow = new Date(Date.now() + COLOMBO_UTC_OFFSET_MS);
      const nowMin = colomboNow.getUTCHours() * 60 + colomboNow.getUTCMinutes();
      const todaySlots = timetable.filter((s) => s.dayOfWeek === todayDow);

      for (const slot of todaySlots) {
        const [h, m] = slot.startTime.split(":").map(Number);
        const slotMin = h * 60 + m;
        const diff = slotMin - nowMin;
        if (diff >= 0 && diff <= preferences.reminderLeadMinutes) {
          if (slot.isStudySlot && preferences.studySessionReminders) {
            reminders.push({
              id: `study-${slot.id}-${today}`,
              kind: "study_session",
              title: `Study Session in ${diff} min: ${slot.title}`,
              detail: `${slot.startTime}–${slot.endTime} Asia/Colombo`,
              severity: "info",
              href: "/timer",
            });
          } else if (!slot.isStudySlot && preferences.timetableReminders) {
            reminders.push({
              id: `tt-${slot.id}-${today}`,
              kind: "timetable",
              title: `Upcoming Timetable Slot: ${slot.title}`,
              detail: `${slot.startTime}–${slot.endTime} Asia/Colombo`,
              severity: "info",
              href: "/timetable",
            });
          }
        }
      }
    }

    const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null;
    const vapidConfigured = Boolean(
      vapidPublicKey && process.env.VAPID_PRIVATE_KEY?.trim()
    );

    return NextResponse.json({
      preferences,
      reminders,
      subscriptionCount: subscriptions.length,
      vapidConfigured,
      vapidPublicKey,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const body = await req.json();
    const updated =
      await getRepository().updateNotificationPreferences(auth.profile.id, body);
    return NextResponse.json(updated);
  } catch (err) {
    return handleApiError(err);
  }
}

import { NextResponse } from "next/server";
import webpush from "web-push";
import {
  handleApiError,
  requireAuthenticatedProfile,
} from "@/lib/api/route-helpers";
import { getRepository } from "@/lib/db";

export async function POST(req: Request) {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const profileId = auth.profile.id;
    const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
    const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
    const subject =
      process.env.VAPID_SUBJECT?.trim() || "mailto:studyhub@example.com";

    if (!publicKey || !privateKey) {
      return NextResponse.json(
        {
          error:
            "Web Push VAPID keys are not configured. Set NEXT_PUBLIC_VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY in .env.local.",
        },
        { status: 400 }
      );
    }

    webpush.setVapidDetails(subject, publicKey, privateKey);

    const body = (await req.json().catch(() => ({}))) as {
      title?: string;
      body?: string;
      url?: string;
    };

    const repo = getRepository();
    const subs = await repo.listPushSubscriptions(profileId);
    if (subs.length === 0) {
      return NextResponse.json(
        { error: "No active push subscriptions registered on this device." },
        { status: 400 }
      );
    }

    const payload = JSON.stringify({
      title: body.title || "STUDY HUB Reminder",
      body: body.body || "Push notifications are active on this device.",
      url: body.url || "/dashboard",
    });

    let delivered = 0;
    const failed: string[] = [];

    for (const sub of subs) {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          payload
        );
        delivered += 1;
      } catch (err: unknown) {
        const statusCode =
          typeof err === "object" && err !== null && "statusCode" in err
            ? Number((err as { statusCode: number }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          await repo.deletePushSubscription(profileId, sub.endpoint);
        }
        failed.push(sub.endpoint);
      }
    }

    return NextResponse.json({ delivered, failedCount: failed.length });
  } catch (err) {
    return handleApiError(err);
  }
}

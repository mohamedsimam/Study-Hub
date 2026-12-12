import { NextResponse } from "next/server";
import { handleApiError, requireAuthorized } from "@/lib/api/route-helpers";
import { getRepository } from "@/lib/db";
import { isSupabaseConfigured } from "@/lib/supabase/server";
import { isPinProtectionEnabled } from "@/lib/auth/single-user";

export async function GET() {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const repo = getRepository();
    const settings = await repo.getUserSettings();
    return NextResponse.json({
      settings,
      storageMode: repo.mode,
      supabaseConfigured: isSupabaseConfigured(),
      pinProtectionEnabled: isPinProtectionEnabled(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const body = await req.json();
    const updated = await getRepository().updateUserSettings(body);
    return NextResponse.json({ settings: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST() {
  const unauth = await requireAuthorized();
  if (unauth) return unauth;
  try {
    const data = await getRepository().exportAllData();
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}


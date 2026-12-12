import { NextResponse } from "next/server";
import {
  handleApiError,
  requireAuthenticatedProfile,
} from "@/lib/api/route-helpers";
import { isPinProtectionEnabled } from "@/lib/auth/single-user";
import { getRepository } from "@/lib/db";
import { isSupabaseConfigured } from "@/lib/supabase/server";

export async function GET() {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const repo = getRepository();
    const settings = await repo.getUserSettings(auth.profile.id);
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
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const body = await req.json();
    const updated = await getRepository().updateUserSettings(
      auth.profile.id,
      body
    );
    return NextResponse.json({ settings: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST() {
  const auth = await requireAuthenticatedProfile();
  if ("response" in auth) return auth.response;
  try {
    const data = await getRepository().exportAllData(auth.profile.id);
    return NextResponse.json(data);
  } catch (err) {
    return handleApiError(err);
  }
}

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cachedAdminClient: SupabaseClient | null = null;

function databaseCredentials(): { url: string; key: string } | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key) return null;
  return { url, key };
}

export function isSupabaseConfigured(): boolean {
  return databaseCredentials() !== null;
}

/**
 * Server-only Supabase client.
 * Prefers a secret/service-role key. Falls back to the publishable key,
 * which stays out of the browser bundle and is sent with a private gate header.
 * Never import this file from any 'use client' component.
 */
export function getSupabaseAdminClient(): SupabaseClient {
  if (typeof window !== "undefined") {
    throw new Error("getSupabaseAdminClient must only be called on the server.");
  }

  const credentials = databaseCredentials();
  if (!credentials) {
    throw new Error(
      "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in .env.local."
    );
  }

  if (!cachedAdminClient) {
    const gate = process.env.STUDY_HUB_DB_GATE?.trim();
    cachedAdminClient = createClient(credentials.url, credentials.key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
      global: gate
        ? { headers: { "x-study-hub-gate": gate } }
        : undefined,
    });
  }

  return cachedAdminClient;
}


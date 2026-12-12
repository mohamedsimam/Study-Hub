import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let cachedAdminClient: SupabaseClient | null = null;

function databaseCredentials(): { url: string; key: string } | null {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    process.env.SUPABASE_URL?.trim();
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    process.env.SUPABASE_ANON_KEY?.trim();
  if (!url || !key) return null;
  return { url, key };
}

export function isSupabaseConfigured(): boolean {
  return databaseCredentials() !== null;
}

export function isReadOnlyServerlessRuntime(): boolean {
  return Boolean(
    process.env.NETLIFY ||
      process.env.VERCEL ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.LAMBDA_TASK_ROOT ||
      process.cwd().startsWith("/var/task")
  );
}

export function getMissingDatabaseMessage(): string {
  return (
    "Supabase database environment variables are missing in this cloud deployment. " +
    "In Netlify (Site configuration → Environment variables) or Vercel, add " +
    "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_PUBLISHABLE_KEY + STUDY_HUB_DB_GATE), " +
    "then trigger a new deploy."
  );
}

/**
 * Server-only Supabase client.
 * Prefers a secret/service-role key. Falls back to the publishable/anon key,
 * which stays out of the browser bundle and is sent with a private gate header.
 * Never import this file from any 'use client' component.
 */
export function getSupabaseAdminClient(): SupabaseClient {
  if (typeof window !== "undefined") {
    throw new Error("getSupabaseAdminClient must only be called on the server.");
  }

  const credentials = databaseCredentials();
  if (!credentials) {
    throw new Error(getMissingDatabaseMessage());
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

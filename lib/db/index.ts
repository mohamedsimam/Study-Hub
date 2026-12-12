import { LocalStudyHubRepository } from "@/lib/db/local-store";
import type { StudyHubRepository } from "@/lib/db/repository";
import { SupabaseStudyHubRepository } from "@/lib/db/supabase-store";
import { isSupabaseConfigured } from "@/lib/supabase/server";

const localRepo = new LocalStudyHubRepository();
const supabaseRepo = new SupabaseStudyHubRepository();

export function getRepository(): StudyHubRepository {
  return isSupabaseConfigured() ? supabaseRepo : localRepo;
}


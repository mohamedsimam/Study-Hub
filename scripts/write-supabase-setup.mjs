import fs from "fs";
import path from "path";
import crypto from "crypto";

const root = process.cwd();
const envPath = path.join(root, ".env.local");
const setupSqlPath = path.join(root, "data", "supabase-setup.sql");

function parseEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const result = {};
  const raw = fs.readFileSync(filePath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx === -1) continue;
    const key = trimmed.slice(0, idx).trim();
    const val = trimmed.slice(idx + 1).trim();
    result[key] = val;
  }
  return result;
}

const existingEnv = parseEnvFile(envPath);
const url =
  process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
  existingEnv.NEXT_PUBLIC_SUPABASE_URL?.trim();
const publishable =
  process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ||
  existingEnv.SUPABASE_PUBLISHABLE_KEY?.trim();

// Preserve gate token from env or existing generated setup SQL
let existingSqlGate = "";
if (fs.existsSync(setupSqlPath)) {
  const existingSql = fs.readFileSync(setupSqlPath, "utf8");
  const match = existingSql.match(/VALUES\s*\(1,\s*'([^']+)'\)/i);
  if (match?.[1]) existingSqlGate = match[1];
}

const gate =
  process.env.STUDY_HUB_DB_GATE?.trim() ||
  existingEnv.STUDY_HUB_DB_GATE?.trim() ||
  existingSqlGate ||
  crypto.randomBytes(24).toString("hex");

const schema1 = fs.readFileSync(
  path.join(root, "supabase", "migrations", "001_initial_schema.sql"),
  "utf8"
);
const schema2 = fs.readFileSync(
  path.join(root, "supabase", "migrations", "002_profiles_and_auth.sql"),
  "utf8"
);
const schema3 = fs.readFileSync(
  path.join(root, "supabase", "migrations", "003_units_subchapters_347_maths_split.sql"),
  "utf8"
);
const schema4 = fs.readFileSync(
  path.join(root, "supabase", "migrations", "004_task_start_date.sql"),
  "utf8"
);
const schema5 = fs.readFileSync(
  path.join(root, "supabase", "migrations", "005_sleep_tracking.sql"),
  "utf8"
);
const schema6 = fs.readFileSync(
  path.join(root, "supabase", "migrations", "006_unit_paper_tracker.sql"),
  "utf8"
);

const access = `
-- Private gate so the publishable key alone cannot read or write these tables.
CREATE SCHEMA IF NOT EXISTS study_hub_private;

CREATE TABLE IF NOT EXISTS study_hub_private.access_gate (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  token TEXT NOT NULL
);

INSERT INTO study_hub_private.access_gate (id, token)
VALUES (1, '${gate}')
ON CONFLICT (id) DO UPDATE SET token = EXCLUDED.token;

REVOKE ALL ON SCHEMA study_hub_private FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE study_hub_private.access_gate FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA study_hub_private TO anon, authenticated;

CREATE OR REPLACE FUNCTION study_hub_private.request_allowed()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = study_hub_private
AS $$
  SELECT coalesce(
    nullif(current_setting('request.headers', true), '')::json->>'x-study-hub-gate',
    ''
  ) = (SELECT token FROM study_hub_private.access_gate WHERE id = 1);
$$;

REVOKE ALL ON FUNCTION study_hub_private.request_allowed() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION study_hub_private.request_allowed() TO anon, authenticated;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'profiles',
    'academic_years', 'subjects', 'terms', 'term_subjects',
    'chapter_practice_categories', 'chapter_units', 'unit_paper_entries',
    'chapters', 'tasks',
    'timetable_sessions', 'study_sessions', 'daily_records',
    'daily_activity_entries', 'daily_study_entries', 'sleep_records',
    'exams', 'exam_results', 'notification_preferences',
    'push_subscriptions', 'user_settings'
  ]
  LOOP
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO anon, authenticated;', tbl);
    EXECUTE format('DROP POLICY IF EXISTS study_hub_server_access ON %I;', tbl);
    EXECUTE format(
      'CREATE POLICY study_hub_server_access ON %I FOR ALL TO anon, authenticated USING (study_hub_private.request_allowed()) WITH CHECK (study_hub_private.request_allowed());',
      tbl
    );
  END LOOP;
END $$;
`;

fs.mkdirSync(path.join(root, "data"), { recursive: true });
fs.writeFileSync(
  setupSqlPath,
  `${schema1}\n${schema2}\n${schema3}\n${schema4}\n${schema5}\n${schema6}\n${access}`,
  "utf8"
);
console.log("wrote data/supabase-setup.sql");

if (url && publishable) {
  const mergedEnv = {
    ...existingEnv,
    NEXT_PUBLIC_SUPABASE_URL: url,
    SUPABASE_PUBLISHABLE_KEY: publishable,
    STUDY_HUB_DB_GATE: gate,
  };
  const envLines = [
    "# STUDY HUB local secrets. This file is gitignored.",
    ...Object.entries(mergedEnv).map(([k, v]) => `${k}=${v}`),
    "",
  ];
  fs.writeFileSync(envPath, envLines.join("\n"), "utf8");
  console.log("updated .env.local");
}

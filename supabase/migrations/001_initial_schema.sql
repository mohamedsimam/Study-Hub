-- ============================================================================
-- STUDY HUB — Complete Normalized PostgreSQL Schema for Supabase
-- Timezone default: Asia/Colombo
-- Security model: RLS enabled on all tables with NO public anon policies.
-- All reads/writes execute via Next.js server routes using SUPABASE_SERVICE_ROLE_KEY.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Helper trigger for automatic updated_at timestamps
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 1. academic_years
CREATE TABLE IF NOT EXISTS academic_years (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  target_exam_at TIMESTAMPTZ NOT NULL DEFAULT '2028-08-01T00:00:00+05:30',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. subjects
CREATE TABLE IF NOT EXISTS subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE CHECK (slug IN ('physics', 'chemistry', 'combined-mathematics')),
  name TEXT NOT NULL,
  color_hex TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. terms (Term 1 .. Term 6)
CREATE TABLE IF NOT EXISTS terms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  academic_year_id UUID NOT NULL REFERENCES academic_years(id) ON DELETE CASCADE,
  term_number INTEGER NOT NULL UNIQUE CHECK (term_number BETWEEN 1 AND 6),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'active', 'completed')),
  start_date DATE,
  completion_date DATE,
  target_start_date DATE,
  target_end_date DATE,
  activated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. term_subjects
CREATE TABLE IF NOT EXISTS term_subjects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  term_id UUID NOT NULL REFERENCES terms(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (term_id, subject_id)
);

-- 5. chapter_practice_categories (customizable practice columns per term_subject + section)
CREATE TABLE IF NOT EXISTS chapter_practice_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  term_subject_id UUID NOT NULL REFERENCES term_subjects(id) ON DELETE CASCADE,
  section_key TEXT NOT NULL DEFAULT 'main' CHECK (section_key IN ('main', 'pure-mathematics', 'applied-mathematics')),
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (term_subject_id, section_key, slug)
);

-- 6. chapters (user-entered chapter names, never hardcoded/invented)
CREATE TABLE IF NOT EXISTS chapters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  term_subject_id UUID NOT NULL REFERENCES term_subjects(id) ON DELETE CASCADE,
  section_key TEXT NOT NULL DEFAULT 'main' CHECK (section_key IN ('main', 'pure-mathematics', 'applied-mathematics')),
  name TEXT NOT NULL,
  learning_status TEXT NOT NULL DEFAULT 'not_started' CHECK (learning_status IN ('not_started', 'in_progress', 'completed')),
  notes TEXT NOT NULL DEFAULT '',
  target_date DATE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  category_completions JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. tasks
CREATE TABLE IF NOT EXISTS tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  term_id UUID NOT NULL REFERENCES terms(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  chapter_id UUID REFERENCES chapters(id) ON DELETE SET NULL,
  practice_category_id UUID REFERENCES chapter_practice_categories(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
  due_date DATE,
  status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'completed')),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. timetable_sessions
CREATE TABLE IF NOT EXISTS timetable_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  day_of_week INTEGER NOT NULL CHECK (day_of_week BETWEEN 0 AND 6), -- 0 = Monday .. 6 = Sunday
  title TEXT NOT NULL,
  activity_type TEXT NOT NULL DEFAULT 'study' CHECK (activity_type IN ('study', 'school', 'classes', 'personal', 'available', 'past_papers', 'other')),
  is_study_slot BOOLEAN NOT NULL DEFAULT FALSE,
  is_recurring BOOLEAN NOT NULL DEFAULT TRUE,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  term_id UUID REFERENCES terms(id) ON DELETE SET NULL,
  subject_id UUID REFERENCES subjects(id) ON DELETE SET NULL,
  chapter_id UUID REFERENCES chapters(id) ON DELETE SET NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. study_sessions (accurate timestamp-based timer records)
CREATE TABLE IF NOT EXISTS study_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  client_session_id TEXT UNIQUE, -- Prevents duplicate inserts on retries/double-clicks
  term_id UUID NOT NULL REFERENCES terms(id) ON DELETE RESTRICT,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE RESTRICT,
  chapter_id UUID REFERENCES chapters(id) ON DELETE SET NULL,
  task_id UUID REFERENCES tasks(id) ON DELETE SET NULL,
  category TEXT NOT NULL DEFAULT 'theory' CHECK (category IN ('mcq', 'structure', 'essay', 'theory')),
  source TEXT NOT NULL DEFAULT 'timer' CHECK (source IN ('timer', 'manual')),
  started_at TIMESTAMPTZ NOT NULL,
  ended_at TIMESTAMPTZ NOT NULL,
  active_duration_seconds INTEGER NOT NULL CHECK (active_duration_seconds > 0),
  paused_duration_seconds INTEGER NOT NULL DEFAULT 0 CHECK (paused_duration_seconds >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ended_at > started_at)
);

-- 10. daily_records (one unique record per calendar date in Asia/Colombo)
CREATE TABLE IF NOT EXISTS daily_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  record_date DATE NOT NULL UNIQUE,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. daily_activity_entries (routine rows per daily record)
CREATE TABLE IF NOT EXISTS daily_activity_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  daily_record_id UUID NOT NULL REFERENCES daily_records(id) ON DELETE CASCADE,
  activity_key TEXT NOT NULL,
  activity_label TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_time_entry BOOLEAN NOT NULL DEFAULT FALSE,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  actual_time TEXT NOT NULL DEFAULT '',
  duration_minutes INTEGER CHECK (duration_minutes IS NULL OR duration_minutes >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (daily_record_id, activity_key)
);

-- 12. daily_study_entries (manual subject/category study entries, kept strictly separate from timer records)
CREATE TABLE IF NOT EXISTS daily_study_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  daily_record_id UUID NOT NULL REFERENCES daily_records(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('mcq', 'structure', 'essay', 'theory')),
  duration_minutes INTEGER NOT NULL DEFAULT 0 CHECK (duration_minutes >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (daily_record_id, subject_id, category)
);

-- 13. sleep_records
CREATE TABLE IF NOT EXISTS sleep_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  daily_record_id UUID NOT NULL UNIQUE REFERENCES daily_records(id) ON DELETE CASCADE,
  evening_sleep_minutes INTEGER NOT NULL DEFAULT 0 CHECK (evening_sleep_minutes >= 0),
  night_sleep_minutes INTEGER NOT NULL DEFAULT 0 CHECK (night_sleep_minutes >= 0),
  sleeping_time TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. exams
CREATE TABLE IF NOT EXISTS exams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  exam_date DATE NOT NULL,
  term_id UUID NOT NULL REFERENCES terms(id) ON DELETE CASCADE,
  subject_id UUID NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 15. exam_results
CREATE TABLE IF NOT EXISTS exam_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL UNIQUE REFERENCES exams(id) ON DELETE CASCADE,
  marks_obtained NUMERIC(7, 2) NOT NULL CHECK (marks_obtained >= 0),
  total_marks NUMERIC(7, 2) NOT NULL CHECK (total_marks > 0),
  percentage NUMERIC(5, 2) GENERATED ALWAYS AS (ROUND((marks_obtained / total_marks) * 100, 2)) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (marks_obtained <= total_marks)
);

-- 16. notification_preferences
CREATE TABLE IF NOT EXISTS notification_preferences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  timetable_reminders BOOLEAN NOT NULL DEFAULT TRUE,
  study_session_reminders BOOLEAN NOT NULL DEFAULT TRUE,
  pending_task_reminders BOOLEAN NOT NULL DEFAULT TRUE,
  overdue_task_notifications BOOLEAN NOT NULL DEFAULT TRUE,
  exam_reminders BOOLEAN NOT NULL DEFAULT TRUE,
  reminder_lead_minutes INTEGER NOT NULL DEFAULT 15 CHECK (reminder_lead_minutes BETWEEN 1 AND 180),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 17. push_subscriptions
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT NOT NULL DEFAULT '',
  last_notified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 18. user_settings
CREATE TABLE IF NOT EXISTS user_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  theme TEXT NOT NULL DEFAULT 'dark' CHECK (theme IN ('dark', 'light')),
  timezone TEXT NOT NULL DEFAULT 'Asia/Colombo',
  daily_study_target_minutes INTEGER NOT NULL DEFAULT 360 CHECK (daily_study_target_minutes BETWEEN 30 AND 1440),
  routine_activities JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Indexes for fast queries
CREATE INDEX IF NOT EXISTS idx_chapters_term_subject ON chapters(term_subject_id, section_key, sort_order);
CREATE INDEX IF NOT EXISTS idx_tasks_term_subject ON tasks(term_id, subject_id, status);
CREATE INDEX IF NOT EXISTS idx_tasks_due_date ON tasks(due_date) WHERE status <> 'completed';
CREATE INDEX IF NOT EXISTS idx_study_sessions_started_at ON study_sessions(started_at DESC);
CREATE INDEX IF NOT EXISTS idx_study_sessions_subject_term ON study_sessions(subject_id, term_id);
CREATE INDEX IF NOT EXISTS idx_daily_records_date ON daily_records(record_date DESC);
CREATE INDEX IF NOT EXISTS idx_exams_date_subject ON exams(exam_date DESC, subject_id);

-- Updated_at triggers
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'academic_years', 'subjects', 'terms', 'term_subjects',
      'chapter_practice_categories', 'chapters', 'tasks',
      'timetable_sessions', 'study_sessions', 'daily_records',
      'daily_activity_entries', 'daily_study_entries', 'sleep_records',
      'exams', 'exam_results', 'notification_preferences',
      'push_subscriptions', 'user_settings'
    ])
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%I_updated_at ON %I;', tbl, tbl);
    EXECUTE format('CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION set_updated_at();', tbl, tbl);
  END LOOP;
END $$;

-- ============================================================================
-- ROW LEVEL SECURITY (Single-User Private Mode)
-- Option A (Recommended): Use SUPABASE_SERVICE_ROLE_KEY or SUPABASE_SECRET_KEY
-- in server-only `.env.local`, which bypasses RLS safely on the server.
-- Option B: If using SUPABASE_PUBLISHABLE_KEY + STUDY_HUB_DB_GATE, run
-- `data/supabase-setup.sql` (generated by `scripts/write-supabase-setup.mjs`)
-- instead of this raw migration so the `study_hub_private.request_allowed()`
-- RLS policies are installed.
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'academic_years', 'subjects', 'terms', 'term_subjects',
      'chapter_practice_categories', 'chapters', 'tasks',
      'timetable_sessions', 'study_sessions', 'daily_records',
      'daily_activity_entries', 'daily_study_entries', 'sleep_records',
      'exams', 'exam_results', 'notification_preferences',
      'push_subscriptions', 'user_settings'
    ])
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
  END LOOP;
END $$;


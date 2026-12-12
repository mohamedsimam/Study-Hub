-- ============================================================================
-- STUDY HUB — Migration 002: Profiles, Email/Password Auth & Per-Profile Data Isolation
-- ============================================================================

-- 1. User Profiles table (email + password hash + academic profile fields)
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  phone_no TEXT NOT NULL DEFAULT '',
  zip_code TEXT NOT NULL DEFAULT '',
  school TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT 'Male' CHECK (gender IN ('Male', 'Female')),
  date_of_birth DATE,
  nic TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_profiles_email ON profiles(email);

DROP TRIGGER IF EXISTS trg_profiles_updated_at ON profiles;
CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON profiles
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

-- 2. Add profile_id to all profile-owned tables
ALTER TABLE academic_years ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE terms ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE term_subjects ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE chapter_practice_categories ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE chapters ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE timetable_sessions ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE study_sessions ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE daily_records ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE daily_activity_entries ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE daily_study_entries ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE sleep_records ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE exam_results ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE notification_preferences ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE;

-- 3. Replace single-user global unique constraints with per-profile unique constraints
ALTER TABLE terms DROP CONSTRAINT IF EXISTS terms_term_number_key;
ALTER TABLE terms DROP CONSTRAINT IF EXISTS uq_terms_profile_term_number;
ALTER TABLE terms ADD CONSTRAINT uq_terms_profile_term_number UNIQUE (profile_id, term_number);

ALTER TABLE daily_records DROP CONSTRAINT IF EXISTS daily_records_record_date_key;
ALTER TABLE daily_records DROP CONSTRAINT IF EXISTS uq_daily_records_profile_date;
ALTER TABLE daily_records ADD CONSTRAINT uq_daily_records_profile_date UNIQUE (profile_id, record_date);

ALTER TABLE study_sessions DROP CONSTRAINT IF EXISTS study_sessions_client_session_id_key;
ALTER TABLE study_sessions DROP CONSTRAINT IF EXISTS uq_study_sessions_profile_client_id;
ALTER TABLE study_sessions ADD CONSTRAINT uq_study_sessions_profile_client_id UNIQUE (profile_id, client_session_id);

ALTER TABLE push_subscriptions DROP CONSTRAINT IF EXISTS push_subscriptions_endpoint_key;
ALTER TABLE push_subscriptions DROP CONSTRAINT IF EXISTS uq_push_subscriptions_profile_endpoint;
ALTER TABLE push_subscriptions ADD CONSTRAINT uq_push_subscriptions_profile_endpoint UNIQUE (profile_id, endpoint);

ALTER TABLE notification_preferences DROP CONSTRAINT IF EXISTS uq_notification_preferences_profile;
ALTER TABLE notification_preferences ADD CONSTRAINT uq_notification_preferences_profile UNIQUE (profile_id);

ALTER TABLE user_settings DROP CONSTRAINT IF EXISTS uq_user_settings_profile;
ALTER TABLE user_settings ADD CONSTRAINT uq_user_settings_profile UNIQUE (profile_id);

-- 4. Indexes for fast per-profile queries
CREATE INDEX IF NOT EXISTS idx_academic_years_profile ON academic_years(profile_id);
CREATE INDEX IF NOT EXISTS idx_terms_profile ON terms(profile_id, term_number);
CREATE INDEX IF NOT EXISTS idx_term_subjects_profile ON term_subjects(profile_id);
CREATE INDEX IF NOT EXISTS idx_practice_categories_profile ON chapter_practice_categories(profile_id);
CREATE INDEX IF NOT EXISTS idx_chapters_profile ON chapters(profile_id);
CREATE INDEX IF NOT EXISTS idx_tasks_profile ON tasks(profile_id);
CREATE INDEX IF NOT EXISTS idx_timetable_sessions_profile ON timetable_sessions(profile_id);
CREATE INDEX IF NOT EXISTS idx_study_sessions_profile ON study_sessions(profile_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_daily_records_profile ON daily_records(profile_id, record_date DESC);
CREATE INDEX IF NOT EXISTS idx_daily_activity_profile ON daily_activity_entries(profile_id);
CREATE INDEX IF NOT EXISTS idx_daily_study_profile ON daily_study_entries(profile_id);
CREATE INDEX IF NOT EXISTS idx_sleep_records_profile ON sleep_records(profile_id);
CREATE INDEX IF NOT EXISTS idx_exams_profile ON exams(profile_id, exam_date DESC);
CREATE INDEX IF NOT EXISTS idx_exam_results_profile ON exam_results(profile_id);
CREATE INDEX IF NOT EXISTS idx_push_subscriptions_profile ON push_subscriptions(profile_id);

-- ============================================================================
-- STUDY HUB — Migration 004:
--   Add task planned start date (start_date) for auto-activation scheduling
-- ============================================================================

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS start_date DATE;

CREATE INDEX IF NOT EXISTS idx_tasks_profile_start_date
  ON tasks(profile_id, start_date)
  WHERE start_date IS NOT NULL;

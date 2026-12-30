-- ============================================================================
-- STUDY HUB — Migration 005:
--   Enhanced Sleep Tracking (evening sleep start/end, manual night override,
--   and explicit daily record saved status)
-- ============================================================================

ALTER TABLE daily_records
  ADD COLUMN IF NOT EXISTS is_saved BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE sleep_records
  ADD COLUMN IF NOT EXISTS evening_sleep_start TEXT NOT NULL DEFAULT '';

ALTER TABLE sleep_records
  ADD COLUMN IF NOT EXISTS evening_sleep_end TEXT NOT NULL DEFAULT '';

ALTER TABLE sleep_records
  ADD COLUMN IF NOT EXISTS night_sleep_manual_override BOOLEAN NOT NULL DEFAULT FALSE;

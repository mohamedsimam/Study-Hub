-- ============================================================================
-- STUDY HUB — Migration 006:
--   Unit Past Papers (20 Years) & Term Papers (3 Years) Tracking
-- ============================================================================

CREATE TABLE IF NOT EXISTS unit_paper_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  unit_id UUID NOT NULL REFERENCES chapter_units(id) ON DELETE CASCADE,
  paper_type TEXT NOT NULL CHECK (paper_type IN ('past_paper', 'term_paper')),
  row_index INTEGER NOT NULL CHECK (row_index >= 1 AND row_index <= 20),
  paper_year TEXT NOT NULL DEFAULT '',
  mcq_done BOOLEAN NOT NULL DEFAULT FALSE,
  mcq_number TEXT NOT NULL DEFAULT '',
  mcq_note TEXT NOT NULL DEFAULT '',
  structure_done BOOLEAN NOT NULL DEFAULT FALSE,
  essay_done BOOLEAN NOT NULL DEFAULT FALSE,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (unit_id, paper_type, row_index)
);

CREATE INDEX IF NOT EXISTS idx_unit_paper_entries_profile
  ON unit_paper_entries(profile_id);

CREATE INDEX IF NOT EXISTS idx_unit_paper_entries_unit
  ON unit_paper_entries(unit_id, paper_type, row_index);

DROP TRIGGER IF EXISTS trg_unit_paper_entries_updated_at ON unit_paper_entries;
CREATE TRIGGER trg_unit_paper_entries_updated_at
  BEFORE UPDATE ON unit_paper_entries
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

ALTER TABLE unit_paper_entries ENABLE ROW LEVEL SECURITY;

-- Attach the private gate policy ONLY when study_hub_private is installed
-- (Option B: publishable key + gate). Option A (service_role key) bypasses RLS safely.
DO $$
BEGIN
  IF to_regprocedure('study_hub_private.request_allowed()') IS NOT NULL THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON unit_paper_entries TO anon, authenticated;';
    EXECUTE 'DROP POLICY IF EXISTS study_hub_server_access ON unit_paper_entries;';
    EXECUTE 'CREATE POLICY study_hub_server_access ON unit_paper_entries FOR ALL TO anon, authenticated USING (study_hub_private.request_allowed()) WITH CHECK (study_hub_private.request_allowed());';
  END IF;
END $$;

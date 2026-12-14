-- ============================================================================
-- STUDY HUB — Migration 003:
--   1. Split Combined Mathematics into Pure Mathematics & Applied Mathematics
--   2. Add Chapter Units (chapter_units) & Subchapters (parent_chapter_id)
--   3. Add 3-4-7 Spaced Repetition Revision Tracking on chapters & tasks
-- ============================================================================

-- 1. Update subjects CHECK constraint to support pure-mathematics & applied-mathematics
ALTER TABLE subjects DROP CONSTRAINT IF EXISTS subjects_slug_check;
ALTER TABLE subjects ADD CONSTRAINT subjects_slug_check CHECK (
  slug IN (
    'physics',
    'chemistry',
    'pure-mathematics',
    'applied-mathematics',
    'combined-mathematics'
  )
);

-- Seed Pure Mathematics and Applied Mathematics subjects
INSERT INTO subjects (slug, name, color_hex, sort_order)
VALUES
  ('pure-mathematics', 'Pure Mathematics', '#8b5cf6', 3),
  ('applied-mathematics', 'Applied Mathematics', '#ec4899', 4)
ON CONFLICT (slug) DO UPDATE SET
  name = EXCLUDED.name,
  color_hex = EXCLUDED.color_hex,
  sort_order = EXCLUDED.sort_order;

-- 2. Create chapter_units table (Term Subject -> Unit -> Chapter -> Subchapter)
CREATE TABLE IF NOT EXISTS chapter_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  profile_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
  term_subject_id UUID NOT NULL REFERENCES term_subjects(id) ON DELETE CASCADE,
  section_key TEXT NOT NULL DEFAULT 'main' CHECK (section_key IN ('main', 'pure-mathematics', 'applied-mathematics')),
  name TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_chapter_units_profile ON chapter_units(profile_id);
CREATE INDEX IF NOT EXISTS idx_chapter_units_ts ON chapter_units(term_subject_id, sort_order);

DROP TRIGGER IF EXISTS trg_chapter_units_updated_at ON chapter_units;
CREATE TRIGGER trg_chapter_units_updated_at
  BEFORE UPDATE ON chapter_units
  FOR EACH ROW
  EXECUTE FUNCTION set_updated_at();

ALTER TABLE chapter_units ENABLE ROW LEVEL SECURITY;

-- 3. Extend chapters with unit_id, parent_chapter_id (subchapters), and completed_date (3-4-7 method)
ALTER TABLE chapters ADD COLUMN IF NOT EXISTS unit_id UUID REFERENCES chapter_units(id) ON DELETE CASCADE;
ALTER TABLE chapters ADD COLUMN IF NOT EXISTS parent_chapter_id UUID REFERENCES chapters(id) ON DELETE CASCADE;
ALTER TABLE chapters ADD COLUMN IF NOT EXISTS completed_date DATE;

CREATE INDEX IF NOT EXISTS idx_chapters_unit ON chapters(unit_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_chapters_parent ON chapters(parent_chapter_id, sort_order);

-- 4. Extend tasks with 3-4-7 spaced repetition metadata
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS revision_chapter_id UUID REFERENCES chapters(id) ON DELETE CASCADE;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS revision_stage SMALLINT CHECK (revision_stage IN (1, 2, 3));

CREATE UNIQUE INDEX IF NOT EXISTS uq_tasks_profile_revision_stage
  ON tasks(profile_id, revision_chapter_id, revision_stage)
  WHERE revision_chapter_id IS NOT NULL AND revision_stage IS NOT NULL;

-- 5. Migrate any existing 'combined-mathematics' records cleanly into pure-mathematics / applied-mathematics
DO $$
DECLARE
  legacy_id UUID;
  pure_id UUID;
  applied_id UUID;
  ts_row RECORD;
  pure_ts_id UUID;
  applied_ts_id UUID;
BEGIN
  SELECT id INTO legacy_id FROM subjects WHERE slug = 'combined-mathematics' LIMIT 1;
  SELECT id INTO pure_id FROM subjects WHERE slug = 'pure-mathematics' LIMIT 1;
  SELECT id INTO applied_id FROM subjects WHERE slug = 'applied-mathematics' LIMIT 1;

  IF legacy_id IS NOT NULL AND pure_id IS NOT NULL AND applied_id IS NOT NULL THEN
    -- Ensure pure & applied term_subjects exist for every term having legacy combined-mathematics
    FOR ts_row IN SELECT * FROM term_subjects WHERE subject_id = legacy_id LOOP
      INSERT INTO term_subjects (profile_id, term_id, subject_id)
      VALUES (ts_row.profile_id, ts_row.term_id, pure_id)
      ON CONFLICT (term_id, subject_id) DO NOTHING;

      INSERT INTO term_subjects (profile_id, term_id, subject_id)
      VALUES (ts_row.profile_id, ts_row.term_id, applied_id)
      ON CONFLICT (term_id, subject_id) DO NOTHING;

      SELECT id INTO pure_ts_id FROM term_subjects WHERE term_id = ts_row.term_id AND subject_id = pure_id LIMIT 1;
      SELECT id INTO applied_ts_id FROM term_subjects WHERE term_id = ts_row.term_id AND subject_id = applied_id LIMIT 1;

      -- Move applied chapters & practice categories to applied_ts_id
      UPDATE chapters
      SET term_subject_id = applied_ts_id, section_key = 'main'
      WHERE term_subject_id = ts_row.id AND section_key = 'applied-mathematics';

      INSERT INTO chapter_practice_categories (profile_id, term_subject_id, section_key, name, slug, sort_order)
      SELECT c.profile_id, applied_ts_id, 'main',
        CASE WHEN c.slug = 'mcq-practice' THEN 'Sir''s Practice Q' ELSE c.name END,
        CASE WHEN c.slug = 'mcq-practice' THEN 'sirs-practice-q' ELSE c.slug END,
        c.sort_order
      FROM chapter_practice_categories c
      WHERE c.term_subject_id = ts_row.id AND c.section_key = 'applied-mathematics'
      ON CONFLICT (term_subject_id, section_key, slug) DO NOTHING;

      -- Move remaining/pure chapters & practice categories to pure_ts_id
      UPDATE chapters
      SET term_subject_id = pure_ts_id, section_key = 'main'
      WHERE term_subject_id = ts_row.id AND section_key <> 'applied-mathematics';

      INSERT INTO chapter_practice_categories (profile_id, term_subject_id, section_key, name, slug, sort_order)
      SELECT c.profile_id, pure_ts_id, 'main',
        CASE WHEN c.slug = 'mcq-practice' THEN 'Sir''s Practice Q' ELSE c.name END,
        CASE WHEN c.slug = 'mcq-practice' THEN 'sirs-practice-q' ELSE c.slug END,
        c.sort_order
      FROM chapter_practice_categories c
      WHERE c.term_subject_id = ts_row.id AND c.section_key <> 'applied-mathematics'
      ON CONFLICT (term_subject_id, section_key, slug) DO NOTHING;
    END LOOP;

    -- Move tasks, timetable_sessions, study_sessions, exams, daily_study_entries from legacy to pure_id
    UPDATE tasks SET subject_id = pure_id WHERE subject_id = legacy_id;
    UPDATE timetable_sessions SET subject_id = pure_id WHERE subject_id = legacy_id;
    UPDATE study_sessions SET subject_id = pure_id WHERE subject_id = legacy_id;
    UPDATE exams SET subject_id = pure_id WHERE subject_id = legacy_id;

    -- Avoid duplicate conflict on daily_study_entries(daily_record_id, subject_id, category)
    DELETE FROM daily_study_entries d1
    WHERE d1.subject_id = legacy_id
      AND EXISTS (
        SELECT 1 FROM daily_study_entries d2
        WHERE d2.daily_record_id = d1.daily_record_id
          AND d2.subject_id = pure_id
          AND d2.category = d1.category
      );
    UPDATE daily_study_entries SET subject_id = pure_id WHERE subject_id = legacy_id;

    DELETE FROM term_subjects WHERE subject_id = legacy_id;
    DELETE FROM subjects WHERE id = legacy_id;
  END IF;

  -- Rename any existing MCQ Practice categories under Pure/Applied Maths
  IF pure_id IS NOT NULL AND applied_id IS NOT NULL THEN
    UPDATE chapter_practice_categories c
    SET name = 'Sir''s Practice Q', slug = 'sirs-practice-q'
    FROM term_subjects ts
    WHERE c.term_subject_id = ts.id
      AND ts.subject_id IN (pure_id, applied_id)
      AND c.slug = 'mcq-practice'
      AND NOT EXISTS (
        SELECT 1 FROM chapter_practice_categories c2
        WHERE c2.term_subject_id = c.term_subject_id
          AND c2.section_key = c.section_key
          AND c2.slug = 'sirs-practice-q'
      );
  END IF;
END $$;

-- Milestone 5: admin competition publishing and pause controls
-- No financial or settlement behavior is added here.

ALTER TYPE competition_status ADD VALUE IF NOT EXISTS 'paused';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'competitions'
          AND column_name = 'is_published'
    ) THEN
        ALTER TABLE competitions ADD COLUMN is_published BOOLEAN NOT NULL DEFAULT FALSE;
        ALTER TABLE competitions ADD COLUMN published_at TIMESTAMPTZ;
        ALTER TABLE competitions ADD COLUMN paused_from_status competition_status;

        UPDATE competitions
        SET is_published = TRUE,
            published_at = COALESCE(published_at, created_at)
        WHERE is_published = FALSE;
    END IF;
END $$;

ALTER TABLE competitions ADD COLUMN IF NOT EXISTS published_at TIMESTAMPTZ;
ALTER TABLE competitions ADD COLUMN IF NOT EXISTS paused_from_status competition_status;

CREATE INDEX IF NOT EXISTS idx_competitions_published
    ON competitions(is_published, status);

DROP POLICY IF EXISTS "Public can read published competitions" ON competitions;

CREATE POLICY "Public can read published competitions" ON competitions
    FOR SELECT USING (is_published = TRUE AND status::text NOT IN ('cancelled', 'paused'));

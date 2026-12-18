-- Pending production migration: requires explicit approval before applying.
--
-- Adds a durable test marker for QA/verification competitions so public
-- surfaces can exclude them without relying on competition titles.
--
-- The application already guards the known legacy QA record by its exact id
-- and the exact QA script description, so it can be deployed before this
-- migration. Once this migration is approved, future test competitions can be
-- marked with is_test = true and will be excluded automatically.

ALTER TABLE public.competitions
  ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN public.competitions.is_test IS
  'True only for explicitly labelled QA/test competitions. Test competitions must never appear in public listings, leaderboards, dashboards, or competition pages.';

-- Exact known legacy QA record. Do not match by title.
UPDATE public.competitions
  SET is_test = TRUE
  WHERE id = '20114ad8-e0f5-4365-b36f-fc4e9f936ad5';

CREATE INDEX IF NOT EXISTS idx_competitions_public_visibility
  ON public.competitions (is_published, is_test, status);

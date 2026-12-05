-- Local-only executable verification script for Milestone 1 draft squad persistence.
-- Run ONLY against a local Supabase/Postgres database after migrations + dev seed.
-- Do NOT run against hosted/production.
--
-- Usage (example, local DB): psql "$LOCAL_DB_URL" -v ON_ERROR_STOP=1 -f supabase/tests/draft_squad_persistence_checks.sql
-- Requires: migrations applied; dev seed applied; at least two auth users exist.

\echo 'Draft squad persistence checks (local only)'

-- These checks are templates because auth.uid() depends on JWT context in Supabase.
-- For full RLS verification use Supabase local with auth users and PostgREST/JWT contexts:
-- 1) As anon: SELECT from coins should return only active non-test rows when flag is false.
-- 2) As anon: call save_draft_squad/get_my_draft_squad should be denied (no execute grant).
-- 3) As user A: save valid 5-coin draft succeeds.
-- 4) As user A: reload/get_my_draft_squad returns same squad.
-- 5) As user B: cannot select/update user A squad/squad_coins (RLS) and RPC cannot target A's squad id.
-- 6) Invalid payloads fail atomically: 4/6 coins, duplicate coin/category, missing category, budget >700, missing/mismatched captain, inactive/unpriced coin, test coin when flag disabled.
-- 7) Repeated save updates same draft row (no duplicate draft squad).
-- 8) Concurrent saves: one succeeds or both succeed serially but unique draft constraint prevents duplicates.

-- Schema/static assertions that can run without JWT context:
DO $$
BEGIN
  ASSERT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'save_draft_squad'), 'save_draft_squad missing';
  ASSERT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'get_my_draft_squad'), 'get_my_draft_squad missing';
  ASSERT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='coins' AND policyname='Public can read active coins'), 'coin policy missing';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='squads' AND policyname='Users can create own squads'), 'unsafe squads insert policy still exists';
  ASSERT NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='squad_coins' AND cmd IN ('INSERT','UPDATE','DELETE','ALL') AND policyname <> 'Service role full access squad_coins'), 'unsafe squad_coins mutation policy still exists';
END $$;

\echo 'Static DB assertions passed (when run against migrated local DB).'

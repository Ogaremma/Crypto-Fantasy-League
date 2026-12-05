# Draft Squad Persistence (Milestone 1)

## Scope
- Real Supabase persistence for one **draft squad per authenticated user**.
- No competition entry, no payment/settlement, no wallet/contract changes.
- No hosted Supabase migration application/deploy in this milestone.

## What was implemented
- Migration (local repo only): `supabase/migrations/20241206000000_draft_squad_persistence.sql`
  - Adds `coins.is_test`. Public coin reads allow active non-test coins; active test coins are readable only when `public.draft_test_catalogue_enabled()` is true (flag defaults false, table is service-role-only).
  - Adds `public.app_runtime_flags` (RLS enabled; service-role policy only) with `draft_test_catalogue_enabled=false` default.
  - Removes direct client INSERT/UPDATE policies for `squads` and direct client mutation policies for `squad_coins` so saves cannot bypass server-side validation; authenticated users retain SELECT on their own rows.
  - Adds integrity constraints:
    - one draft squad per user (`UNIQUE (user_id) WHERE competition_id IS NULL`)
    - one captain row per squad (`UNIQUE (squad_id) WHERE is_captain = true`)
    - trigger ensuring `squads.captain_coin_id` matches exactly one captain `squad_coins` row and belongs to squad.
  - Adds atomic RPC `public.save_draft_squad(p_coin_ids uuid[5], p_captain_coin_id uuid, p_squad_id uuid default null)`:
    - requires authenticated user (`auth.uid()`)
    - verifies squad ownership when updating
    - blocks updates for locked/competition-attached squads
    - validates exactly 5 coins, one per category, all active/priced/eligible, total FP <= 700
    - validates captain is one of selected coins
    - atomically replaces squad coin rows + updates squad totals/captain/timestamp
  - Adds `public.get_my_draft_squad()` for consistent server-side draft load.

- App integration:
  - `backend/squad/data.ts` loads real coins + current user's draft squad (server-side). Uses public coin reads; optionally includes test coins only when `app_runtime_flags.draft_test_catalogue_enabled=true` (for local/dev testing).
  - `src/app/build-squad/*` server page + client form save via server action -> `save_draft_squad` RPC. No localStorage. Save is confirmed only by DB result.
  - `src/app/dashboard/page.tsx` loads real saved draft squad (auth required). Demo competition/wallet stats remain clearly labelled demo.
  - `src/app/competitions/*` shows real saved-squad readiness; competition data/entry/payment remain demo/unwired.

## Dev/test catalogue (local only)
- `supabase/seeds/20241206000000_dev_draft_catalogue.sql` inserts **fake** `is_test=true` coins (`dETH`, `dSOL`, etc.) and enables `draft_test_catalogue_enabled` locally.
- This file is **DEV/TEST ONLY**. Do not apply to production. It does not set production FP prices.

## Verification status / limits
- Static/app checks run locally: lint, tests, tsc, build (see commit/PR notes).
- DB integration/RLS/transaction tests were **not executed** in this environment because Docker daemon/Supabase CLI local runtime were unavailable (`docker info` could not connect to Docker engine; `supabase` CLI not found). Hosted Supabase must not be modified.
- When a local Supabase runtime is available, apply migrations locally and verify:
  1. valid 5-coin save persists and reloads after logout/login
  2. invalid save (wrong count/category/budget/captain/unknown coin) fails atomically
  3. user B cannot read/update user A draft squad/coins
  4. anon cannot read active test coins / cannot use save RPC

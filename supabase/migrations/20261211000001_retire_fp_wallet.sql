-- Retire the FP wallet and admin FP awards.
--
-- Teams now use a fixed 500-point salary budget for every player and every
-- competition (see 20261211000000_five_tier_team_structure.sql), so a personal
-- FP balance and admin-awarded FP no longer have any effect.
--
-- The functions that create wallets, grant the 700 FP starting balance, apply
-- ledger entries and award FP are removed so nothing can write new FP.
-- The fp_wallets and fp_ledger tables are kept, read-only, so historical
-- records are not destroyed. Dropping them is a separate, deliberate decision.

BEGIN;

DROP FUNCTION IF EXISTS public.admin_award_fp(UUID, UUID, INTEGER, TEXT, TEXT, JSONB);
DROP FUNCTION IF EXISTS public.get_my_fp_wallet();
DROP FUNCTION IF EXISTS public.apply_fp_ledger_entry(UUID, TEXT, INTEGER, TEXT, TEXT, UUID, UUID, JSONB);
DROP FUNCTION IF EXISTS public.ensure_fp_wallet(UUID);

COMMENT ON TABLE public.fp_wallets IS 'RETIRED: legacy FP balances. Teams use a fixed 500-point budget; nothing writes here.';
COMMENT ON TABLE public.fp_ledger IS 'RETIRED: legacy append-only FP history, kept for audit. Nothing writes here.';

COMMIT;

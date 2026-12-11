-- DEV/TEST ONLY - DO NOT APPLY TO PRODUCTION.
-- Purpose: provide a clearly fake 10-coin FP-priced catalogue for local Milestone 1 draft-squad testing.
-- This enables end-to-end local save/reload when app_runtime_flags.draft_test_catalogue_enabled = true.
-- It does NOT set production FP prices and does NOT activate production coins.

BEGIN;

-- Two fake coins per tier so a full five-tier team can be built and saved locally.
INSERT INTO public.coins (id, symbol, name, category, coingecko_id, fp_price, icon_url, is_active, is_test, tier, game_rank)
VALUES
  ('00000000-0000-0000-0000-000000000101', 'dETH',  'Dev Ethereum', 'L1',     'dev-ethereum',        125, NULL, true, true, 1, 1),
  ('00000000-0000-0000-0000-000000000102', 'dSOL',  'Dev Solana',   'L1',     'dev-solana',          116, NULL, true, true, 1, 9),
  ('00000000-0000-0000-0000-000000000201', 'dARB',  'Dev Arbitrum', 'L2',     'dev-arbitrum',        114, NULL, true, true, 2, 12),
  ('00000000-0000-0000-0000-000000000202', 'dOP',   'Dev Optimism', 'L2',     'dev-optimism',        106, NULL, true, true, 2, 19),
  ('00000000-0000-0000-0000-000000000301', 'dUNI',  'Dev Uniswap',  'DeFi',   'dev-uniswap',         104, NULL, true, true, 3, 23),
  ('00000000-0000-0000-0000-000000000302', 'dAAVE', 'Dev Aave',     'DeFi',   'dev-aave',             96, NULL, true, true, 3, 38),
  ('00000000-0000-0000-0000-000000000401', 'dSAND', 'Dev Sandbox',  'Gaming', 'dev-the-sandbox',      94, NULL, true, true, 4, 43),
  ('00000000-0000-0000-0000-000000000402', 'dAXS',  'Dev Axie',     'Gaming', 'dev-axie-infinity',    86, NULL, true, true, 4, 68),
  ('00000000-0000-0000-0000-000000000501', 'dONDO', 'Dev Ondo',     'RWA',    'dev-ondo-finance',     84, NULL, true, true, 5, 72),
  ('00000000-0000-0000-0000-000000000502', 'dRWA2', 'Dev RWA2',     'RWA',    'dev-rwa-placeholder',  76, NULL, true, true, 5, 99)
ON CONFLICT (id) DO UPDATE SET
  symbol = EXCLUDED.symbol,
  name = EXCLUDED.name,
  category = EXCLUDED.category,
  coingecko_id = EXCLUDED.coingecko_id,
  fp_price = EXCLUDED.fp_price,
  icon_url = EXCLUDED.icon_url,
  is_active = EXCLUDED.is_active,
  is_test = EXCLUDED.is_test,
  tier = EXCLUDED.tier,
  game_rank = EXCLUDED.game_rank;

INSERT INTO public.app_runtime_flags (key, bool_value, description)
VALUES ('draft_test_catalogue_enabled', true, 'DEV ONLY: expose is_test coins in draft squad builder for local testing')
ON CONFLICT (key) DO UPDATE SET bool_value = EXCLUDED.bool_value, description = EXCLUDED.description;

COMMIT;

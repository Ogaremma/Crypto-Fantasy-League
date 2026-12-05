-- DEV/TEST ONLY - DO NOT APPLY TO PRODUCTION.
-- Purpose: provide a clearly fake 10-coin FP-priced catalogue for local Milestone 1 draft-squad testing.
-- This enables end-to-end local save/reload when app_runtime_flags.draft_test_catalogue_enabled = true.
-- It does NOT set production FP prices and does NOT activate production coins.

BEGIN;

INSERT INTO public.coins (id, symbol, name, category, coingecko_id, fp_price, icon_url, is_active, is_test)
VALUES
  ('00000000-0000-0000-0000-000000000101', 'dETH',  'Dev Ethereum', 'L1',     'dev-ethereum',      200, NULL, true, true),
  ('00000000-0000-0000-0000-000000000102', 'dSOL',  'Dev Solana',   'L1',     'dev-solana',        180, NULL, true, true),
  ('00000000-0000-0000-0000-000000000201', 'dARB',  'Dev Arbitrum', 'L2',     'dev-arbitrum',      120, NULL, true, true),
  ('00000000-0000-0000-0000-000000000202', 'dOP',   'Dev Optimism', 'L2',     'dev-optimism',      110, NULL, true, true),
  ('00000000-0000-0000-0000-000000000301', 'dUNI',  'Dev Uniswap',  'DeFi',   'dev-uniswap',       140, NULL, true, true),
  ('00000000-0000-0000-0000-000000000302', 'dAAVE', 'Dev Aave',     'DeFi',   'dev-aave',          130, NULL, true, true),
  ('00000000-0000-0000-0000-000000000401', 'dSAND', 'Dev Sandbox',  'Gaming', 'dev-the-sandbox',   100, NULL, true, true),
  ('00000000-0000-0000-0000-000000000402', 'dAXS',  'Dev Axie',     'Gaming', 'dev-axie-infinity',  90, NULL, true, true),
  ('00000000-0000-0000-0000-000000000501', 'dONDO', 'Dev Ondo',     'RWA',    'dev-ondo-finance',  150, NULL, true, true),
  ('00000000-0000-0000-0000-000000000502', 'dRWA2', 'Dev RWA2',     'RWA',    'dev-rwa-placeholder',160, NULL, true, true)
ON CONFLICT (id) DO UPDATE SET
  symbol = EXCLUDED.symbol,
  name = EXCLUDED.name,
  category = EXCLUDED.category,
  coingecko_id = EXCLUDED.coingecko_id,
  fp_price = EXCLUDED.fp_price,
  icon_url = EXCLUDED.icon_url,
  is_active = EXCLUDED.is_active,
  is_test = EXCLUDED.is_test;

INSERT INTO public.app_runtime_flags (key, bool_value, description)
VALUES ('draft_test_catalogue_enabled', true, 'DEV ONLY: expose is_test coins in draft squad builder for local testing')
ON CONFLICT (key) DO UPDATE SET bool_value = EXCLUDED.bool_value, description = EXCLUDED.description;

COMMIT;

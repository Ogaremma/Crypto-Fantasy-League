-- Extend stablecoin detection to cover bridged/wrapped/lookalike variants (e.g. USDCx, yield-bearing USDC funds)
BEGIN;

CREATE OR REPLACE FUNCTION public.is_stablecoin_coin(
  p_symbol text,
  p_name text,
  p_provider_id text
) RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT (
    LOWER(p_provider_id) = ANY(ARRAY['tether','usd-coin','dai','first-digital-usd','ethena-usde','usds','frax','true-usd','paypal-usd','gusd','usdd','fdusd','pyusd','eurc','usdb','binance-usd','magic-internet-money','gho','paxos-standard','usdl','usdy','usd0','seur','xaut','dola','lqty-usd','liquity-usd','alchemix-usd','alusd','spice-usd','nusd','mimatic','mai','ageur','eurt','stasis-euro','reserve-rights','rsr','reserve','vgho','crvusa','crvusd','stabl-fi','stabl','mountain-protocol-usdm','usdm','standard-euro','sdt','eusd','tether-fiat-token','bridged-tether','bridged-usd-coin','axlusdc','usdc-e','usd-coin-pos-bridge','usdt-pos-bridge','usdt-polygon-bridge','usdc-polygon-bridge','usdc-base-bridge','usdcx','curve-fi-frax-usdc','wintermute-usdc-select','galaxy-usdc-quality','galaxy-usdc-quality-base'])
    OR UPPER(p_symbol) = ANY(ARRAY['USDT','USDC','DAI','FDUSD','USDE','USDS','FRAX','TUSD','PYUSD','GUSD','USDD','EURC','USDB','BUSD','SUSD','LUSD','USDP','USDL','USDY','USD0','GHO','MIM','SEUR','EURS','XAUT','DOLA','USD','ALUSD','MAI','AGEUR','EURT','EURS','RSR','CRVUSD','USDM','EUSD','USDC.E','USDT.E','AXLUSDC','WUSDC','WUSDT','MUSD','ZUSD','OUSD','VUSD','KUSD','BUSD.E'])
    OR UPPER(p_symbol) LIKE '%USDC%'
    OR UPPER(p_symbol) LIKE '%USDT%'
    OR LOWER(p_provider_id) LIKE '%usdc%'
    OR LOWER(p_provider_id) LIKE '%usdt%'
    OR p_name ILIKE '%stablecoin%'
    OR p_name ILIKE '%usd coin%'
    OR p_name ILIKE '%tether%'
    OR p_name ILIKE '%euro coin%'
    OR p_name ILIKE '%dollar-pegged%'
    OR p_name ILIKE '%usdc%'
    OR p_name ILIKE '%usdt%'
  );
$$;

-- Deactivate any existing rows that match the extended detector
UPDATE public.coins
SET is_active = FALSE,
    eligibility_status = 'ineligible',
    eligibility_reason = 'Stablecoins are excluded from fantasy characters'
WHERE public.is_stablecoin_coin(symbol, name, coingecko_id);

REVOKE EXECUTE ON FUNCTION public.is_stablecoin_coin(text, text, text) FROM PUBLIC;

COMMIT;

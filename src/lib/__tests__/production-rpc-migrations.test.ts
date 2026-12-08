import fs from 'fs';
import path from 'path';

describe('production RPC fix migrations (20241214 + 20241215)', () => {
  const m14 = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20241214000000_fix_production_bugs.sql'),
    'utf8'
  );
  const m15 = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20241215000000_fix_join_response_semantics.sql'),
    'utf8'
  );
  const m16 = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20241216000000_extend_stablecoin_detection.sql'),
    'utf8'
  );

  it('drops the ambiguous 3-argument claim_market_job overload', () => {
    expect(m14).toContain('DROP FUNCTION IF EXISTS public.claim_market_job(text, text, uuid)');
  });

  it('defines the stablecoin database guard', () => {
    expect(m14).toContain('CREATE OR REPLACE FUNCTION public.is_stablecoin_coin');
    expect(m14).toContain('Stablecoins are not allowed in fantasy squads');
  });

  it('guards both save_draft_squad and join_competition against stablecoins', () => {
    const guardCount = (m14.match(/Stablecoins are not allowed in fantasy squads/g) || []).length;
    expect(guardCount).toBeGreaterThanOrEqual(2);
    expect(m15).toContain('Stablecoins are not allowed in fantasy squads');
  });

  it('fixes join_competition to read app_config.value_json (not value)', () => {
    expect(m14).toContain('(value_json)::int FROM public.app_config');
    expect(m15).toContain('(value_json)::int FROM public.app_config');
    expect(m14).not.toContain('value::int FROM public.app_config');
    expect(m15).not.toContain('value::int FROM public.app_config');
  });

  it('keeps financiallyConfirmed false until on-chain payment verification exists', () => {
    expect(m15).toContain("'financiallyConfirmed', false");
    expect(m15).not.toContain("v_existing_entry.status = 'confirmed'");
  });

  it('revokes public execute on the stablecoin helper', () => {
    expect(m15).toContain('REVOKE EXECUTE ON FUNCTION public.is_stablecoin_coin(text, text, text) FROM PUBLIC');
  });

  it('deactivates any existing stablecoin rows in the coins table', () => {
    expect(m14).toContain('UPDATE public.coins');
    expect(m14).toContain('is_stablecoin_coin(symbol, name, coingecko_id)');
  });

  it('extends database stablecoin detection to bridged/wrapped/lookalike variants', () => {
    expect(m16).toContain('CREATE OR REPLACE FUNCTION public.is_stablecoin_coin');
    expect(m16).toContain("UPPER(p_symbol) LIKE '%USDC%'");
    expect(m16).toContain("UPPER(p_symbol) LIKE '%USDT%'");
    expect(m16).toContain("LOWER(p_provider_id) LIKE '%usdc%'");
    expect(m16).toContain("p_name ILIKE '%usdc%'");
    expect(m16).toContain('UPDATE public.coins');
    expect(m16).toContain('REVOKE EXECUTE ON FUNCTION public.is_stablecoin_coin(text, text, text) FROM PUBLIC');
  });

  it('still blocks paid entries until payment verification exists', () => {
    expect(m14).toContain('Paid USDC entry is disabled until payment verification is implemented');
    expect(m15).toContain('Paid USDC entry is disabled until payment verification is implemented');
  });
});

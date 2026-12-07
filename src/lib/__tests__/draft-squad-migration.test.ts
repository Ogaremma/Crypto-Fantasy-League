import fs from 'fs';
import path from 'path';

describe('draft squad persistence migration guardrails (historical + v2)', () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20241206000000_draft_squad_persistence.sql'),
    'utf8'
  );
  const v2 = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20241207000000_flexible_squads_scoring_wallet.sql'),
    'utf8'
  );

  it('defines dev/test catalogue flag and coin test marker', () => {
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE');
    expect(sql).toContain("'draft_test_catalogue_enabled'");
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS public.app_runtime_flags');
  });

  it('enforces draft ownership/integrity constraints', () => {
    expect(sql).toContain('squads_one_draft_per_user_idx');
    expect(sql).toContain('squad_coins_one_captain_per_squad_idx');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.enforce_squad_captain_consistency()');
  });

  it('v1 had atomic save RPC and v2 keeps server-side validation with flexible squads', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.save_draft_squad');
    expect(sql).toContain('auth.uid()');
    expect(sql).toContain('SECURITY DEFINER');
    expect(v2.toLowerCase()).toContain('create or replace function public.save_draft_squad');
    expect(v2).toContain('Duplicate coins are not allowed');
    expect(v2).toContain('Squad size must be between');
    expect(v2).toContain('Squad exceeds FP budget');
    expect(v2).toContain('Captain must be one of the selected coins');
  });

  it('limits public coin reads to active coins and gates test catalogue behind flag', () => {
    expect(sql).toContain('CREATE POLICY "Public can read active coins"');
    expect(sql).toContain('is_test = FALSE');
    expect(sql).toContain('draft_test_catalogue_enabled()');
  });

  it('does not allow direct client squad/squad_coin mutation policies', () => {
    expect(sql).toContain('DROP POLICY IF EXISTS "Users can create own squads" ON public.squads;');
    expect(sql).toContain('DROP POLICY IF EXISTS "Users can update own squads before registration closes" ON public.squads;');
    expect(sql).not.toContain('CREATE POLICY "Users can insert own draft squad coins"');
    expect(v2).toContain('revoke all on function public.save_draft_squad');
  });

  it('v2 adds scoring/wallet primitives', () => {
    expect(v2).toContain('create table if not exists public.competition_scores');
    expect(v2).toContain('create table if not exists public.points_wallets');
    expect(v2).toContain('create table if not exists public.points_ledger');
    expect(v2.toLowerCase()).toContain('apply_points_ledger_entry');
    expect(v2).toContain('idempotency_key text not null unique');
  });
});

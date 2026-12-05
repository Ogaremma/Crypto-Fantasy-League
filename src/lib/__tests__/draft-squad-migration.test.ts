import fs from 'fs';
import path from 'path';

describe('draft squad persistence migration guardrails', () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations/20241206000000_draft_squad_persistence.sql'),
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
    expect(sql).toContain('CREATE TRIGGER enforce_squad_captain_consistency');
  });

  it('includes atomic save RPC with server-side validation', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION public.save_draft_squad');
    expect(sql).toContain('auth.uid()');
    expect(sql).toContain('Squad must contain exactly 5 coins');
    expect(sql).toContain('Squad must include exactly one coin from each category');
    expect(sql).toContain('Squad exceeds 700 FP budget');
    expect(sql).toContain('SECURITY DEFINER');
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
    expect(sql).not.toContain('CREATE POLICY "Users can update own draft squad coins"');
  });
});

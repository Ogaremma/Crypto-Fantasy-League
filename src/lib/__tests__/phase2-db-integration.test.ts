import fs from 'fs';
import path from 'path';
import { validateSquad, SQUAD_MAX_SIZE } from '../squad-validation';
import { resolveScoringFormulaVersion, scoreSquad, SCORING_FORMULA_VERSION } from '../scoring';
import { redactBlindDraftEntries } from '../competitions/lifecycle';
import type { Coin } from '@/types';

const UUID_USER1 = '22222222-2222-4222-8222-222222222222';
const UUID_USER2 = '33333333-3333-4333-8333-333333333333';

const m1 = fs.readFileSync(
  path.join(process.cwd(), 'supabase/migrations/20261208000000_consolidated_game_engine.sql'),
  'utf8'
);
const m2 = fs.readFileSync(
  path.join(process.cwd(), 'supabase/migrations/20261208000001_phase2_db_integration.sql'),
  'utf8'
);
const m3 = fs.readFileSync(
  path.join(process.cwd(), 'supabase/migrations/20261211000000_five_tier_team_structure.sql'),
  'utf8'
);

describe('Phase 2 DB Integration — 14 Required Scenarios', () => {
  it('7. Starter/substitute persistence is wired across schema, save_draft_squad, get_my_draft_squad, and join_competition', () => {
    expect(m1).toContain("ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'starter'");
    expect(m2).toContain('p_substitute_coin_ids UUID[] DEFAULT ARRAY[]::UUID[]');
    expect(m2).toContain("CASE WHEN c.id = ANY(v_sub_ids) THEN 'substitute' ELSE 'starter' END");
    expect(m2).toContain("'role', sc.role");
    expect(m2).toContain('INSERT INTO public.squad_coins (squad_id, coin_id, category, fp_price_snapshot, is_captain, role)');
  });

  it('8. Captain validation enforces captain-must-be-starter in DB constraint, RPCs, and TS', () => {
    expect(m1).toContain("CHECK (NOT (is_captain = true AND role = 'substitute'))");
    expect(m2).toContain("IF p_captain_coin_id = ANY(v_sub_ids) THEN");
    expect(m2).toContain("RAISE EXCEPTION 'Captain must be a starting character, not a substitute'");
    expect(m2).toContain("IF v_coin.is_captain = true AND v_coin.role <> 'starter' THEN");

    // Five-tier teams have no substitutes; the captain just has to be in the team.
    expect(m3).toContain("RAISE EXCEPTION 'Captain must be one of the selected coins'");
    const coins: Coin[] = [
      { id: 'c1', symbol: 'BTC', name: 'Bitcoin', category: 'L1', coingeckoId: 'bitcoin', fpPrice: 125, isActive: true, tier: 1 },
      { id: 'c2', symbol: 'ETH', name: 'Ethereum', category: 'L1', coingeckoId: 'ethereum', fpPrice: 124, isActive: true, tier: 1 },
    ];
    const invalid = validateSquad({
      selectedCoinIds: ['c1'],
      captainCoinId: 'c2',
      availableCoins: coins,
    });
    expect(invalid.isValid).toBe(false);
    expect(invalid.errors.some((e) => e.code === 'INVALID_CAPTAIN')).toBe(true);
  });

  it('9. Exactly-five-coin team size is enforced in SQL and TS (supersedes the 20-character limit)', () => {
    expect(SQUAD_MAX_SIZE).toBe(5);
    expect(m2).toContain("LEAST(20, coalesce((SELECT (value_json)::int FROM public.app_config WHERE key = 'squad_max_size'), 20))");
    expect(m3).toContain("IF v_count <> 5 THEN");
    expect(m3).toContain("('squad_max_size', '5'::jsonb");

    const coins21: Coin[] = Array.from({ length: 21 }, (_, i) => ({
      id: `c${i + 1}`,
      symbol: `T${i + 1}`,
      name: `Token ${i + 1}`,
      category: 'L1',
      coingeckoId: `t-${i + 1}`,
      fpPrice: 10,
      isActive: true,
    }));
    const res = validateSquad({
      selectedCoinIds: coins21.map((c) => c.id),
      captainCoinId: 'c1',
      availableCoins: coins21,
    });
    expect(res.isValid).toBe(false);
    expect(res.errors.some((e) => e.code === 'SQUAD_TOO_LARGE')).toBe(true);
  });

  it('11. Competition lock immutability prevents editing locked squads', () => {
    expect(m2).toContain("IF v_squad.competition_id IS NOT NULL OR v_squad.is_snapshot THEN");
    expect(m2).toContain("RAISE EXCEPTION 'Only draft squads can be saved by this endpoint'");
    expect(m3).toContain("RAISE EXCEPTION 'Only draft squads can be saved by this endpoint'");
  });

  it('12. Blind draft privacy hides opponent selections before lock and reveals after lock', () => {
    const startIso = '2026-12-20T00:00:00Z';
    const beforeLock = Date.parse('2026-12-15T00:00:00Z');
    const afterLock = Date.parse('2026-12-20T01:00:00Z');

    const entries = [
      { user_id: UUID_USER1, squad_id: 'sq-1', squad_name: 'Mine' },
      { user_id: UUID_USER2, squad_id: 'sq-2', squad_name: 'Opponent Secret' },
    ];

    const hidden = redactBlindDraftEntries(entries, {
      competitionStatus: 'registration_open',
      competitionStartsAt: startIso,
      viewerUserId: UUID_USER1,
      nowMs: beforeLock,
    });
    expect(hidden[0].selectionHidden).toBe(false);
    expect(hidden[0].squad_name).toBe('Mine');
    expect(hidden[1].selectionHidden).toBe(true);
    expect(hidden[1].squad_id).toBeNull();
    expect(hidden[1].squad_name).toBeNull();

    const revealed = redactBlindDraftEntries(entries, {
      competitionStatus: 'in_progress',
      competitionStartsAt: startIso,
      viewerUserId: UUID_USER1,
      nowMs: afterLock,
    });
    expect(revealed[1].selectionHidden).toBe(false);
    expect(revealed[1].squad_name).toBe('Opponent Secret');
  });

  it('13. Competition snapshot integrity & configurable winsorized_mean_v2 scoring (pct_change_v1 active default)', () => {
    expect(SCORING_FORMULA_VERSION).toBe('pct_change_v1');
    expect(resolveScoringFormulaVersion(null)).toBe('pct_change_v1');
    expect(resolveScoringFormulaVersion('pct_change_v1')).toBe('pct_change_v1');
    expect(resolveScoringFormulaVersion('winsorized_mean_v2')).toBe('winsorized_mean_v2');

    // Paid entries remain disabled in join_competition
    expect(m2).toContain("Paid USDC entry is disabled until payment verification is implemented");
    expect(m2).toContain("'financiallyConfirmed', false");

    // Verify winsorized_mean_v2 caps outliers at +100% / -50%, weights captain 2x, and scores substitutes 0
    const snapshots = [
      { coinId: 'a', priceUsd: 100, capturedAt: '2026-12-01T00:00:00Z', source: 'test', snapshotType: 'opening' as const },
      { coinId: 'a', priceUsd: 500, capturedAt: '2026-12-08T00:00:00Z', source: 'test', snapshotType: 'closing' as const }, // +400% -> capped +100%
      { coinId: 'b', priceUsd: 100, capturedAt: '2026-12-01T00:00:00Z', source: 'test', snapshotType: 'opening' as const },
      { coinId: 'b', priceUsd: 110, capturedAt: '2026-12-08T00:00:00Z', source: 'test', snapshotType: 'closing' as const }, // +10%
      { coinId: 'sub', priceUsd: 100, capturedAt: '2026-12-01T00:00:00Z', source: 'test', snapshotType: 'opening' as const },
      { coinId: 'sub', priceUsd: 300, capturedAt: '2026-12-08T00:00:00Z', source: 'test', snapshotType: 'closing' as const }, // sub => 0
    ];
    const coins = [
      { coinId: 'a', isCaptain: true, role: 'starter' as const },
      { coinId: 'b', isCaptain: false, role: 'starter' as const },
      { coinId: 'sub', isCaptain: false, role: 'substitute' as const },
    ];

    const v1 = scoreSquad({ coins, snapshots }); // default pct_change_v1: 400*2 + 10*1 + 0 = 810
    expect(v1.scoringVersion).toBe('pct_change_v1');
    expect(v1.totalPoints).toBe(810);

    const v2 = scoreSquad({ coins, snapshots, scoringVersion: 'winsorized_mean_v2' }); // (100*2 + 10*1) / (2+1) = 70
    expect(v2.scoringVersion).toBe('winsorized_mean_v2');
    expect(v2.totalPoints).toBe(70);
    expect(v2.breakdown.find((b) => b.coinId === 'sub')?.points).toBe(0);
  });

  it('14. Existing user data preservation (forward-only, non-destructive migrations)', () => {
    for (const sql of [m1, m2]) {
      expect(sql).not.toMatch(/DROP\s+TABLE/i);
      expect(sql).not.toMatch(/TRUNCATE\s+/i);
      expect(sql).not.toMatch(/DELETE\s+FROM\s+public\.(profiles|squads|entries|competitions|points_wallets|points_ledger)/i);
    }
    // Existing competitions preserve pct_change_v1 default
    expect(m2).toContain("ADD COLUMN IF NOT EXISTS scoring_version TEXT NOT NULL DEFAULT 'pct_change_v1'");
  });

  it('15. Phase 3A SQL safety corrections (M1 ROW_COUNT integer, M2 get_my_fp_wallet userId, trigger search_path, app_config DO NOTHING)', () => {
    // M1 ensure_fp_wallet uses INTEGER for ROW_COUNT (not BOOLEAN)
    expect(m1).toContain('v_inserted INTEGER := 0;');
    expect(m1).toContain('GET DIAGNOSTICS v_inserted = ROW_COUNT;');
    expect(m1).toContain('IF v_inserted > 0 THEN');
    expect(m1).not.toContain('v_inserted BOOLEAN');

    // M1 preserves existing admin overrides in app_config
    expect(m1).toContain('ON CONFLICT (key) DO NOTHING;');
    expect(m1).not.toContain('ON CONFLICT (key) DO UPDATE');

    // M2 get_my_fp_wallet includes userId on each ledger entry object
    expect(m2).toContain("'userId', l.user_id,");

    // prevent_fp_ledger_mutation sets explicit search_path = public in both M1 and M2
    expect(m1).toMatch(/FUNCTION public\.prevent_fp_ledger_mutation\(\)[\s\S]*?SET search_path = public/);
    expect(m2).toMatch(/FUNCTION public\.prevent_fp_ledger_mutation\(\)[\s\S]*?SET search_path = public/);
  });
});

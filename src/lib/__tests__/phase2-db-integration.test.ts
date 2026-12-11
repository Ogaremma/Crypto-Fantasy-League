import fs from 'fs';
import path from 'path';
import {
  appendFpLedgerEntry,
  createStartingFpGrantEntry,
  evaluateSquadBudgetEnforcement,
  verifyFpLedgerIntegrity,
} from '../fp-ledger';
import { authorizeFpReward } from '../admin-auth';
import { validateSquad, SQUAD_MAX_SIZE } from '../squad-validation';
import { resolveScoringFormulaVersion, scoreSquad, SCORING_FORMULA_VERSION } from '../scoring';
import { redactBlindDraftEntries } from '../competitions/lifecycle';
import type { Coin } from '@/types';

const UUID_ADMIN = '11111111-1111-4111-8111-111111111111';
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
  it('1. First-time 700 FP wallet creation (migration + ledger)', () => {
    expect(m2).toContain('v_inserted INTEGER := 0');
    expect(m2).toContain('GET DIAGNOSTICS v_inserted = ROW_COUNT');
    expect(m2).toContain('IF v_inserted > 0 THEN');
    expect(m2).toContain("VALUES (p_user_id, 700)");
    expect(m2).toContain("'starting_grant'");
    expect(m2).toContain("'fp_starting_grant:' || p_user_id::text");

    const grant = createStartingFpGrantEntry({ id: 'g1', userId: UUID_USER1 });
    expect(grant.delta).toBe(700);
    expect(grant.balanceAfter).toBe(700);
    expect(verifyFpLedgerIntegrity([grant]).valid).toBe(true);
  });

  it('2. Duplicate wallet initialization is idempotent and race-safe', () => {
    expect(m2).toContain("pg_advisory_xact_lock(hashtext('fp_wallet:' || p_user_id::text))");
    expect(m2).toContain('ON CONFLICT (user_id) DO NOTHING');
    expect(m2).toContain('ON CONFLICT (idempotency_key) DO NOTHING');

    const grant = createStartingFpGrantEntry({ id: 'g1', userId: UUID_USER1 });
    const replay = appendFpLedgerEntry([grant], {
      id: 'g2',
      userId: UUID_USER1,
      entryType: 'starting_grant',
      delta: 700,
      reason: 'Duplicate starting grant attempt',
      idempotencyKey: grant.idempotencyKey,
    });
    expect(replay.replayed).toBe(true);
    expect(replay.entries).toHaveLength(1);
    expect(replay.entry.balanceAfter).toBe(700);
  });

  it('3. FP spending records negative ledger entry and blocks negative balances', () => {
    expect(m2).toContain('fp_wallets_balance_non_negative_chk CHECK (balance >= 0)');
    expect(m2).toContain('fp_ledger_balance_after_non_negative_chk CHECK (balance_after >= 0)');
    expect(m2).toContain("IF v_balance < 0 THEN");
    expect(m2).toContain("RAISE EXCEPTION 'Insufficient FP balance");

    const start = createStartingFpGrantEntry({ id: 'g1', userId: UUID_USER1 });
    const spent = appendFpLedgerEntry([start], {
      id: 's1',
      userId: UUID_USER1,
      entryType: 'spent',
      delta: -240,
      reason: 'Squad allocation spend',
      idempotencyKey: 'spend:btc:1',
    });
    expect(spent.entry.balanceAfter).toBe(460);
    expect(verifyFpLedgerIntegrity(spent.entries).valid).toBe(true);
  });

  it('4. FP rewards record administrator ID, recipient ID, amount, reason, and timestamp', () => {
    expect(m2).toContain('CREATE OR REPLACE FUNCTION public.admin_award_fp');
    expect(m2).toContain("'administratorId', p_administrator_id");
    expect(m2).toContain("'recipientId', p_recipient_id");
    expect(m2).toContain("'awardedAt', timezone('utc', now())");

    const auth = authorizeFpReward({
      actorId: UUID_ADMIN,
      actorRole: 'admin',
      recipientId: UUID_USER1,
      amountFp: 5000,
      reason: 'Weekly league prize bonus',
      timestamp: '2026-12-08T15:00:00Z',
    });
    expect(auth.allowed).toBe(true);
    if (auth.allowed) {
      expect(auth.record.administratorId).toBe(UUID_ADMIN);
      expect(auth.record.recipientId).toBe(UUID_USER1);
      expect(auth.record.amountFp).toBe(5000);
      expect(auth.record.reason).toBe('Weekly league prize bonus');
      expect(auth.record.timestamp).toBe('2026-12-08T15:00:00Z');
    }
  });

  it('5. Concurrent FP transactions use deterministic advisory locks, row FOR UPDATE, and idempotency', () => {
    expect(m2).toContain("PERFORM pg_advisory_xact_lock(hashtext('fp_wallet:' || p_user_id::text));");
    expect(m2).toContain("PERFORM pg_advisory_xact_lock(hashtext('fp_idemp:' || trim(p_idempotency_key)));");
    expect(m2).toContain('SELECT * INTO v_wallet FROM public.fp_wallets WHERE user_id = p_user_id FOR UPDATE;');
    expect(m2).toContain('SELECT * INTO v_existing FROM public.fp_ledger WHERE idempotency_key = trim(p_idempotency_key);');
  });

  it('6. Unauthorized FP rewards (ordinary users & self-awards) are blocked in SQL and TS', () => {
    expect(m2).toContain("IF v_caller_role <> 'service_role' THEN");
    expect(m2).toContain("IF p_administrator_id = p_recipient_id THEN");
    expect(m2).toContain("IF v_admin_role IS NULL OR v_admin_role NOT IN ('admin', 'super_admin') THEN");
    expect(m2).toContain('REVOKE ALL ON FUNCTION public.admin_award_fp(UUID, UUID, INTEGER, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;');
    expect(m2).toContain('REVOKE ALL ON FUNCTION public.apply_fp_ledger_entry(UUID, TEXT, INTEGER, TEXT, TEXT, UUID, UUID, JSONB) FROM PUBLIC, anon, authenticated;');

    // Ordinary user blocked
    expect(
      authorizeFpReward({
        actorId: UUID_USER1,
        actorRole: 'user',
        recipientId: UUID_USER2,
        amountFp: 100,
        reason: 'Trying to award as user',
      }).allowed
    ).toBe(false);

    // Admin self-award blocked
    expect(
      authorizeFpReward({
        actorId: UUID_ADMIN,
        actorRole: 'admin',
        recipientId: UUID_ADMIN,
        amountFp: 100,
        reason: 'Self award attempt',
      }).allowed
    ).toBe(false);
  });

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

  it('10. Over-budget squad rejection is enforced against user FP wallet balance', () => {
    expect(m2).toContain("RAISE EXCEPTION 'Squad exceeds FP budget (% > %)'");
    expect(m2).toContain("RAISE EXCEPTION 'Draft squad exceeds available FP budget (% > %); adjust your squad before entering'");

    const status = evaluateSquadBudgetEnforcement({
      squadTotalFp: 720,
      availableFp: 700,
      isLockedEntry: false,
    });
    expect(status.isOverBudget).toBe(true);
    expect(status.canPurchaseAdditional).toBe(false);
    expect(status.canEnterNextCompetition).toBe(false);
  });

  it('11. Competition lock immutability prevents editing locked squads', () => {
    expect(m2).toContain("IF v_squad.competition_id IS NOT NULL OR v_squad.is_snapshot THEN");
    expect(m2).toContain("RAISE EXCEPTION 'Only draft squads can be saved by this endpoint'");

    const locked = evaluateSquadBudgetEnforcement({
      squadTotalFp: 750,
      availableFp: 500,
      isLockedEntry: true,
    });
    expect(locked.lockedEntryUnaffected).toBe(true);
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

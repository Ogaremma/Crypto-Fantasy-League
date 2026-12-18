import fs from 'node:fs';
import path from 'node:path';

const migrationsDir = path.join(process.cwd(), 'supabase', 'migrations');
const read = (p: string) => fs.readFileSync(p, 'utf8');

const RELEASE_MIGRATIONS_IN_ORDER = [
  '20261209000002_base_sepolia_custodial_usdc.sql',
  '20261209000003_competition_test_flag.sql',
  '20261210000004_full_platform_features.sql',
  '20261211000005_prize_credit_and_winner_modes.sql',
  '20261211000006_chain_tx_signing_intents.sql',
  '20261212000007_chain_tx_worker_phase3.sql',
  '20261212000008_harmonize_five_tier_and_platform.sql',
  '20261213000009_ranked_approval_snapshots.sql',
  '20261213000010_treasury_broadcast.sql',
  '20261213000011_confirm_paid_entry.sql',
  '20261214000012_turnkey_wallet_metadata.sql',
];

describe('Base Sepolia migration dependency/order guardrails', () => {
  test('applied release migration set includes the exact dependency-order files', () => {
    const active = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
    expect(active.filter((f) => RELEASE_MIGRATIONS_IN_ORDER.includes(f))).toEqual(RELEASE_MIGRATIONS_IN_ORDER);
  });

  test('PR #14 recorded migrations exist before pending can be applied on baseline DBs', () => {
    const active = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql'));
    expect(active).toEqual(expect.arrayContaining([
      '20261209000001_founding_super_admin_protection.sql',
      '20261211000000_five_tier_team_structure.sql',
      '20261211000001_retire_fp_wallet.sql',
    ]));
  });

  test('M8 depends on PR #14 five-tier assertion and harmonizes join_competition', () => {
    const pr14 = read(path.join(migrationsDir, '20261211000000_five_tier_team_structure.sql'));
    const m8 = read(path.join(migrationsDir, '20261212000008_harmonize_five_tier_and_platform.sql'));
    expect(pr14).toContain('assert_five_tier_team');
    expect(m8).toContain('assert_five_tier_team');
    expect(m8).toContain('draftReset');
    expect(m8).toContain('notifications');
  });

  test('known intermediate hazard: M4 references ensure_fp_wallet dropped by PR #14 and M8 removes call', () => {
    const retire = read(path.join(migrationsDir, '20261211000001_retire_fp_wallet.sql'));
    const m4 = read(path.join(migrationsDir, '20261210000004_full_platform_features.sql'));
    const m8 = read(path.join(migrationsDir, '20261212000008_harmonize_five_tier_and_platform.sql'));
    expect(retire).toContain('DROP FUNCTION IF EXISTS public.ensure_fp_wallet');
    expect(m4).toContain('ensure_fp_wallet(');
    expect(m8).not.toContain('ensure_fp_wallet(');
  });

  test('M9 is explicitly non-idempotent and must be clean-applied once', () => {
    const m9 = read(path.join(migrationsDir, '20261213000009_ranked_approval_snapshots.sql'));
    expect(m9).toContain('RENAME TO write_ranked_approval_rows');
    expect(m9).not.toContain('CREATE TABLE IF NOT EXISTS public.competition_approval_batches');
    expect(m9).toContain('CREATE TABLE public.competition_approval_batches');
  });

  test('non-transactional pending migrations are explicitly known', () => {
    const noTx = RELEASE_MIGRATIONS_IN_ORDER.filter((f) => {
      const sql = read(path.join(migrationsDir, f));
      return !(/^\s*BEGIN;/m.test(sql) && /COMMIT;\s*$/m.test(sql));
    });
    expect(noTx).toEqual([
      '20261209000003_competition_test_flag.sql',
      '20261213000011_confirm_paid_entry.sql',
    ]);
  });

  test('fresh-db migration order script includes turnkey metadata migration', () => {
    const script = read(path.join(process.cwd(), 'scripts', 'recovery-fresh-db-migration-order.mjs'));
    for (const f of RELEASE_MIGRATIONS_IN_ORDER) expect(script).toContain(f);
  });

  test('pending SQL contains no private key/seed column definitions', () => {
    for (const f of RELEASE_MIGRATIONS_IN_ORDER) {
      const body = read(path.join(migrationsDir, f)).replace(/--.*$/gm, '').replace(/'[^']*'/g, "''");
      expect(body).not.toMatch(/\b(private_key|seed_phrase|mnemonic|xprv|tprv)\b\s+(TEXT|BYTEA|JSONB?|VARCHAR|CHAR)/i);
      expect(body).not.toMatch(/ADD\s+COLUMN\s+[^;]*\b(private_key|seed_phrase|mnemonic|xprv|tprv)\b/i);
    }
  });
});

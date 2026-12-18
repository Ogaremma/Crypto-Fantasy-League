#!/usr/bin/env node
/**
 * Base Sepolia migration review & static dry-run validator (READ-ONLY).
 * Audits PR #14 recorded migrations + pending 20261209000002..20261214000012 ordering/dependencies.
 * NEVER applies migrations or connects to production Supabase.
 */
import fs from 'node:fs';
import path from 'node:path';

const MIGRATIONS_DIR = path.join(process.cwd(), 'supabase', 'migrations');
const PENDING_DIR = path.join(process.cwd(), 'supabase', 'migrations_pending');
const USDC_MIGRATION = path.join(PENDING_DIR, '20261209000002_base_sepolia_custodial_usdc.sql');
const PR14_REQUIRED = ['20261211000000_five_tier_team_structure.sql', '20261211000001_retire_fp_wallet.sql'];
const PENDING_IN_ORDER = [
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

let failures = 0;
let warnings = 0;
const check = (ok, label, detail) => { if (!ok) failures++; console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label} - ${detail}`); };
const warn = (label, detail) => { warnings++; console.log(`[WARN] ${label} - ${detail}`); };
const read = (f) => fs.readFileSync(f, 'utf8');

function main() {
  console.log('=== Migration Review & Static Dry-Run: Base Sepolia release set ===');
  const active = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const pending = fs.readdirSync(PENDING_DIR).filter((f) => f.endsWith('.sql')).sort();
  check(JSON.stringify(pending) === JSON.stringify(PENDING_IN_ORDER), 'Pending migration filename set/order', pending.join(', '));
  check(PR14_REQUIRED.every((f) => active.includes(f)), 'PR #14 recorded migrations present', PR14_REQUIRED.join(', '));
  check(active.includes('20261209000001_founding_super_admin_protection.sql'), 'Known production baseline present', '20261209000001_founding_super_admin_protection.sql');
  warn('PR #14 ordering dependency', 'If target DB has baseline through 20261209000001 only, apply PR#14 first, then pending 002..012 in order. Never apply pending-only.');
  for (const f of PENDING_IN_ORDER) check(fs.existsSync(path.join(PENDING_DIR, f)), `Pending file exists: ${f}`, path.join('supabase/migrations_pending', f));

  const usdc = read(USDC_MIGRATION);
  check(/^\s*BEGIN;/m.test(usdc) && /COMMIT;\s*$/m.test(usdc), 'USDC migration transactional wrapper', 'BEGIN/COMMIT present');
  const noTx = PENDING_IN_ORDER.filter((f) => { const sql = read(path.join(PENDING_DIR, f)); return !(/^\s*BEGIN;/m.test(sql) && /COMMIT;\s*$/m.test(sql)); });
  warn('Non-transactional pending migrations', noTx.length ? noTx.join(', ') : 'none');

  const destructive = usdc.match(/\b(DROP TABLE|TRUNCATE TABLE|DELETE FROM|ALTER TABLE\s+public\.(profiles|competitions|squads|fp_wallets|points_wallets))\b/gi);
  check(!destructive, 'USDC migration strictly additive to listed existing tables', destructive ? `Found: ${destructive.join(', ')}` : 'No destructive DDL on listed existing tables');
  const expectedTables = ['usdc_accounts','usdc_journal_entries','usdc_ledger_lines','usdc_deposit_events','usdc_chain_cursors','usdc_withdrawals','usdc_deposit_addresses','escrow_transactions','competition_settlements','competition_prize_claims'];
  check(expectedTables.every((t) => new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${t}\\b`).test(usdc)), 'All 10 USDC/Escrow tables present', '10/10');
  check(expectedTables.every((t) => new RegExp(`ALTER TABLE public\\.${t} ENABLE ROW LEVEL SECURITY;`).test(usdc)), 'RLS enabled on every USDC table', '10/10');

  check(usdc.includes("CHECK (lower(token_address) = '0x036cbd53842c5426634e7929541ec2318f3dcf7e')") && usdc.includes("lower(p_token_address) <> '0x036cbd53842c5426634e7929541ec2318f3dcf7e'"), 'Native Base Sepolia USDC guard', 'table CHECK + RPC validation');
  check(usdc.includes('CHECK (confirmations >= 12)') && usdc.includes('IF p_confirmations < 12 THEN'), 'Minimum 12-confirmation threshold', 'table CHECK + RPC');
  check((usdc.match(/CHECK \(chain_id = 84532\)/g) || []).length >= 6 && usdc.includes('IF p_chain_id <> 84532 THEN'), 'Base Sepolia (84532) chain isolation', 'chain checks present');
  check(usdc.includes("DEFAULT 'signing_disabled'") && usdc.includes('IF p_mfa_verified IS NOT TRUE THEN'), 'Fail-closed withdrawals & MFA guard', 'signing_disabled + MFA');
  check(usdc.includes('trg_usdc_journal_immutable') && usdc.includes('trg_usdc_lines_immutable'), 'Append-only ledger triggers', 'journal + lines');

  const keyLeak = PENDING_IN_ORDER.flatMap((f) => {
    const raw = read(path.join(PENDING_DIR, f));
    const body = raw.replace(/--.*$/gm, '').replace(/'[^']*'/g, "''"); // strip comments/string literals (guards may mention words)
    // Flag actual column definitions / storage names, not guard regexes.
    const hasBadColumn = /(private_key|seed_phrase|mnemonic|xprv|tprv)\s+(TEXT|BYTEA|JSONB?|VARCHAR|CHAR)/i.test(body)
      || /ADD\s+COLUMN\s+[^;]*(private_key|seed_phrase|mnemonic|xprv|tprv)/i.test(body);
    return hasBadColumn ? [f] : [];
  });
  check(keyLeak.length === 0, 'No private key/seed columns in pending SQL', keyLeak.join(', ') || 'clean');

  const serviceOnlyRpcs = ['ensure_usdc_account(TEXT, UUID, UUID)','credit_verified_usdc_deposit(INTEGER, TEXT, TEXT, INTEGER, BIGINT, TEXT, TEXT, UUID, BIGINT, INTEGER)','request_usdc_withdrawal(UUID, TEXT, BIGINT, BOOLEAN, TEXT)','release_usdc_withdrawal_reservation(UUID, TEXT)','confirm_usdc_withdrawal(UUID, TEXT)','reconcile_usdc_treasury(BIGINT)'];
  check(serviceOnlyRpcs.every((sig) => usdc.includes(`REVOKE ALL ON FUNCTION public.${sig} FROM PUBLIC, anon, authenticated;`)), 'Least-privilege service-role RPC grants (USDC)', '6/6');
  const phase2Sql = read(path.join(MIGRATIONS_DIR, '20261208000001_phase2_db_integration.sql'));
  check(phase2Sql.includes('Paid USDC entry is disabled until payment verification is implemented') && !usdc.includes('CREATE OR REPLACE FUNCTION public.join_competition'), 'USDC migration does not alter join_competition paid-entry block', 'preserved');

  const m8 = read(path.join(PENDING_DIR,'20261212000008_harmonize_five_tier_and_platform.sql'));
  const pr14FiveTier = read(path.join(MIGRATIONS_DIR,'20261211000000_five_tier_team_structure.sql'));
  check(pr14FiveTier.includes('assert_five_tier_team') && m8.includes('assert_five_tier_team'), 'M8 depends on PR#14 five-tier assertion', 'present');
  check(m8.includes('draftReset'), 'M8 harmonizes join_competition (draftReset/notifications)', 'present');
  const m4 = read(path.join(PENDING_DIR,'20261210000004_full_platform_features.sql'));
  const retire = read(path.join(MIGRATIONS_DIR,'20261211000001_retire_fp_wallet.sql'));
  check(retire.includes('DROP FUNCTION IF EXISTS public.ensure_fp_wallet') && m4.includes('ensure_fp_wallet('), 'Known intermediate hazard: M4 calls ensure_fp_wallet dropped by PR#14', 'deploy PR#14+pending atomically in order; M8 removes call');
  const m9 = read(path.join(PENDING_DIR,'20261213000009_ranked_approval_snapshots.sql'));
  check(m9.includes('RENAME TO write_ranked_approval_rows'), 'M9 is not forward-idempotent (rename/create)', 'operator must not re-run partially');
  check(!m9.includes('CREATE TABLE IF NOT EXISTS public.competition_approval_batches'), 'M9 uses plain CREATE TABLE (non-idempotent)', 'expected; clean apply only');
  const m12 = read(path.join(PENDING_DIR,'20261214000012_turnkey_wallet_metadata.sql'));
  check(m12.includes('provider_sub_org_id') && m12.includes('provider_wallet_account_id') && m12.includes('provisioning_state'), 'Turnkey metadata migration present (additive/public refs only)', 'present');
  const m12Body = m12.replace(/--.*$/gm,'').replace(/'[^']*'/g, "''");
  const m12Bad = /(private_key|seed_phrase|mnemonic|xprv|tprv)\s+(TEXT|BYTEA|JSONB?|VARCHAR|CHAR)/i.test(m12Body) || /ADD\s+COLUMN\s+[^;]*(private_key|seed_phrase|mnemonic|xprv|tprv)/i.test(m12Body);
  check(!m12Bad, 'Turnkey metadata migration has no private-key fields', 'clean');

  warn('Deposit address casing', usdc.includes('lower(deposit_address)') ? 'lower() index present' : 'ensure lowercase/checksum normalization consistently');
  warn('No destructive rollback scripts', 'Forward-only; use backup/PITR and compensating SQL plan.');
  console.log(`\n=== MIGRATION DRY-RUN SUMMARY: ${failures === 0 ? 'READY FOR REVIEWED STAGING APPLY' : failures + ' FAILED'} (${warnings} advisory notes) ===`);
  if (failures > 0) process.exit(1);
}
main();

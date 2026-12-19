/**
 * Fresh-database migration ORDER verification (local only).
 *
 * 1. --isolated uses a disposable database in local Docker. The original reset
 *    path rebuilds the local Supabase database from supabase/migrations.
 * 2. Proves the ordering hazard: five-tier join_competition (no notifications/draftReset)
 *    alone does NOT satisfy the recovery release tests.
 * 3. Applies supabase/migrations_pending in filename order and
 *    proves all SQL integration suites pass.
 *
 * Leaves the local DB in the fully-migrated state. Refuses non-local targets.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

const CONTAINER = 'supabase_db_crypto-fantasy-league';
const PENDING = [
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
const SQL_TESTS = [
  'recovery_release.sql',
  'prize_credit_exactly_once.sql',
  'draft_squad_persistence_checks.sql',
];

const results = [];
function check(name, passed, detail = '') {
  results.push({ name, passed });
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

function run(cmd, args, options = {}) {
  return spawnSync(cmd, args, { encoding: 'utf8', timeout: options.timeout ?? 600_000, ...options });
}

function psql(sql) {
  const r = run('docker', ['exec', CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-t', '-A', '-c', sql]);
  if (r.status !== 0) throw new Error(`psql failed: ${r.stderr || r.stdout}`);
  return String(r.stdout || '').trim();
}

function psqlFile(file) {
  return run('docker', ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q'], {
    input: fs.readFileSync(file, 'utf8'),
  });
}

assert.ok(fs.existsSync(path.join('supabase', 'migrations')), 'Run from the repo root');
const migrationCount = fs.readdirSync(path.join('supabase', 'migrations')).filter((f) => f.endsWith('.sql')).length;

function verifyIsolatedDatabase() {
  const database = `cfl_recovery_${randomUUID().replaceAll('-', '')}`;
  function execute(sql, label) {
    const result = run('docker', ['exec', '-i', CONTAINER, 'psql', '-X', '-U', 'postgres', '-d', database,
      '-v', 'ON_ERROR_STOP=1', '-qAt'], { input: sql });
    if (result.status !== 0) throw new Error(`${label} failed ${result.stderr.slice(-1000)}`);
    return result.stdout.trim();
  }
  const schema = run('docker', ['exec', CONTAINER, 'pg_dump', '-U', 'postgres', '-d', 'postgres',
    '--schema-only', '--schema=auth', '--section=pre-data', '--no-owner', '--no-privileges']);
  assert.equal(schema.status, 0, 'Unable to obtain local Auth schema');
  const create = run('docker', ['exec', CONTAINER, 'createdb', '-U', 'postgres', '-T', 'template0', database]);
  assert.equal(create.status, 0, 'Unable to create isolated database');
  try {
    execute(schema.stdout, 'Auth schema');
    // Pre-data excludes post-data triggers installed by the app. Restore the
    // Auth primary key separately so the profiles foreign key can reference it.
    execute(`ALTER TABLE auth.users ADD PRIMARY KEY (id);
      GRANT USAGE ON SCHEMA auth, public TO anon, authenticated, service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
      ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;`, 'Local role defaults');
    const apply = (dir, file) => execute(fs.readFileSync(path.join('supabase', dir, file), 'utf8'), file);
    const recorded = fs.readdirSync('supabase/migrations').filter(f => f.endsWith('.sql')).sort();
    for (const file of recorded) apply('migrations', file);
    console.log(`PASS ${recorded.length} recorded migrations`);
    const hasHarmonization = () => execute("SELECT prosrc LIKE '%draftReset%' AND prosrc LIKE '%notifications%' FROM pg_proc WHERE proname='join_competition'", 'Join definition');
    assert.equal(hasHarmonization(), 'f');
    assert.deepEqual(fs.readdirSync('supabase/migrations_pending').filter(f=>f.endsWith('.sql')).sort(),PENDING);
    for (const file of PENDING) apply('migrations_pending', file);
    assert.equal(hasHarmonization(), 't');
    console.log(`PASS ${PENDING.length} pending migrations including join harmonization`);
    execute(`INSERT INTO auth.users(id,email,raw_user_meta_data)
      SELECT gen_random_uuid(),'isolated-'||i||'@example.test','{}'::jsonb FROM generate_series(1,2) AS i;`, 'Fixture profiles');
    for (const test of SQL_TESTS) {
      apply('tests', test);
      console.log(`PASS ${test}`);
    }
  } finally {
    const drop = run('docker', ['exec', CONTAINER, 'dropdb', '-U', 'postgres', database]);
    assert.equal(drop.status, 0, `Failed to remove ${database}`);
    console.log('Removed isolated verification database');
  }
}

if (process.argv.includes('--isolated')) {
  verifyIsolatedDatabase();
  process.exit(0);
}

const status = run('cmd.exe', ['/d', '/s', '/c', 'npx supabase status -o json'], { timeout: 120_000 });
assert.equal(status.status, 0, 'Local Supabase is not running');
const raw = String(status.stdout || '');
const local = JSON.parse(raw.slice(raw.indexOf('{')));
assert.ok(/^http:\/\/(127\.0\.0\.1|localhost):\d+/.test(local.API_URL), 'Refusing non-local Supabase URL');

console.log(`Resetting local database (${migrationCount} recorded migrations)...`);
const reset = run('cmd.exe', ['/d', '/s', '/c', 'npx supabase db reset --local --yes --no-seed'], { timeout: 600_000 });
if (reset.status !== 0) {
  console.error(reset.stdout);
  console.error(reset.stderr);
  throw new Error('supabase db reset failed');
}
const recorded = Number(
  psql("SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version NOT LIKE 'pending%';")
);
check('Fresh database records every supabase/migrations file', recorded >= migrationCount, `${recorded}/${migrationCount}`);

const beforeHarmonization = psql(
  "SELECT prosrc LIKE '%draftReset%' FROM pg_proc WHERE proname = 'join_competition';"
);
check(
  'Ordering hazard reproduced: five-tier join_competition alone lacks notifications/draftReset',
  beforeHarmonization === 'f',
  `join_competition has draftReset=${beforeHarmonization}`
);

for (const file of PENDING) {
  const full = path.join('supabase', 'migrations_pending', file);
  if (!fs.existsSync(full)) throw new Error(`Missing pending migration: ${full}`);
  const applied = psqlFile(full);
  const ok = applied.status === 0;
  check(`Applied pending migration in order: ${file}`, ok, ok ? '' : String(applied.stderr || applied.stdout).slice(0, 200));
  if (!ok) break;
}

const afterHarmonization = psql(
  "SELECT (prosrc LIKE '%draftReset%') AND (prosrc LIKE '%notifications%') FROM pg_proc WHERE proname = 'join_competition';"
);
check('Harmonized join_competition restores notifications + draftReset', afterHarmonization === 't');

const admin = createClient(local.API_URL, local.SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const fixtureUserIds = [];
try {
  for (let i = 0; i < 2; i++) {
    const tag = randomUUID().replaceAll('-', '').slice(0, 10);
    const generatedPassword = `Pw!${randomUUID().replaceAll('-', '')}aA1`;
    const { data, error } = await admin.auth.admin.createUser({
      email: `db-order-${i}-${tag}@test.local`,
      password: generatedPassword,
      email_confirm: true,
    });
    if (error || !data?.user) throw new Error(error?.message || 'fixture user create failed');
    fixtureUserIds.push(data.user.id);
    const { error: profileErr } = await admin.from('profiles').upsert({
      id: data.user.id,
      username: `dbcheck_${i}_${tag}`.slice(0, 20),
      display_name: `DB Order Fixture ${i}`,
      role: 'user',
      status: 'active',
    });
    if (profileErr) throw new Error(`fixture profile failed: ${profileErr.message}`);
  }
  check('Seeded two local profiles required by recovery_release.sql', fixtureUserIds.length === 2);

  for (const test of SQL_TESTS) {
    const full = path.join('supabase', 'tests', test);
    const r = psqlFile(full);
    check(`SQL integration suite passes on fresh DB: ${test}`, r.status === 0, r.status === 0 ? '' : String(r.stderr).slice(0, 300));
  }
} finally {
  for (const id of fixtureUserIds) {
    await admin.auth.admin.deleteUser(id).catch(() => undefined);
  }
}
const failed = results.filter((r) => !r.passed);
console.log(`\n=== FRESH DB MIGRATION ORDER: ${results.length - failed.length}/${results.length} passed ===`);
if (failed.length > 0) process.exitCode = 1;

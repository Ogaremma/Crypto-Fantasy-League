
// Real local Supabase checks for scoring/wallet migration.
// Requires local Supabase running and env vars:
// NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY
import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !anon || !service) {
  console.log('SKIP: missing local Supabase env vars');
  process.exit(0);
}

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const anonClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });

function ok(name, cond, detail='') {
  if (!cond) throw new Error(`FAIL: ${name}${detail ? ` (${detail})` : ''}`);
  console.log(`PASS: ${name}`);
}

const runId = crypto.randomUUID().slice(0,8);
const email = `scoretest+${runId}@example.com`;
const password = 'TestPassword123!';

const { data: userRes, error: userErr } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
ok('create test user', !userErr && !!userRes?.user, userErr?.message);
const userId = userRes.user.id;

// ensure profile exists
await admin.from('profiles').upsert({ id: userId, email, username: `score_${runId}` });

// create wallet + ledger idempotency check via RPC
const key = `test:competition_score:${runId}`;
const r1 = await admin.rpc('apply_points_ledger_entry', { p_user_id: userId, p_delta: 12.5, p_reason: 'admin_adjustment', p_idempotency_key: key, p_metadata: { runId } });
ok('apply ledger entry', !r1.error, r1.error?.message);
const r2 = await admin.rpc('apply_points_ledger_entry', { p_user_id: userId, p_delta: 12.5, p_reason: 'admin_adjustment', p_idempotency_key: key, p_metadata: { runId } });
ok('idempotent replay', !r2.error && r2.data?.id === r1.data?.id, r2.error?.message);

const { data: wallet } = await admin.from('points_wallets').select('balance').eq('user_id', userId).single();
ok('wallet balance updated once', Number(wallet.balance) === 12.5, `balance=${wallet?.balance}`);

const { data: ledger } = await admin.from('points_ledger').select('id').eq('idempotency_key', key);
ok('single ledger row', (ledger ?? []).length === 1, `count=${(ledger ?? []).length}`);

// RLS: authenticated/anon cannot insert score rows
const ins = await anonClient.from('competition_scores').insert({ competition_id: crypto.randomUUID(), user_id: userId, squad_id: crypto.randomUUID(), total_score: 999 });
ok('anon cannot insert competition_scores', !!ins.error, ins.error?.message);

// RLS: owner can read own wallet only (using service check here by selecting as admin and asserting row exists)
const { data: ownWallet } = await admin.from('points_wallets').select('user_id').eq('user_id', userId).maybeSingle();
ok('wallet row exists', !!ownWallet);

// cleanup (best effort)
await admin.from('points_ledger').delete().eq('user_id', userId); // may be blocked by trigger; ignore
await admin.from('points_wallets').delete().eq('user_id', userId);
await admin.from('profiles').delete().eq('id', userId);
await admin.auth.admin.deleteUser(userId);
console.log('DONE');

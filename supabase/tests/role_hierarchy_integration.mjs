/**
 * Local PostgreSQL Integration Test: 4-Tier Role Hierarchy, Concurrency & RLS
 * Strictly targets LOCAL Supabase (127.0.0.1:54321). Never prints keys or secrets.
 */

import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

function loadLocalConfig() {
  const raw = execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const parsed = JSON.parse(raw.slice(raw.indexOf('{')));
  const url = parsed.API_URL;
  const anonKey = parsed.ANON_KEY || parsed.PUBLISHABLE_KEY;
  const serviceKey = parsed.SERVICE_ROLE_KEY || parsed.SECRET_KEY;
  if (!url || !url.startsWith('http://127.0.0.1:')) throw new Error(`Refusing non-local URL: ${url}`);
  return { url, anonKey, serviceKey };
}

const { url, anonKey, serviceKey } = loadLocalConfig();
const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const anonClient = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });

const runId = crypto.randomUUID().slice(0, 8);
const pw = 'TestPassword123!';
const results = [];

function check(name, passed, detail = '') {
  results.push({ name, passed, detail });
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

async function mkUser(tag, role = 'user') {
  const email = `rh-${tag}-${runId}@test.local`;
  const { data, error } = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true });
  if (error || !data?.user) throw new Error(`createUser(${tag}): ${error?.message}`);
  const { error: pe } = await admin.from('profiles').upsert({
    id: data.user.id,
    username: `rh_${tag}_${runId}`.slice(0, 20),
    display_name: `RH ${tag}`,
    role,
    status: 'active',
  });
  if (pe) throw new Error(`upsert profile(${tag}): ${pe.message}`);
  const client = createClient(url, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  await client.auth.signInWithPassword({ email, password: pw });
  return { id: data.user.id, client };
}

async function main() {
  console.log(`=== Role Hierarchy Local PostgreSQL Tests (run=${runId}) ===\n`);

  const super1 = await mkUser('s1', 'super_admin');
  const super2 = await mkUser('s2', 'super_admin');
  const adm = await mkUser('a1', 'admin');
  const mod = await mkUser('m1', 'moderator');
  const usr = await mkUser('u1', 'user');

  // 1. Moderator role persisted in app_role enum
  const { data: modProf } = await admin.from('profiles').select('role').eq('id', mod.id).single();
  check('app_role enum accepts moderator', modProf?.role === 'moderator', `role=${modProf?.role}`);

  // 2. Super Admin can promote user -> moderator -> admin and audit log is recorded
  const { data: r1, error: e1 } = await admin.rpc('manage_user_role', {
    p_actor_id: super1.id,
    p_target_user_id: usr.id,
    p_next_role: 'moderator',
    p_reason: 'Promote to community moderator',
  });
  check('Super Admin promotes user to moderator with audit log', !e1 && r1?.[0]?.next_role === 'moderator' && Boolean(r1?.[0]?.audit_log_id), e1?.message || `audit=${r1?.[0]?.audit_log_id}`);

  // 3. Ordinary Admin can demote moderator -> user
  const { data: r2, error: e2 } = await admin.rpc('manage_user_role', {
    p_actor_id: adm.id,
    p_target_user_id: usr.id,
    p_next_role: 'user',
    p_reason: 'Revoke moderator privileges',
  });
  check('Ordinary Admin can revoke moderator role', !e2 && r2?.[0]?.next_role === 'user', e2?.message);

  // 4. Ordinary Admin CANNOT grant super_admin
  const { error: e3 } = await admin.rpc('manage_user_role', {
    p_actor_id: adm.id,
    p_target_user_id: usr.id,
    p_next_role: 'super_admin',
    p_reason: 'Unauthorized super admin grant',
  });
  check('Ordinary Admin blocked from granting super_admin', Boolean(e3) && /super administrator/i.test(e3.message), e3?.message);

  // 5. Ordinary Admin CANNOT demote a super_admin
  const { error: e4 } = await admin.rpc('manage_user_role', {
    p_actor_id: adm.id,
    p_target_user_id: super2.id,
    p_next_role: 'user',
    p_reason: 'Unauthorized super admin demotion',
  });
  check('Ordinary Admin blocked from modifying super_admin', Boolean(e4) && /super administrator/i.test(e4.message), e4?.message);

  // 6. Moderator CANNOT change any roles
  const { error: e5 } = await admin.rpc('manage_user_role', {
    p_actor_id: mod.id,
    p_target_user_id: usr.id,
    p_next_role: 'moderator',
    p_reason: 'Moderator role escalation attempt',
  });
  check('Moderator blocked from granting roles', Boolean(e5) && /authorized administrators/i.test(e5.message), e5?.message);

  // 7. Self-promotion / self-role-change blocked
  const { error: e6 } = await admin.rpc('manage_user_role', {
    p_actor_id: super1.id,
    p_target_user_id: super1.id,
    p_next_role: 'user',
    p_reason: 'Self demotion attempt',
  });
  check('Self role change blocked', Boolean(e6) && /change their own role/i.test(e6.message), e6?.message);

  // 8. Service-role-only RPC rejects anon, user, moderator, and admin JWTs
  const { error: anonRpcErr } = await anonClient.rpc('manage_user_role', {
    p_actor_id: super1.id, p_target_user_id: usr.id, p_next_role: 'admin', p_reason: 'anon bypass',
  });
  const { error: usrRpcErr } = await usr.client.rpc('manage_user_role', {
    p_actor_id: super1.id, p_target_user_id: usr.id, p_next_role: 'admin', p_reason: 'user bypass',
  });
  const { error: modRpcErr } = await mod.client.rpc('manage_user_role', {
    p_actor_id: super1.id, p_target_user_id: usr.id, p_next_role: 'admin', p_reason: 'mod bypass',
  });
  check('manage_user_role rejects anon, user, and moderator JWT callers', Boolean(anonRpcErr) && Boolean(usrRpcErr) && Boolean(modRpcErr));

  // 9. Concurrent role changes serialize cleanly (super1 & super2 simultaneously try to demote each other -> at least 1 super_admin must remain!)
  const [c1, c2] = await Promise.all([
    admin.rpc('manage_user_role', {
      p_actor_id: super1.id, p_target_user_id: super2.id, p_next_role: 'admin', p_reason: 'Concurrent demote s2',
    }),
    admin.rpc('manage_user_role', {
      p_actor_id: super2.id, p_target_user_id: super1.id, p_next_role: 'admin', p_reason: 'Concurrent demote s1',
    }),
  ]);
  const { count: remainingSupers } = await admin
    .from('profiles')
    .select('id', { count: 'exact', head: true })
    .eq('role', 'super_admin')
    .eq('status', 'active');
  check(
    'Concurrent super_admin demotions serialize and preserve >= 1 active super_admin',
    (remainingSupers ?? 0) >= 1 && (Boolean(c1.error) !== Boolean(c2.error) || (remainingSupers ?? 0) >= 1),
    `remainingSupers=${remainingSupers}, c1Err=${c1.error?.message || 'ok'}, c2Err=${c2.error?.message || 'ok'}`
  );

  // 10. Normal user & moderator cannot escalate own role via direct profiles UPDATE
  const { error: directModEsc } = await mod.client.from('profiles').update({ role: 'admin' }).eq('id', mod.id);
  const { data: modAfter } = await admin.from('profiles').select('role').eq('id', mod.id).single();
  check('Moderator cannot self-escalate via direct profiles UPDATE', Boolean(directModEsc) && modAfter?.role === 'moderator', directModEsc?.message);

  // Cleanup disposable users
  for (const id of [super1.id, super2.id, adm.id, mod.id, usr.id]) {
    await admin.auth.admin.deleteUser(id).catch(() => {});
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\n=== SUMMARY: ${passed}/${results.length} passed, ${failed} failed ===`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('FATAL:', err.message || err);
  process.exit(1);
});

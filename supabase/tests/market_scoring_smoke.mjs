import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321';
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
if (!anon || !service) throw new Error('missing local supabase keys in env');
const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
const anonClient = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });

function ok(name, cond, detail='') { if (!cond) throw new Error(`FAIL: ${name}${detail ? ` (${detail})` : ''}`); console.log(`PASS: ${name}`); }

const run = crypto.randomUUID().slice(0,8);
const emailA = `mkt-a+${run}@example.com`;
const emailB = `mkt-b+${run}@example.com`;
const password = 'TestPassword123!';
const { data: ua } = await admin.auth.admin.createUser({ email: emailA, password, email_confirm: true });
const { data: ub } = await admin.auth.admin.createUser({ email: emailB, password, email_confirm: true });
const userA = ua.user; const userB = ub.user;
await admin.from('profiles').upsert([{ id:userA.id, email:emailA, username:`mkta_${run}` }, { id:userB.id, email:emailB, username:`mktb_${run}` }]);

await admin.from('app_runtime_flags').upsert({ key: 'draft_test_catalogue_enabled', bool_value: true, description: 'market smoke test' });

const coins = [
  { symbol:`mL1${run}`.slice(0,10), name:'M L1', category:'L1', coingecko_id:`m-l1-${run}`, fp_price:100, is_active:true, is_test:true, price_provider:'coingecko', price_provider_id:`m-l1-${run}`, market_cap_usd:1000 },
  { symbol:`mL2${run}`.slice(0,10), name:'M L2', category:'L2', coingecko_id:`m-l2-${run}`, fp_price:100, is_active:true, is_test:true, price_provider:'coingecko', price_provider_id:`m-l2-${run}`, market_cap_usd:900 },
];
const { data: coinRows, error: coinErr } = await admin.from('coins').insert(coins).select('id,symbol');
ok('insert test coins', !coinErr && coinRows?.length===2, coinErr?.message);
const c1 = coinRows[0].id; const c2 = coinRows[1].id;

const { error: histErr } = await admin.from('coin_fp_price_history').insert({ coin_id:c1, fp_price:123, provider:'coingecko', provider_asset_id:`m-l1-${run}`, pricing_config:{run}, fp_pricing_version:'mcap_log_v1', market_cap_usd:1000, observed_at:new Date().toISOString(), fetched_at:new Date().toISOString() });
ok('insert fp history (service role)', !histErr, histErr?.message);
const { error: histAnon } = await anonClient.from('coin_fp_price_history').insert({ coin_id:c1, fp_price:1, provider:'x', provider_asset_id:'x', fp_pricing_version:'x', market_cap_usd:1, pricing_config:{} });
ok('anon cannot insert fp history', !!histAnon, histAnon?.message);

const now = Date.now();
const { data: comp, error: compErr } = await admin.from('competitions').insert({
  name:`Market Test ${run}`, frequency:'daily', status:'in_progress', entry_fee:1, prize_pool:0, max_participants:100,
  registration_opens_at: new Date(now-3600_000).toISOString(),
  registration_closes_at: new Date(now-1800_000).toISOString(),
  competition_starts_at: new Date(now-1200_000).toISOString(),
  competition_ends_at: new Date(now-600_000).toISOString(),
}).select('id').single();
ok('create competition', !compErr && !!comp?.id, compErr?.message);

const lock1 = await admin.rpc('lock_competition_coin_prices', { p_competition_id: comp.id });
console.log('lock1', lock1.data, lock1.error);
ok('lock fp prices', !lock1.error, lock1.error?.message || JSON.stringify(lock1.data));
const lock2 = await admin.rpc('lock_competition_coin_prices', { p_competition_id: comp.id });
console.log('lock2', lock2.data, lock2.error);
ok('lock fp prices idempotent/no-op', !lock2.error, lock2.error?.message || JSON.stringify(lock2.data));
const { data: locks, error: locksErr } = await admin.from('competition_coin_prices').select('coin_id,fp_price').eq('competition_id', comp.id);
ok('competition coin prices persisted', !locksErr && (locks||[]).length >= 2, locksErr?.message || `count=${(locks||[]).length}`);
const { error: lockAnon } = await anonClient.from('competition_coin_prices').insert({ competition_id: comp.id, coin_id: c1, fp_price_locked: 1 });
ok('anon cannot insert competition_coin_prices', !!lockAnon, lockAnon?.message);

const clientA = createClient(url, anon, { auth: { persistSession:false, autoRefreshToken:false } });
const clientB = createClient(url, anon, { auth: { persistSession:false, autoRefreshToken:false } });
await clientA.auth.signInWithPassword({ email:emailA, password });
await clientB.auth.signInWithPassword({ email:emailB, password });
const { data: squadA, error: sqAErr } = await clientA.rpc('save_draft_squad', { p_squad_id:null, p_name:'A', p_captain_coin_id:c1, p_coin_ids:[c1,c2] });
const { data: squadB, error: sqBErr } = await clientB.rpc('save_draft_squad', { p_squad_id:null, p_name:'B', p_captain_coin_id:c2, p_coin_ids:[c1,c2] });
const sA = Array.isArray(squadA)?squadA[0]:squadA; const sB = Array.isArray(squadB)?squadB[0]:squadB;
ok('create squads', !sqAErr && !sqBErr && sA?.squad_id && sB?.squad_id, sqAErr?.message || sqBErr?.message);
const { error: eAErr } = await admin.from('entries').insert({ user_id:userA.id, competition_id:comp.id, squad_id:sA.squad_id, status:'confirmed', entry_stake:1 });
const { error: eBErr } = await admin.from('entries').insert({ user_id:userB.id, competition_id:comp.id, squad_id:sB.squad_id, status:'confirmed', entry_stake:1 });
ok('create entries', !eAErr && !eBErr, eAErr?.message || eBErr?.message);

const tOpen = new Date(now-1190_000).toISOString();
const tClose = new Date(now-590_000).toISOString();
const { error: open1Err } = await admin.from('price_snapshots').insert([
  { competition_id:comp.id, coin_id:c1, price_usd:100, timestamp:tOpen, snapshot_type:'opening', source:'coingecko', is_valid:true, metadata:{run} },
  { competition_id:comp.id, coin_id:c2, price_usd:100, timestamp:tOpen, snapshot_type:'opening', source:'coingecko', is_valid:true, metadata:{run} },
]);
ok('insert opening snapshots', !open1Err, open1Err?.message);
const { error: dupOpen } = await admin.from('price_snapshots').insert({ competition_id:comp.id, coin_id:c1, price_usd:101, timestamp:tOpen, snapshot_type:'opening', source:'coingecko', is_valid:true, metadata:{run} });
ok('duplicate opening snapshot rejected', !!dupOpen, dupOpen?.message);
const { error: badPrice } = await admin.from('price_snapshots').insert({ competition_id:comp.id, coin_id:c1, price_usd:0, timestamp:new Date(now-580_000).toISOString(), snapshot_type:'closing', source:'coingecko', is_valid:false, metadata:{run, reason:'invalid_test'} });
ok('invalid snapshot row can be stored only as is_valid=false for audit (app rejects invalid)', !badPrice, badPrice?.message);
await admin.from('price_snapshots').delete().eq('competition_id', comp.id).eq('coin_id', c1).eq('snapshot_type','closing').eq('is_valid', false);
const { error: closeErr } = await admin.from('price_snapshots').insert([
  { competition_id:comp.id, coin_id:c1, price_usd:110, timestamp:tClose, snapshot_type:'closing', source:'coingecko', is_valid:true, metadata:{run} },
  { competition_id:comp.id, coin_id:c2, price_usd:90, timestamp:tClose, snapshot_type:'closing', source:'coingecko', is_valid:true, metadata:{run} },
]);
ok('insert closing snapshots', !closeErr, closeErr?.message);
const { error: anonSnap } = await anonClient.from('price_snapshots').insert({ competition_id:comp.id, coin_id:c1, price_usd:1, timestamp:tClose, snapshot_type:'opening', source:'coingecko', is_valid:true, metadata:{} });
ok('anon cannot insert snapshots', !!anonSnap, anonSnap?.message);

// Atomic job claim/concurrency
const key = `test:job:${run}`;
const c1claim = await admin.rpc('claim_market_job', { p_job_name:'test', p_job_key:key, p_competition_id: comp.id, p_stale_after_seconds: 900 });
const c2claim = await admin.rpc('claim_market_job', { p_job_name:'test', p_job_key:key, p_competition_id: comp.id, p_stale_after_seconds: 900 });
ok('job claim first succeeds', !c1claim.error && c1claim.data?.[0]?.claimed === true, c1claim.error?.message || JSON.stringify(c1claim.data));
ok('job claim duplicate blocked while running', !c2claim.error && c2claim.data?.[0]?.claimed === false, c2claim.error?.message || JSON.stringify(c2claim.data));
await admin.from('market_job_runs').update({ status:'failed', finished_at: new Date().toISOString() }).eq('job_key', key);
const c3claim = await admin.rpc('claim_market_job', { p_job_name:'test', p_job_key:key, p_competition_id: comp.id, p_stale_after_seconds: 900 });
ok('failed job can be reclaimed', !c3claim.error && c3claim.data?.[0]?.claimed === true && ((c3claim.data?.[0]?.job_attempt_count ?? c3claim.data?.[0]?.attempt_count) ?? 0) >= 2, c3claim.error?.message || JSON.stringify(c3claim.data));

// stale running reclaim
const staleKey = `test:stale:${run}`;
await admin.from('market_job_runs').insert({ job_name:'test', job_key:staleKey, status:'running', competition_id: comp.id, attempt_count:1, started_at: new Date(Date.now()-3600_000).toISOString(), details:{} });
const staleClaim = await admin.rpc('claim_market_job', { p_job_name:'test', p_job_key:staleKey, p_competition_id: comp.id, p_stale_after_seconds: 60 });
ok('stale running job reclaimed', !staleClaim.error && staleClaim.data?.[0]?.claimed === true, staleClaim.error?.message || JSON.stringify(staleClaim.data));

console.log('SMOKE_OK');

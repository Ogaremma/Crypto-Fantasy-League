import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321';
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
if (!anon || !service) throw new Error('missing local supabase keys');
const admin = createClient(url, service, { auth: { persistSession:false, autoRefreshToken:false } });

function ok(name, cond, detail=''){ if(!cond) throw new Error(`FAIL: ${name}${detail?` (${detail})`:''}`); console.log(`PASS: ${name}`); }
const run = crypto.randomUUID().slice(0,8);

// Setup users/competition/squad/entries/snapshots
const pass='TestPassword123!';
const mk=async(tag)=>{
  const email=`conc-${tag}+${run}@example.com`;
  const {data,error}=await admin.auth.admin.createUser({email,password:pass,email_confirm:true});
  if(error) throw error;
  await admin.from('profiles').upsert({id:data.user.id,email,username:`${tag}_${run}`.slice(0,30)});
  return data.user;
};
const A=await mk('a'); const B=await mk('b');
await admin.from('app_runtime_flags').upsert({ key: 'draft_test_catalogue_enabled', bool_value: true, description: 'concurrency smoke' });

const coins=[
  { symbol:`cL1${run}`.slice(0,10), name:'C L1', category:'L1', coingecko_id:`c-l1-${run}`, fp_price:100, is_active:true, is_test:true, price_provider:'coingecko', price_provider_id:`c-l1-${run}` },
  { symbol:`cL2${run}`.slice(0,10), name:'C L2', category:'L2', coingecko_id:`c-l2-${run}`, fp_price:100, is_active:true, is_test:true, price_provider:'coingecko', price_provider_id:`c-l2-${run}` },
];
const {data:coinRows,error:coinErr}=await admin.from('coins').insert(coins).select('id');
if(coinErr) throw coinErr;
const c1=coinRows[0].id,c2=coinRows[1].id;
const now=Date.now();
const {data:comp,error:compErr}=await admin.from('competitions').insert({name:`Conc ${run}`,frequency:'daily',status:'in_progress',entry_fee:1,prize_pool:0,max_participants:100,registration_opens_at:new Date(now-3600000).toISOString(),registration_closes_at:new Date(now-2400000).toISOString(),competition_starts_at:new Date(now-1800000).toISOString(),competition_ends_at:new Date(now-600000).toISOString()}).select('id').single();
if(compErr) throw compErr;

const {data:s1,error:s1e}=await admin.from('squads').insert({user_id:A.id,name:'A',captain_coin_id:c1,total_fp:200,is_snapshot:false}).select('id').single();
if(s1e) throw s1e;
const squadAId=s1.id;
const {error:sc1e}=await admin.from('squad_coins').insert([{squad_id:squadAId,coin_id:c1,fp_price_snapshot:100,is_captain:true,category:'L1'},{squad_id:squadAId,coin_id:c2,fp_price_snapshot:100,is_captain:false,category:'L2'}]);
if(sc1e) throw sc1e;
const {data:s2,error:s2e}=await admin.from('squads').insert({user_id:B.id,name:'B',captain_coin_id:c2,total_fp:200,is_snapshot:false}).select('id').single();
if(s2e) throw s2e;
const squadBId=s2.id;
const {error:sc2e}=await admin.from('squad_coins').insert([{squad_id:squadBId,coin_id:c1,fp_price_snapshot:100,is_captain:false,category:'L1'},{squad_id:squadBId,coin_id:c2,fp_price_snapshot:100,is_captain:true,category:'L2'}]);
if(sc2e) throw sc2e;
const {error:e1}=await admin.from('entries').insert({user_id:A.id,competition_id:comp.id,squad_id:squadAId,status:'confirmed',entry_stake:1});
const {error:e2}=await admin.from('entries').insert({user_id:B.id,competition_id:comp.id,squad_id:squadBId,status:'confirmed',entry_stake:1});
if(e1||e2) throw (e1||e2);

const tOpen=new Date(now-1700000).toISOString();
const tClose=new Date(now-500000).toISOString();
await admin.from('price_snapshots').insert([
  {competition_id:comp.id,coin_id:c1,price_usd:100,timestamp:tOpen,snapshot_type:'opening',source:'coingecko',is_valid:true,metadata:{run}},
  {competition_id:comp.id,coin_id:c2,price_usd:100,timestamp:tOpen,snapshot_type:'opening',source:'coingecko',is_valid:true,metadata:{run}},
  {competition_id:comp.id,coin_id:c1,price_usd:110,timestamp:tClose,snapshot_type:'closing',source:'coingecko',is_valid:true,metadata:{run}},
  {competition_id:comp.id,coin_id:c2,price_usd:90,timestamp:tClose,snapshot_type:'closing',source:'coingecko',is_valid:true,metadata:{run}},
]);

// 1) Concurrent job claims
const jobKey=`conc-job:${run}`;
const claims = await Promise.all(Array.from({length:10}, ()=>admin.rpc('claim_market_job',{p_job_name:'test',p_job_key:jobKey,p_competition_id:comp.id,p_stale_after_seconds:900})));
const claimedCount = claims.filter(r=>!r.error && r.data?.[0]?.claimed===true).length;
const unclaimedCount = claims.filter(r=>!r.error && r.data?.[0]?.claimed===false).length;
const errCount = claims.filter(r=>!!r.error).length;
ok('concurrent job claim yields exactly one winner', claimedCount===1 && errCount===0, `claimed=${claimedCount} unclaimed=${unclaimedCount} err=${errCount}`);
const {data:jobRows}=await admin.from('market_job_runs').select('id').eq('job_key',jobKey);
ok('only one job row exists', (jobRows||[]).length===1, `rows=${(jobRows||[]).length}`);

// 2) Concurrent snapshot capture (same row) - unique index should prevent duplicates
const snapPayload={competition_id:comp.id,coin_id:c1,price_usd:111,timestamp:new Date(now-490000).toISOString(),snapshot_type:'closing',source:'coingecko',is_valid:true,metadata:{run,dup:true}};
const snapAttempts = await Promise.all(Array.from({length:8}, ()=>admin.from('price_snapshots').insert(snapPayload)));
const snapSuccess = snapAttempts.filter(r=>!r.error).length;
const snapDup = snapAttempts.filter(r=>r.error?.code==='23505').length;
ok('concurrent duplicate snapshot inserts blocked by unique constraint', snapSuccess===0 && snapDup===8, `success=${snapSuccess} dup=${snapDup}`);
const {data:snapRows}=await admin.from('price_snapshots').select('id').eq('competition_id',comp.id).eq('coin_id',c1).eq('snapshot_type','closing');
ok('still only one closing snapshot for coin', (snapRows||[]).length===1, `rows=${(snapRows||[]).length}`);

// 3) Concurrent scoring via direct service call
const mod = await import('../../backend/scoring/service.ts');
const scoreRuns = await Promise.all(Array.from({length:4}, ()=>mod.scoreCompetitionById(comp.id).then(r=>({ok:true,r})).catch(e=>({ok:false,e:String(e?.message||e)}))));
const scoreOk = scoreRuns.filter(r=>r.ok).length;
ok('concurrent scoring calls all complete', scoreOk===4, `ok=${scoreOk} errs=${JSON.stringify(scoreRuns.filter(r=>!r.ok))}`);
const {data:scores}=await admin.from('competition_scores').select('user_id,total_score,rank').eq('competition_id',comp.id).order('rank',{ascending:true});
ok('exactly two score rows', (scores||[]).length===2, `rows=${(scores||[]).length}`);
const {data:scoresFull}=await admin.from('competition_scores').select('id').eq('competition_id',comp.id);
const ids=new Set((scoresFull||[]).map(s=>s.id));
const {data:breakdown}=await admin.from('competition_score_breakdown').select('id,competition_score_id');
const bCount=(breakdown||[]).filter(b=>ids.has(b.competition_score_id)).length;
ok('breakdown rows not duplicated (2 users x 2 coins)', bCount===4, `count=${bCount}`);

// 4) Concurrent same ledger credit
const ledgerKey=`conc-ledger:${run}`;
const ledgers = await Promise.all(Array.from({length:10}, ()=>admin.rpc('apply_points_ledger_entry',{p_user_id:A.id,p_delta:7,p_reason:'admin_adjustment',p_idempotency_key:ledgerKey,p_metadata:{run}})));
const ledgerErrs = ledgers.filter(r=>!!r.error).length;
const ledgerIds = new Set(ledgers.filter(r=>!r.error).map(r=>r.data?.id));
ok('concurrent ledger credits no RPC errors', ledgerErrs===0, `errs=${ledgerErrs}`);
ok('concurrent ledger credits return same row id', ledgerIds.size===1, `ids=${[...ledgerIds].join(',')}`);
const {data:ledgerRows}=await admin.from('points_ledger').select('id,delta').eq('idempotency_key',ledgerKey);
ok('only one ledger row inserted', (ledgerRows||[]).length===1 && Number(ledgerRows?.[0]?.delta)===7, `rows=${(ledgerRows||[]).length} delta=${ledgerRows?.[0]?.delta}`);
const {data:wallet}=await admin.from('points_wallets').select('balance').eq('user_id',A.id).single();
// wallet includes competition scoring credit (10 for A, who is captain on c1 +10% => 20 + c2 -10% => -10 = 10) plus the 7 adjustment
ok('wallet balance is consistent (scoring + one idempotent credit)', Number(wallet?.balance)===17, `balance=${wallet?.balance}`);

console.log('CONCURRENCY_SMOKE_OK');

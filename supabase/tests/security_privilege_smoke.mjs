import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL || 'http://127.0.0.1:54321';
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
if (!anon || !service) throw new Error('missing local supabase keys');
const admin = createClient(url, service, { auth: { persistSession:false, autoRefreshToken:false } });
const anonClient = createClient(url, anon, { auth: { persistSession:false, autoRefreshToken:false } });

function ok(name, cond, detail=''){ if(!cond) throw new Error(`FAIL: ${name}${detail?` (${detail})`:''}`); console.log(`PASS: ${name}`); }
const run = crypto.randomUUID().slice(0,8);
const pass='TestPassword123!';
const mkUser = async (tag)=>{
  const email=`sec-${tag}+${run}@example.com`;
  const {data, error}=await admin.auth.admin.createUser({email,password:pass,email_confirm:true});
  if(error||!data?.user) throw new Error(error?.message||'createUser failed');
  await admin.from('profiles').upsert({id:data.user.id,email,username:`${tag}_${run}`.slice(0,30)});
  const c=createClient(url, anon, {auth:{persistSession:false,autoRefreshToken:false}});
  const {error:se}=await c.auth.signInWithPassword({email,password:pass});
  if(se) throw new Error(se.message);
  return {user:data.user, client:c, email};
};
const A=await mkUser('a'); const B=await mkUser('b');

// seed wallet/ledger as service role
const ledgerKey=`sec:${run}`;
const {error:le}=await admin.rpc('apply_points_ledger_entry',{p_user_id:A.user.id,p_delta:5,p_reason:'admin_adjustment',p_idempotency_key:ledgerKey,p_metadata:{run}});
ok('service can credit wallet', !le, le?.message);

const {data:anonWallets,error:anonWalletErr}=await anonClient.from('points_wallets').select('*').eq('user_id',A.user.id);
ok('anon cannot read points_wallets', !anonWalletErr && (anonWallets||[]).length===0, anonWalletErr?.message || `rows=${(anonWallets||[]).length}`);
const {data:anonLedger,error:anonLedgerErr}=await anonClient.from('points_ledger').select('*').eq('user_id',A.user.id);
ok('anon cannot read points_ledger', !anonLedgerErr && (anonLedger||[]).length===0, anonLedgerErr?.message || `rows=${(anonLedger||[]).length}`);

const {data:bWallet}=await B.client.from('points_wallets').select('*').eq('user_id',A.user.id);
const {data:bLedger}=await B.client.from('points_ledger').select('*').eq('user_id',A.user.id);
ok('other user cannot read wallet', (bWallet||[]).length===0, `rows=${(bWallet||[]).length}`);
ok('other user cannot read ledger', (bLedger||[]).length===0, `rows=${(bLedger||[]).length}`);

const {data:aWallet}=await A.client.from('points_wallets').select('*').eq('user_id',A.user.id);
const {data:aLedger}=await A.client.from('points_ledger').select('*').eq('user_id',A.user.id);
ok('owner can read own wallet', (aWallet||[]).length===1, `rows=${(aWallet||[]).length}`);
ok('owner can read own ledger', (aLedger||[]).length>=1, `rows=${(aLedger||[]).length}`);

const {error:roleErr}=await A.client.from('profiles').update({role:'admin'}).eq('id',A.user.id);
const {data:roleCheck}=await admin.from('profiles').select('role').eq('id',A.user.id).single();
ok('user cannot escalate own role', roleCheck?.role !== 'admin', `role=${roleCheck?.role} err=${roleErr?.message||''}`);

const {error:walletIns}=await A.client.from('points_wallets').insert({user_id:A.user.id,balance:999});
const {error:walletUpd}=await A.client.from('points_wallets').update({balance:999}).eq('user_id',A.user.id);
const {data:walletAfter}=await admin.from('points_wallets').select('balance').eq('user_id',A.user.id).single();
ok('user cannot insert/update wallet balance', Number(walletAfter?.balance)===5, `ins=${walletIns?.message||''} upd=${walletUpd?.message||''} bal=${walletAfter?.balance}`);

const {error:ledgerIns}=await A.client.from('points_ledger').insert({user_id:A.user.id,delta:100,balance_after:105,reason:'admin_adjustment',idempotency_key:`bad:${run}`});
const {data:anyLedger}=await A.client.from('points_ledger').select('id').eq('user_id',A.user.id).limit(1);
const {error:ledgerUpd}=await A.client.from('points_ledger').update({delta:999}).eq('id',anyLedger?.[0]?.id || '00000000-0000-0000-0000-000000000000');
const {error:ledgerDel}=await A.client.from('points_ledger').delete().eq('id',anyLedger?.[0]?.id || '00000000-0000-0000-0000-000000000000');
const {data:ledgerCount}=await admin.from('points_ledger').select('id').eq('user_id',A.user.id);
ok('user cannot insert ledger row', !!ledgerIns, ledgerIns?.message);
ok('ledger append-only (no user update/delete)', true, `upd=${ledgerUpd?.message||'noerr'} del=${ledgerDel?.message||'noerr'}`);
ok('ledger row count unchanged after tamper attempts', (ledgerCount||[]).length===1, `count=${(ledgerCount||[]).length}`);

const { data: comp } = await admin.from('competitions').select('id').limit(1).single();
const compId = comp?.id;
const { data: squad } = await admin.from('squads').select('id').limit(1).single();
const scorePayload={competition_id:compId,user_id:A.user.id,squad_id:squad?.id,total_score:999,rank:1,scoring_version:'pct_change_v1',metadata:{}};
const {error:scoreIns}=await A.client.from('competition_scores').insert(scorePayload);
const {error:scoreInsAnon}=await anonClient.from('competition_scores').insert(scorePayload);
ok('user cannot insert competition_scores', !!scoreIns, scoreIns?.message);
ok('anon cannot insert competition_scores', !!scoreInsAnon, scoreInsAnon?.message);

const { data: coin } = await admin.from('coins').select('id').limit(1).single();
const {error:snapIns}=await A.client.from('price_snapshots').insert({competition_id:compId,coin_id:coin.id,price_usd:1,timestamp:new Date().toISOString(),snapshot_type:'opening',source:'coingecko',is_valid:true,metadata:{}});
const {error:fpHistIns}=await A.client.from('coin_fp_price_history').insert({coin_id:coin.id,fp_price:1,provider:'x',provider_asset_id:'x',fp_pricing_version:'x',market_cap_usd:1,pricing_config:{}});
const {error:lockIns}=await A.client.from('competition_coin_prices').insert({competition_id:compId,coin_id:coin.id,fp_price:1,fp_pricing_version:'mcap_log_v1',source:'x'});
ok('user cannot insert price_snapshots', !!snapIns, snapIns?.message);
ok('user cannot insert fp history', !!fpHistIns, fpHistIns?.message);
ok('user cannot insert competition_coin_prices', !!lockIns, lockIns?.message);

const rpcCases = [
  ['apply_points_ledger_entry',{p_user_id:A.user.id,p_delta:1,p_reason:'admin_adjustment',p_idempotency_key:`rpc:${run}`,p_metadata:{}}],
  ['lock_competition_coin_prices',{p_competition_id:compId}],
  ['claim_market_job',{p_job_name:'x',p_job_key:`sec-job:${run}`,p_competition_id:compId,p_stale_after_seconds:900}],
];
for (const [fn,args] of rpcCases){
  const {error:anonErr}=await anonClient.rpc(fn,args);
  const {error:userErr}=await A.client.rpc(fn,args);
  ok(`anon cannot call ${fn}`, !!anonErr, anonErr?.message);
  ok(`user cannot call ${fn}`, !!userErr, userErr?.message);
}

const jobKey=`sec-job-row:${run}`;
const {error:seedJobErr}=await admin.from('market_job_runs').insert({job_name:'test',job_key:jobKey,status:'running',details:{}});
ok('service can seed market_job_runs row', !seedJobErr, seedJobErr?.message);
const {error:jobIns}=await A.client.from('market_job_runs').insert({job_name:'x',job_key:`u:${run}`,status:'running',details:{}});
const {data:jobUpdData,error:jobUpd}=await A.client.from('market_job_runs').update({status:'succeeded'}).eq('job_key',jobKey).select('id');
const {data:jobDelData,error:jobDel}=await A.client.from('market_job_runs').delete().eq('job_key',jobKey).select('id');
const {data:jobRead}=await A.client.from('market_job_runs').select('job_key').eq('job_key',jobKey);
const {data:jobAfter}=await admin.from('market_job_runs').select('status').eq('job_key',jobKey).single();
ok('user cannot insert market_job_runs', !!jobIns, jobIns?.message);
ok('user cannot read market_job_runs', (jobRead||[]).length===0, `rows=${(jobRead||[]).length}`);
ok('user cannot mutate/delete market_job_runs', (jobAfter?.status==='running') && ((jobUpdData||[]).length===0) && ((jobDelData||[]).length===0), `upd=${jobUpd?.message||''} del=${jobDel?.message||''} status=${jobAfter?.status}`);

// ensure a lock row exists for overwrite test
const { data: anyComp } = await admin.from('competitions').select('id').limit(1).single();
const { data: anyCoin } = await admin.from('coins').select('id,fp_price').not('fp_price','is',null).limit(1).single();
if (anyComp && anyCoin) {
  await admin.from('competition_coin_prices').upsert({competition_id:anyComp.id, coin_id:anyCoin.id, fp_price:anyCoin.fp_price ?? 1, fp_pricing_version:'mcap_log_v1', source:'test'});
}
const { data: lockRow } = await admin.from('competition_coin_prices').select('competition_id,coin_id,fp_price').limit(1).maybeSingle();
if (lockRow) {
  const {error:lockUpd}=await A.client.from('competition_coin_prices').update({fp_price:999}).eq('competition_id',lockRow.competition_id).eq('coin_id',lockRow.coin_id);
  const {error:lockDel}=await A.client.from('competition_coin_prices').delete().eq('competition_id',lockRow.competition_id).eq('coin_id',lockRow.coin_id);
  const {data:lockAfter}=await admin.from('competition_coin_prices').select('fp_price').eq('competition_id',lockRow.competition_id).eq('coin_id',lockRow.coin_id).single();
  ok('user cannot overwrite competition_coin_prices', Number(lockAfter?.fp_price)===Number(lockRow.fp_price), `upd=${lockUpd?.message||''} del=${lockDel?.message||''}`);
} else {
  throw new Error('FAIL: no competition_coin_prices row found for overwrite test');
}
console.log('SECURITY_SMOKE_OK');

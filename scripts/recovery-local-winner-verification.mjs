/** Actual backend + LOCAL Supabase winner integration, with labelled disposable fixtures. */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import Module from 'node:module';
import { createClient } from '@supabase/supabase-js';
const load=Module._load;
Module._load=function(request){if(request==='server-only')return {};return load.apply(this,arguments);};
const status=spawnSync('cmd.exe',['/d','/s','/c','npx supabase status -o json'],{encoding:'utf8',timeout:120000});
assert.equal(status.status,0);
const local=JSON.parse(status.stdout);
assert(['127.0.0.1','localhost'].includes(new URL(local.API_URL).hostname));
Object.assign(process.env,{NEXT_PUBLIC_SUPABASE_URL:local.API_URL,NEXT_PUBLIC_SUPABASE_ANON_KEY:local.ANON_KEY,SUPABASE_SERVICE_ROLE_KEY:local.SERVICE_ROLE_KEY});
const db=createClient(local.API_URL,local.SERVICE_ROLE_KEY,{auth:{persistSession:false},global:{fetch:(url,opts)=>fetch(url,{...opts,signal:AbortSignal.timeout(30000)})}});
const users=Array.from({length:4},()=>randomUUID());
const paid=process.env.RECOVERY_PAID_ANVIL==='1';
const operator=paid?randomUUID():users[0];
const fixtureUsers=paid?[...users,operator]:users;
const userList=fixtureUsers.map(id=>`'${id}'`).join(',');
const comp=randomUUID();
const fixtureJournals=`
  SELECT id FROM public.usdc_journal_entries WHERE competition_id='${comp}'
  UNION SELECT journal_entry_id FROM public.usdc_deposit_events WHERE recipient_user_id IN (${userList})
  UNION SELECT reserve_journal_entry_id FROM public.usdc_withdrawals WHERE user_id IN (${userList})
  UNION SELECT settlement_journal_entry_id FROM public.usdc_withdrawals WHERE user_id IN (${userList})`;
const cleanupUsers=[];
const squads=users.map(()=>randomUUID());
const coins=users.map(()=>Array.from({length:5},()=>randomUUID()));
const fixtureTx='0x'+(randomUUID()+randomUUID()).replaceAll('-','');
const wallet=i=>'0x'+String(i+1).repeat(40);
function sql(input){const r=spawnSync('docker',['exec','-i','supabase_db_crypto-fantasy-league','psql','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-q','-f','-'],{input,encoding:'utf8',timeout:30000});assert.equal(r.status,0,r.stderr);}
try {
  sql(`BEGIN;
    INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES ${fixtureUsers.map(u=>`('${u}','winner-${u}@example.test','{}')`).join(',')};
    UPDATE public.profiles SET role='admin',status='active' WHERE id='${operator}';
    ${fixtureUsers.map((u,i)=>`INSERT INTO public.wallet_accounts(user_id,provider,address,status,chain_id) VALUES('${u}','local_fixture','${wallet(i)}','ready',84532) ON CONFLICT(user_id) DO UPDATE SET address=excluded.address,status='ready',chain_id=84532;`).join('\n')}
    INSERT INTO public.competitions(id,name,frequency,status,entry_fee,max_participants,registration_opens_at,registration_closes_at,competition_starts_at,competition_ends_at,is_test,winner_selection_mode)
      VALUES('${comp}','Recovery winner integration','daily','${paid?'registration_open':'completed'}',${paid?10000000:0},50,now()-interval '4 days',now()-interval '3 days',now()-interval '2 days',now()-interval '1 day',true,'admin_selected');
    ${users.map((u,i)=>`
      ${coins[i].map((c,t)=>`INSERT INTO public.coins(id,symbol,name,category,coingecko_id,fp_price,tier,game_rank,is_test,is_active) VALUES('${c}','F${c}','Release fixture','L1','fixture-${c}',${[115,105,95,85,75][t]},${t+1},${[1,11,21,41,71][t]},true,true);`).join('\n')}
      INSERT INTO public.squads(id,user_id,competition_id,is_snapshot,captain_coin_id,total_fp) VALUES('${squads[i]}','${u}','${comp}',true,'${coins[i][0]}',475);
      ${coins[i].map((c,t)=>`INSERT INTO public.squad_coins(squad_id,coin_id,category,fp_price_snapshot,tier,is_captain,role) VALUES('${squads[i]}','${c}','L1',${[115,105,95,85,75][t]},${t+1},${t===0},'starter');
      INSERT INTO public.price_snapshots(coin_id,competition_id,snapshot_type,price_usd,timestamp,source,is_fresh,is_valid) VALUES('${c}','${comp}','opening',100,now()-interval '2 days','coingecko',true,true),('${c}','${comp}','closing',${110-i*2},now()-interval '1 day','coingecko',true,true);`).join('\n')}
      INSERT INTO public.entries(user_id,competition_id,squad_id,entry_stake,status) VALUES('${u}','${comp}','${squads[i]}',0,'${paid?'pending':'confirmed'}');`).join('\n')}
    INSERT INTO public.competition_admin_contributions(competition_id,admin_user_id,admin_wallet_address,contract_address,chain_id,tx_hash,log_index,block_number,confirmations,amount_base_units,verification_status)
      SELECT '${comp}','${operator}','${wallet(0)}','${wallet(0)}',84532,'${fixtureTx}',0,1000001,12,60000000,'verified_onchain' WHERE ${!paid};
    COMMIT;`);
  const {loadSettlementFundingSnapshot,approveAdminSelectedWinners,loadLatestApprovedWinners}=await import('../backend/escrow/winner-selection.ts');
  const {scoreCompetitionById}=await import('../backend/scoring/service.ts');
  const {runScheduledScoring}=await import('../backend/market-data/automation.ts');
  async function scoreAndApprove() {
  const snapshotFilter=`competition_id='${comp}' AND coin_id='${coins[0][0]}' AND snapshot_type='closing'`;
  sql(`UPDATE public.price_snapshots SET is_valid=false WHERE ${snapshotFilter}`);
  const failed=await runScheduledScoring(db,comp);assert.equal(failed.status,'failed');assert.match(failed.error,/snapshots/);
  sql(`UPDATE public.price_snapshots SET is_valid=true WHERE ${snapshotFilter}`);
  const job=await runScheduledScoring(db,comp);assert.equal(job.status,'succeeded',JSON.stringify(job));
  assert.equal(job.details.scoredEntries,4);assert.equal(job.details.failures.length,0);
  const replay=await runScheduledScoring(db,comp);assert.equal(replay.status,'skipped');
  console.log('Scheduled scoring rejected an invalid snapshot, retried successfully and skipped replay.');
  const scoreRows=await db.from('competition_scores').select('id,user_id,total_score,rank').eq('competition_id',comp).order('rank');assert.ifError(scoreRows.error);
  for(let i=0;i<4;i++) {
    assert.equal(Number(scoreRows.data[i].total_score),60-i*12);assert.equal(scoreRows.data[i].user_id,users[i]);
    const breakdown=await db.from('competition_score_breakdown').select('is_captain,multiplier,points').eq('competition_score_id',scoreRows.data[i].id);assert.ifError(breakdown.error);assert.equal(breakdown.data.length,5);
    const captain=breakdown.data.find(b=>b.is_captain);assert.equal(Number(captain.multiplier),2);assert.equal(Number(captain.points),20-i*4);
  }
  const retry=await scoreCompetitionById(comp);assert.equal(retry.skippedEntries,4);assert.equal(retry.failures.length,0);
  const points=await db.from('points_ledger').select('user_id,delta').eq('competition_id',comp);assert.ifError(points.error);assert.equal(points.data.length,4);
  for(let i=0;i<4;i++){const balance=await db.from('points_wallets').select('balance').eq('user_id',users[i]).single();assert.ifError(balance.error);assert.equal(Number(balance.data.balance),60-i*12);}
  const funding=await loadSettlementFundingSnapshot(db,comp);
  assert(funding.ok,funding.error);
  assert.equal(funding.snapshot.totalParticipantCount,4);
  assert.equal(funding.snapshot.participantGrossBaseUnits,paid?40000000n:0n);
  const winners=[{userId:users[0],amountBaseUnits:32000001n},{userId:users[1],amountBaseUnits:24999999n}];
  const approve=()=>approveAdminSelectedWinners({competitionId:comp,approvedByUserId:operator,winners},db);
  const approved=await approve();
  assert(approved.ok,approved.error);
  assert.deepEqual(approved.plan.amounts,[32000001n,24999999n]);
  const altered=await db.from('competition_winner_approvals').update({amount_base_units:1}).eq('competition_id',comp);assert.equal(altered.error?.code,'42501');
  const changed=await db.from('competition_approval_batches').delete().eq('competition_id',comp);assert.equal(changed.error?.code,'42501');
  const payload=winners.map((w,i)=>({userId:w.userId,walletAddress:wallet(i),amountBaseUnits:String(w.amountBaseUnits)}));
  for(const wrong of [[payload[1],payload[0]], [payload[0],{...payload[1],amountBaseUnits:'25000000'}],
    [payload[0],{...payload[1],userId:users[2],walletAddress:wallet(2)}]]) {
    const refused=await db.rpc('replace_competition_winner_approvals',{p_competition_id:comp,p_batch_id:randomUUID(),p_approved_by:operator,p_note:null,p_winners:wrong});assert(refused.error);
  }
  const stored=await loadLatestApprovedWinners(db,comp);assert(stored.ok,stored.error);assert.equal(stored.winners.length,2);
  const duplicate=await approveAdminSelectedWinners({competitionId:comp,approvedByUserId:operator,winners:[winners[0],winners[0]]},db);assert.equal(duplicate.ok,false);
  const overCap=await approveAdminSelectedWinners({competitionId:comp,approvedByUserId:operator,winners:[...winners,{userId:users[2],amountBaseUnits:1n}]},db);assert.equal(overCap.ok,false);
  const denied=await db.rpc('replace_competition_winner_approvals',{p_competition_id:comp,p_batch_id:randomUUID(),p_approved_by:users[1],p_note:null,p_winners:payload});assert.equal(denied.error?.code,'42501');
  const invalid=await db.rpc('replace_competition_winner_approvals',{p_competition_id:comp,p_batch_id:randomUUID(),p_approved_by:operator,p_note:null,p_winners:[payload[0],{...payload[1],amountBaseUnits:'-1'}]});assert(invalid.error);
  const preserved=await loadLatestApprovedWinners(db,comp);assert(preserved.ok);assert.equal(preserved.batchId,approved.batchId);
  const browserApproval=async()=>{
    const {verifyApprovalForm}=await import('./recovery-local-approval-browser.mjs');
    return verifyApprovalForm({db,local,comp,users,sql,previousBatch:approved.batchId,cleanupUsers});
  };
  return {approve,replace:process.env.RECOVERY_APPROVAL_BROWSER==='1'?browserApproval:approve};
  }
  if(paid || process.env.RECOVERY_SETTLEMENT_ANVIL==='1') {
    const {verifyLocalSettlementChain}=await import('./recovery-local-settlement-chain.mjs');
    await verifyLocalSettlementChain({db,competitionId:comp,users,wallet,paid,operator,squads,scoreAndApprove});
    const withdrawal=process.env.RECOVERY_APPROVAL_BROWSER==='1'?25999999:24999999;
    const expected=paid?{
      deposit_verified:[4,40000000], competition_reserve:[4,40000000], competition_pool_transfer:[4,40000000],
      admin_prize_contribution:[1,20000000], prize_settlement:[2,57000000],
      withdrawal_reserve:[1,withdrawal], withdrawal_confirmed:[1,withdrawal],
    }:{admin_prize_contribution:[1,60000000],prize_settlement:[2,57000000]};
    sql(`DO $$ DECLARE actual jsonb; fees numeric; BEGIN
      WITH journals AS (
        SELECT j.id,j.entry_type, sum(l.amount_base_units) FILTER (WHERE direction='debit') AS debits,
          sum(l.amount_base_units) FILTER (WHERE direction='credit') AS credits
        FROM public.usdc_journal_entries j LEFT JOIN public.usdc_ledger_lines l ON l.journal_entry_id=j.id
        WHERE j.id IN (${fixtureJournals}) GROUP BY j.id,j.entry_type
      ), totals AS (
        SELECT entry_type, count(*) AS n, sum(debits) AS volume,
          bool_and(coalesce(debits=credits AND debits>0,false)) AS balanced FROM journals GROUP BY entry_type
      ) SELECT jsonb_object_agg(entry_type,CASE WHEN balanced THEN jsonb_build_array(n,volume) ELSE 'false'::jsonb END)
        INTO actual FROM totals;
      IF actual IS DISTINCT FROM '${JSON.stringify(expected)}'::jsonb THEN RAISE EXCEPTION 'Journal mismatch %',actual; END IF;
      SELECT sum(CASE WHEN l.direction='credit' THEN l.amount_base_units ELSE -l.amount_base_units END) INTO fees
      FROM public.usdc_ledger_lines l JOIN public.usdc_accounts a ON a.id=l.account_id
      WHERE l.journal_entry_id IN (${fixtureJournals}) AND a.account_type='platform_fee_treasury';
      IF fees IS DISTINCT FROM 3000000 THEN RAISE EXCEPTION 'Unexpected fee total %',fees; END IF;
    END $$;`);
    console.log(`PASS ${paid?17:3} balanced journals, exact volumes and 3 USDC fee`);
  } else {
    const {replace}=await scoreAndApprove();
    if(process.env.RECOVERY_APPROVAL_BROWSER==='1') await replace();
  }
  console.log(JSON.stringify({ok:true,localOnly:true,checks:['scorer 60/48/36/24, five tiers and captain 2x','exactly-once points','explicit ranked 32.000001 and 24.999999 USDC','direct writes, wrong rank, wrong total and non-admin rejected','failed replacement preserves prior batch']}));
} catch(error) {
  console.log(JSON.stringify({ok:false,error:String(error)}));process.exitCode=1;
} finally {
  sql(`BEGIN;
    SET LOCAL session_replication_role = replica;
    CREATE TEMP TABLE fixture_journals ON COMMIT DROP AS ${fixtureJournals};
    UPDATE public.usdc_accounts a SET balance_base_units=a.balance_base_units-d.delta FROM
      (SELECT l.account_id,sum(CASE WHEN l.direction='credit' THEN l.amount_base_units ELSE -l.amount_base_units END) delta
       FROM public.usdc_ledger_lines l JOIN public.usdc_journal_entries j ON j.id=l.journal_entry_id
        WHERE j.id IN (SELECT id FROM fixture_journals) GROUP BY l.account_id) d WHERE a.id=d.account_id;
    DELETE FROM public.usdc_ledger_lines WHERE journal_entry_id IN (SELECT id FROM fixture_journals);
    DELETE FROM public.usdc_deposit_events WHERE recipient_user_id IN (${userList});
    DELETE FROM public.usdc_deposit_addresses WHERE user_id IN (${userList});
    DELETE FROM public.usdc_withdrawals WHERE user_id IN (${userList});
    DELETE FROM public.competition_prize_claims WHERE competition_id='${comp}';
    DELETE FROM public.competition_settlements WHERE competition_id='${comp}';
    DELETE FROM public.escrow_transactions WHERE competition_id='${comp}';
    DELETE FROM public.usdc_journal_entries WHERE id IN (SELECT id FROM fixture_journals);
    DELETE FROM public.usdc_accounts WHERE competition_id='${comp}' OR owner_user_id IN (${userList});
    DELETE FROM public.points_ledger WHERE competition_id='${comp}';
    DELETE FROM public.points_wallets WHERE user_id IN (${users.map(u=>`'${u}'`).join(',')});
    DELETE FROM public.competition_score_breakdown WHERE competition_score_id IN (SELECT id FROM public.competition_scores WHERE competition_id='${comp}');
    DELETE FROM public.price_snapshots WHERE competition_id='${comp}';
    DELETE FROM public.market_job_runs WHERE competition_id='${comp}';
    DELETE FROM public.squad_coins WHERE squad_id IN (${squads.map(s=>`'${s}'`).join(',')});
    DELETE FROM public.competition_winner_approvals WHERE competition_id='${comp}';
    DELETE FROM public.admin_audit_logs WHERE target_id='${comp}';
    DELETE FROM public.competition_settlement_seals WHERE competition_id='${comp}';
    DELETE FROM public.competition_approval_batches WHERE competition_id='${comp}';
    DELETE FROM public.competition_admin_contributions WHERE competition_id='${comp}';
    DELETE FROM public.competition_scores WHERE competition_id='${comp}';
    DELETE FROM public.entries WHERE competition_id='${comp}';
    DELETE FROM public.squads WHERE competition_id='${comp}';
    DELETE FROM public.competitions WHERE id='${comp}';
    DELETE FROM public.coins WHERE id IN (${coins.flat().map(c=>`'${c}'`).join(',')});
    DELETE FROM public.wallet_accounts WHERE user_id IN (${userList});
    DELETE FROM public.profiles WHERE id IN (${userList});
    DELETE FROM auth.users WHERE id IN (${userList});
    COMMIT;`);
  for(const id of cleanupUsers) assert.ifError((await db.auth.admin.deleteUser(id)).error);
}

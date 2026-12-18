/** Actual receipt/ledger integration on isolated Anvil. Never connects to a public RPC. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createPublicClient, createWalletClient, http } from 'viem';
import { baseSepolia } from 'viem/chains';

export async function verifyLocalSettlementChain({ db, competitionId, users, wallet, paid, operator, squads, scoreAndApprove }) {
  const rpc = 'http://127.0.0.1:18548';
  assert.equal(new URL(rpc).hostname, '127.0.0.1');
  const timestamp = Math.floor(Date.now()/1000)-5*86400;
  const anvil = spawn('anvil',['--chain-id','84532','--port','18548','--timestamp',String(timestamp),'--silent'],{stdio:'ignore'});
  const client=createPublicClient({chain:baseSepolia,transport:http(rpc),cacheTime:0});
  const token='0x036CbD53842c5426634e7929541eC2318f3dCF7e';
  const artifact=name=>JSON.parse(fs.readFileSync(`contracts/out/${name}`,'utf8'));
  const usdc=artifact('CompetitionEscrow.t.sol/TestUSDC.json');
  const escrowArtifact=artifact('CompetitionEscrow.sol/CompetitionEscrow.json');
  try {
    for(let i=0;;i++){try{assert.equal(await client.getChainId(),84532);break;}catch{assert(i<60,'Anvil startup failed');await new Promise(r=>setTimeout(r,250));}}
    Object.assign(process.env,{BASE_SEPOLIA_RPC_URL:rpc,NEXT_PUBLIC_CHAIN_ID:'84532',NEXT_PUBLIC_ENABLE_MAINNET:'false'});
    // Native-address mock token exists only in this disposable Anvil instance.
    await client.request({method:'anvil_setCode',params:[token,usdc.deployedBytecode.object]});
    const adminIndex=paid?4:0;
    const stake=paid?10000000n:0n;
    const adminAmount=60000000n-4n*stake;
    const initial=paid?null:await scoreAndApprove();
    for(let i=0;i<6;i++) {
      await client.request({method:'anvil_impersonateAccount',params:[wallet(i)]});
      await client.request({method:'anvil_setBalance',params:[wallet(i),'0x3635c9adc5dea00000']});
    }
    const signer=i=>createWalletClient({account:wallet(i),chain:baseSepolia,transport:http(rpc)});
    const admin=signer(adminIndex);
    const deployment=await client.waitForTransactionReceipt({hash:await admin.deployContract({abi:escrowArtifact.abi,bytecode:escrowArtifact.bytecode.object,args:[token,wallet(8),wallet(adminIndex)]})});
    assert.equal(deployment.status,'success','Local escrow deployment');
    const escrow=deployment.contractAddress;assert(escrow);
    process.env.COMPETITION_ESCROW_ADDRESS=escrow;
    const send=async(i,functionName,args=[])=>{
      await client.simulateContract({account:wallet(i),address:escrow,abi:escrowArtifact.abi,functionName,args});
      const hash=await signer(i).writeContract({address:escrow,abi:escrowArtifact.abi,functionName,args});
      const receipt=await client.waitForTransactionReceipt({hash});assert.equal(receipt.status,'success',`Local ${functionName} receipt`);
      await client.request({method:'anvil_mine',params:['0xc']});
      return hash;
    };
    const sendToken=async(i,functionName,args)=>{
      const hash=await signer(i).writeContract({address:token,abi:usdc.abi,functionName,args});
      const receipt=await client.waitForTransactionReceipt({hash});
      assert.equal(receipt.status,'success',functionName);
      await client.request({method:'anvil_mine',params:['0xb']});
      return hash;
    };
    const balanceOf=address=>client.readContract({address:token,abi:usdc.abi,functionName:'balanceOf',args:[address]});
    const createHash=await send(adminIndex,'createCompetition',['Recovery receipt fixture',1,stake,50n,BigInt(timestamp+1000),BigInt(timestamp+2000),BigInt(timestamp+3000),BigInt(timestamp+4000)]);
    const service=await import('../backend/escrow/service.ts');
    const linked=await service.verifyAndLinkEscrowCompetition({competitionId,txHash:createHash,actorUserId:operator});assert(linked.ok,linked.error);
    const {verifyAndCreditBaseSepoliaDeposit}=await import('../backend/custodial-usdc/service.ts');
    const entry=await import('../backend/escrow/competition-entry.ts');
    if(paid) await sendToken(5,'mint',[wallet(5),4n*stake]);
    await client.request({method:'evm_setNextBlockTimestamp',params:[timestamp+1010]});await client.request({method:'evm_mine',params:[]});
    await send(adminIndex,'updateCompetitionStatus',[linked.escrowCompetitionId,1]);
    const confirmEntry=async(i,txHash,entryPlan,squadId)=>{
        const userId=users[i];
        const verified=await service.verifyAndRecordParticipantEscrowEntry({competitionId,txHash,participantUserId:userId});
        assert(verified.ok,verified.error);assert.equal(verified.squadId,squadId);assert.equal(verified.participantAddress.toLowerCase(),wallet(i));
        const replay=await entry.confirmInAppWalletCompetitionEntryToEscrow(entryPlan,txHash,{rpcUrl:rpc,expectedSquadId:squadId,expectedParticipantAddress:wallet(i)});
        assert(replay.ok,replay.error);
        const journal=await db.from('usdc_journal_entries').select('id').eq('competition_id',competitionId).eq('tx_hash',txHash).eq('entry_type','competition_pool_transfer').single();
        assert.ifError(journal.error);assert.equal(journal.data.id,replay.journalId);
        assert.equal(verified.platformFeeDeltaBaseUnits,500000n);assert.equal(await balanceOf(wallet(i)),0n);
        const row=await db.from('entries').select('status,tx_hash,entry_stake').eq('competition_id',competitionId).eq('user_id',userId).single();
        assert.ifError(row.error);assert.equal(row.data.status,'confirmed');assert.equal(row.data.tx_hash,txHash);assert.equal(BigInt(row.data.entry_stake),stake);
    };
    let confirmLastEntry;
    for(const [i,userId] of users.entries()) {
      const squadId=BigInt(`0x${squads[i].replaceAll('-','')}`);
      let entryPlan;
      if(paid) {
        const assigned=await db.rpc('assign_user_deposit_address',{p_user_id:userId,p_deposit_address:wallet(i),p_key_provider:'local_fixture'});
        assert.ifError(assigned.error);assert.equal(assigned.data,wallet(i));
        const deposit={txHash:await sendToken(5,'transfer',[wallet(i),stake]),recipientUserId:userId};
        const credited=await verifyAndCreditBaseSepoliaDeposit(deposit);assert(credited.ok,credited.error);
        assert.equal(credited.journalIds.length,1);
        assert.deepEqual((await verifyAndCreditBaseSepoliaDeposit(deposit)).journalIds,credited.journalIds);
        const account=await db.from('usdc_accounts').select('balance_base_units').eq('owner_user_id',userId).eq('account_type','user_available').single();
        assert.ifError(account.error);assert.equal(BigInt(account.data.balance_base_units),stake);
        const built=entry.buildInAppCompetitionEntryPlan({competitionId,userId,escrowAddress:escrow,escrowCompetitionId:linked.escrowCompetitionId,
          stakeBaseUnits:stake,minStakeBaseUnits:stake,maxStakeBaseUnits:stake,availableBalanceBaseUnits:stake});
        assert(built.ok,built.error);
        entryPlan=built.plan;
        const reserved=await entry.reserveInAppWalletCompetitionEntry(entryPlan);assert(reserved.ok,reserved.error);
        await sendToken(i,'approve',[escrow,stake]);
      }
      const txHash=await send(i,'enterCompetition',[linked.escrowCompetitionId,squadId]);
      if(paid) {
        // All four entered on time. Delay verification of the final receipt until scoring.
        if(i===users.length-1) confirmLastEntry=()=>confirmEntry(i,txHash,entryPlan,squadId);
        else await confirmEntry(i,txHash,entryPlan,squadId);
      }
    }
    assert.equal(await balanceOf(escrow),4n*stake);
    await sendToken(adminIndex,'mint',[wallet(adminIndex),adminAmount]);
    await sendToken(adminIndex,'approve',[escrow,adminAmount]);
    const fundHash=await send(adminIndex,'contributeAdminPrize',[linked.escrowCompetitionId,adminAmount]);
    if(!paid) {
      const removed=await db.from('competition_admin_contributions').delete().eq('competition_id',competitionId);assert.ifError(removed.error);
    }
    const funding=await service.verifyAndRecordAdminPrizeFunding({competitionId,txHash:fundHash,adminUserId:operator});assert(funding.ok,funding.error);assert.equal(funding.amountBaseUnits,adminAmount);assert(funding.journalId);
    const replay=await service.verifyAndRecordAdminPrizeFunding({competitionId,txHash:fundHash,adminUserId:operator});assert(replay.ok,replay.error);assert.equal(replay.journalId,funding.journalId);
    const lines=await db.from('usdc_ledger_lines').select('direction,amount_base_units').eq('journal_entry_id',funding.journalId);assert.ifError(lines.error);
    assert.equal(lines.data.filter(l=>l.direction==='debit').reduce((s,l)=>s+BigInt(l.amount_base_units),0n),adminAmount);
    assert.deepEqual(lines.data.filter(l=>l.direction==='credit').map(l=>BigInt(l.amount_base_units)).sort((a,b)=>a<b?-1:a>b?1:0),[adminAmount/20n,adminAmount*19n/20n]);
    assert.equal(await balanceOf(escrow),60000000n);
    await client.request({method:'evm_setNextBlockTimestamp',params:[timestamp+4001]});await client.request({method:'evm_mine',params:[]});
    for(const [index,status] of ['registration_closed','in_progress','completed'].entries()) {
      await send(adminIndex,'updateCompetitionStatus',[linked.escrowCompetitionId,index+2]);
      if(paid) assert.ifError((await db.from('competitions').update({status,current_participants:4}).eq('id',competitionId)).error);
    }
    if(paid) {
      const {runScheduledScoring}=await import('../backend/market-data/automation.ts');
      const incomplete=await runScheduledScoring(db,competitionId);
      assert.equal(incomplete.status,'failed');assert.match(incomplete.error,/pending entries/);
      const early=await db.from('competition_scores').select('id').eq('competition_id',competitionId);
      assert.ifError(early.error);assert.equal(early.data.length,0);
      await confirmLastEntry();
      console.log('PASS scoring waited for the final on-time entry, verified after competition completion');
    }
    const {approve,replace}=initial??await scoreAndApprove();
    const autoMode=await db.from('competitions').update({winner_selection_mode:'automatic'}).eq('id',competitionId);assert.ifError(autoMode.error);
    const automatic=await service.prepareEscrowSettlementForCompetition(competitionId);assert.equal(automatic.ok,false);assert.match(automatic.error,/approval/);
    const selectedMode=await db.from('competitions').update({winner_selection_mode:'admin_selected'}).eq('id',competitionId);assert.ifError(selectedMode.error);
    if(!paid) {
      const stale=await service.prepareEscrowSettlementForCompetition(competitionId);assert.equal(stale.ok,false);assert.match(stale.error,/stale/);
    }
    const replacement=await replace();assert(replacement.ok,replacement.error);
    const selected=await service.prepareEscrowSettlementForCompetition(competitionId);assert(selected.ok,selected.error);assert.deepEqual(selected.plan.winnerUserIds,users.slice(0,2));
    assert.deepEqual(selected.plan.amounts,replacement.plan.amounts);assert.equal(selected.plan.resultHash,replacement.plan.resultHash);
    const sealed=await approve();assert.equal(sealed.ok,false);assert.match(sealed.error,/sealed/);
    const plan=selected.plan;assert.equal(plan.platformFeeBaseUnits,3000000n);assert.equal(plan.totalDistributableBaseUnits,57000000n);
    const settlementHash=await send(adminIndex,'settleCompetition',[linked.escrowCompetitionId,plan.winners,plan.amounts,plan.cutoffTieCount,plan.resultHash]);
    const settlement=await service.verifyAndConfirmEscrowSettlement({competitionId,txHash:settlementHash,actorUserId:operator});assert(settlement.ok,settlement.error);assert.equal(settlement.totalDistributedBaseUnits,57000000n);
    for(const i of [0,1]) {
      const claimHash=await send(i,'claimPrize');
      const input={competitionId,txHash:claimHash,expectedType:'prize_claim',actorUserId:users[i]};
      const credit=await service.verifyAndRecordEscrowLifecycleTx(input);assert(credit.ok,credit.error);
      const duplicate=await service.verifyAndRecordEscrowLifecycleTx(input);assert(duplicate.ok,duplicate.error);
      if(paid) assert.equal((await verifyAndCreditBaseSepoliaDeposit({txHash:claimHash,recipientUserId:users[i]})).ok,false);
      assert.equal(await balanceOf(wallet(i)),plan.amounts[i]);
      const claims=await db.from('competition_prize_claims').select('credit_status,amount_base_units,credit_journal_entry_id').eq('competition_id',competitionId).eq('user_id',users[i]).single();assert.ifError(claims.error);assert.equal(claims.data.credit_status,'credited');
      assert.equal(BigInt(claims.data.amount_base_units),plan.amounts[i]);
      const balance=await db.from('usdc_accounts').select('balance_base_units').eq('owner_user_id',users[i]).eq('account_type','user_available').single();assert.ifError(balance.error);assert.equal(BigInt(balance.data.balance_base_units),BigInt(claims.data.amount_base_units));
    }
    const feeHash=await send(adminIndex,'claimPlatformFees',[linked.escrowCompetitionId]);
    const fee=await service.verifyAndRecordEscrowLifecycleTx({competitionId,txHash:feeHash,expectedType:'fee_claim',actorUserId:operator});
    assert(fee.ok,fee.error);assert.equal(await balanceOf(wallet(8)),3000000n);assert.equal(await balanceOf(escrow),0n);
    if(paid) {
      // A local participant sends the prize directly. MFA is a fixture assertion here.
      const destination=wallet(6);
      const amount=plan.amounts[1];
      const request=await db.rpc('request_usdc_withdrawal',{p_user_id:users[1],p_destination_address:destination,
        p_amount_base_units:String(amount),p_mfa_verified:true,p_idempotency_key:`fixture:${competitionId}:withdraw`});
      assert.ifError(request.error);
      const hash=await sendToken(1,'transfer',[destination,amount]);
      const {fetchVerifiedBaseSepoliaUsdcTransfers}=await import('../src/lib/custodial-usdc.ts');
      const transfers=await fetchVerifiedBaseSepoliaUsdcTransfers(hash,destination,rpc);
      assert.equal(transfers.length,1);
      const [event]=transfers;
      assert(event.receiptSuccess && event.confirmations>=12);assert.equal(event.fromAddress.toLowerCase(),wallet(1));
      assert.equal(event.toAddress.toLowerCase(),destination);assert.equal(event.amountBaseUnits,amount);
      const confirm=()=>db.rpc('confirm_usdc_withdrawal',{p_withdrawal_id:request.data,p_tx_hash:hash});
      const finalized=await confirm();assert.ifError(finalized.error);assert(finalized.data);assert.equal((await confirm()).data,finalized.data);
      assert.equal(await balanceOf(destination),amount);assert.equal(await balanceOf(wallet(1)),0n);
      const accounts=await db.from('usdc_accounts').select('owner_user_id,account_type,balance_base_units').in('owner_user_id',users);
      assert.ifError(accounts.error);assert.equal(accounts.data.filter(a=>a.account_type==='user_available').length,4);
      for(const a of accounts.data) assert.equal(BigInt(a.balance_base_units),a.owner_user_id===users[0]&&a.account_type==='user_available'?plan.amounts[0]:0n);
      const pools=await db.from('usdc_accounts').select('balance_base_units').eq('competition_id',competitionId);
      assert.ifError(pools.error);assert.equal(pools.data.length,2);assert(pools.data.every(a=>BigInt(a.balance_base_units)===0n));
      console.log('PASS four 10 USDC deposits and stakes, 20 admin, 3 fee, full second prize withdrawn from participant, duplicate confirmations reconciled');
    }
    console.log(JSON.stringify({ok:true,localOnly:true,paid,checks:['60 gross / 3 fee / 57 net','automatic and sealed replacement refused','approved hash and allocations','exact prize credits on replay','fee recipient and empty escrow']}));
  } finally { anvil.kill('SIGKILL'); }
}

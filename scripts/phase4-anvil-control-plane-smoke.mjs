/**
 * Phase 4 local-only Anvil + local Docker Supabase E2E smoke test:
 * Exercises REAL control-plane (createAdminChainTxIntent + requeueRetryableAdminTxIntent)
 * -> REAL intent-store (createIntentRecord + requeueRetryableIntentRecord)
 * -> local Docker Supabase chain_tx_intents
 * -> REAL Phase 3 worker (runWorkerOnce)
 * -> local Anvil CompetitionEscrow (create, fund, cancel).
 *
 * Safety: local Anvil only (local Anvil, Base Sepolia chainId 84532), local Docker Supabase only, Anvil dev keys only.
 * No .env.local, no staging/prod, no Base Sepolia/Mainnet.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import Module from 'node:module';
import path from 'node:path';
import { createPublicClient, createWalletClient, decodeEventLog, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { foundry } from 'viem/chains';
import { createClient } from '@supabase/supabase-js';

// Allow importing Next.js server-only modules inside this local CLI smoke script.
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'server-only') return {};
  return origLoad.apply(this, arguments);
};

const PORT = 18547;
const RPC_URL = `http://127.0.0.1:${PORT}`;
const CHAIN_ID = 84532;
const ADMIN_PK = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'; // Anvil #0
const FEE_RECIPIENT_PK = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d'; // Anvil #1

function loadArtifact(rel) {
  return JSON.parse(fs.readFileSync(path.join(process.cwd(), 'contracts', 'out', rel), 'utf8'));
}
function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
async function waitForAnvil(client) {
  for (let i = 0; i < 60; i++) {
    try {
      await client.getChainId();
      return;
    } catch {
      await sleep(250);
    }
  }
  throw new Error('anvil did not start');
}
function mustLocalSupabase(url) {
  const u = new URL(url);
  if (!['127.0.0.1', 'localhost', '::1'].includes(u.hostname)) {
    throw new Error('Refusing non-local Supabase URL');
  }
  if (/supabase\.co|supabase\.in/i.test(url)) {
    throw new Error('Refusing hosted Supabase URL');
  }
}
function psql(sql) {
  const r = spawnSync(
    'docker',
    ['exec', 'supabase_db_crypto-fantasy-league', 'psql', '-U', 'postgres', '-d', 'postgres', '-t', '-A', '-c', sql],
    { encoding: 'utf8' }
  );
  if (r.status !== 0) throw new Error(`psql failed: ${r.stderr || r.stdout}`);
  return String(r.stdout || '').trim();
}

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL || 'http://127.0.0.1:54321';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '';
  if (!serviceKey) throw new Error('SUPABASE_SERVICE_ROLE_KEY (local) is required');
  mustLocalSupabase(supabaseUrl);

  const env = {
    NODE_ENV: 'test',
    APP_ENV: 'local',
    NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'local-anon-placeholder',
    SUPABASE_URL: supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    SIGNING_CONTROL_PLANE_ALLOW_LOCAL: 'true',
    SIGNING_WORKER_ALLOW_LOCAL: 'true',
    SIGNING_WORKER_RPC_URL: RPC_URL,
    SIGNING_WORKER_CHAIN_ID: String(CHAIN_ID),
    SIGNING_WORKER_ID: `phase4-smoke-${Date.now()}`,
    SIGNING_WORKER_CONFIRMATIONS: '12',
    SIGNING_WORKER_TREASURY_PRIVATE_KEY: ADMIN_PK,
    SIGNING_WORKER_ESCROW_ADMIN_PRIVATE_KEY: ADMIN_PK,
  };
  Object.assign(process.env, env);
  if (psql("select count(*) from public.chain_tx_intents where chain_id=84532 and status not in ('confirmed','cancelled','failed');") !== '0') throw new Error('Refusing worker smoke with unrelated runnable local intents');
  const actorId = crypto.randomUUID();
  psql(`INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES('${actorId}','phase4-${actorId}@example.test','{}'); UPDATE public.profiles SET role='admin',status='active' WHERE id='${actorId}';`);

  const anvil = spawn('anvil', ['--chain-id', String(CHAIN_ID), '--port', String(PORT), '--silent'], { stdio: 'ignore' });
  try {
    const chain = { ...foundry, id: CHAIN_ID };
    const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });
    const minedTxs = new Set();
    const mineConfirmations = async (txHash) => {
      if (minedTxs.has(txHash)) return;
      minedTxs.add(txHash);
      for (let i = 0; i < 11; i++) {
        await fetch(RPC_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: i + 1, method: 'anvil_mine', params: [] }),
        });
      }
    };
    const runnerClient = new Proxy(publicClient, {
      get(target, prop) {
        if (prop === 'getTransactionReceipt') {
          return async (args) => {
            const receipt = await target.getTransactionReceipt(args);
            if (receipt) await mineConfirmations(String(receipt.transactionHash).toLowerCase());
            return receipt;
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    await waitForAnvil(publicClient);
    const admin = privateKeyToAccount(ADMIN_PK);
    const feeRecipient = privateKeyToAccount(FEE_RECIPIENT_PK);
    const wallet = createWalletClient({ account: admin, chain, transport: http(RPC_URL) });

    const usdcArt = loadArtifact('CompetitionEscrow.t.sol/TestUSDC.json');
    const escrowArt = loadArtifact('CompetitionEscrow.sol/CompetitionEscrow.json');
    const usdcReceipt = await publicClient.waitForTransactionReceipt({
      hash: await wallet.deployContract({ abi: usdcArt.abi, bytecode: usdcArt.bytecode.object, args: [] }),
    });
    const escrowReceipt = await publicClient.waitForTransactionReceipt({
      hash: await wallet.deployContract({
        abi: escrowArt.abi,
        bytecode: escrowArt.bytecode.object,
        args: [usdcReceipt.contractAddress, feeRecipient.address, admin.address],
      }),
    });
    const usdc = usdcReceipt.contractAddress;
    const escrow = escrowReceipt.contractAddress;
    if (!usdc || !escrow) throw new Error('deploy failed');

    process.env.SIGNING_WORKER_ESCROW_ADDRESS = escrow;
    process.env.SIGNING_WORKER_USDC_ADDRESS = usdc;

    // Mint & approve local TestUSDC for admin prize funding
    const mintHash = await wallet.writeContract({
      address: usdc,
      abi: usdcArt.abi,
      functionName: 'mint',
      args: [admin.address, 50_000_000n],
    });
    await publicClient.waitForTransactionReceipt({ hash: mintHash });
    const approveHash = await wallet.writeContract({
      address: usdc,
      abi: usdcArt.abi,
      functionName: 'approve',
      args: [escrow, 50_000_000n],
    });
    await publicClient.waitForTransactionReceipt({ hash: approveHash });


    const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const nowSec = Math.floor(Date.now() / 1000);
    const compId = crypto.randomUUID();
    const regOpensIso = new Date((nowSec + 60) * 1000).toISOString();
    const regClosesIso = new Date((nowSec + 600) * 1000).toISOString();
    const startsIso = new Date((nowSec + 1200) * 1000).toISOString();
    const endsIso = new Date((nowSec + 7200) * 1000).toISOString();
    const createdIntentIds = [];

    const insComp = await db.from('competitions').insert({
      id: compId,
      name: `Phase4 Smoke ${nowSec}`,
      frequency: 'weekly',
      entry_fee: 1000000,
      min_entry_stake: 1,
      max_entry_stake: 1,
      max_participants: 50,
      registration_opens_at: regOpensIso,
      registration_closes_at: regClosesIso,
      competition_starts_at: startsIso,
      competition_ends_at: endsIso,
      is_test: true,
    });
    if (insComp.error) throw new Error('Failed to create temp smoke competition: ' + insComp.error.message);

    try {
      const { createAdminChainTxIntent, requeueRetryableAdminTxIntent } = await import('../backend/signing/control-plane.ts');
      const { loadWorkerConfig } = await import('../backend/signing/worker/config.ts');
      const { LocalDevSignerAdapter } = await import('../backend/signing/worker/local-dev-signer.ts');
      const { SupabaseWorkerStore } = await import('../backend/signing/worker/intent-store-worker.ts');
      const { runWorkerOnce } = await import('../backend/signing/worker/runner.ts');

      const config = loadWorkerConfig(process.env);
      const signer = new LocalDevSignerAdapter(process.env);
      const store = new SupabaseWorkerStore();

      // 1. Create competition via REAL control plane + verify idempotency (no duplicate row)
      const createInput = {
        kind: 'escrow_create_competition',
        requestedBy: { userId: actorId, role: 'admin' },
        competitionId: compId,
        competitionName: `Phase4 Smoke ${nowSec}`,
        frequency: 1,
        entryFeeBaseUnits: '1000000',
        maxParticipants: 50,
        registrationOpensAt: regOpensIso,
        registrationClosesAt: regClosesIso,
        competitionStartsAt: startsIso,
        competitionEndsAt: endsIso,
        reason: 'phase4_anvil_smoke_create',
      };
      const c1 = await createAdminChainTxIntent(createInput);
      if (!c1.ok || !c1.created || !c1.intent) throw new Error('create intent failed: ' + JSON.stringify(c1));
      createdIntentIds.push(c1.intent.id);
      const c2 = await createAdminChainTxIntent(createInput);
      if (!c2.ok || c2.created !== false || c2.intent?.id !== c1.intent.id) {
        throw new Error('duplicate create intent not idempotent: ' + JSON.stringify(c2));
      }

      // Run worker -> executes createCompetition on Anvil
      await runWorkerOnce({ config, store, signer, publicClient: runnerClient, env: process.env });
      const createRow = (await db.from('chain_tx_intents').select('*').eq('id', c1.intent.id).single()).data;
      if (createRow.status !== 'confirmed' || !createRow.tx_hash) {
        throw new Error('create intent did not confirm: ' + JSON.stringify({ status: createRow.status, code: createRow.last_error_code, msg: createRow.last_error_safe }));
      }
      const createReceipt = await publicClient.getTransactionReceipt({ hash: createRow.tx_hash });
      const createdEv = createReceipt.logs
        .map((l) => { try { return decodeEventLog({ abi: escrowArt.abi, data: l.data, topics: l.topics }); } catch { return null; } })
        .find((e) => e?.eventName === 'CompetitionCreated');
      if (!createdEv) throw new Error('CompetitionCreated event missing');
      const escrowCompId = String(createdEv.args.competitionId);

      // Requeue guard must refuse confirmed intent (tx_hash present)
      const badRequeue = await requeueRetryableAdminTxIntent({
        intentId: createRow.id,
        requestedBy: { userId: actorId, role: 'admin' },
      });
      if (badRequeue.ok || badRequeue.code !== 'TX_HASH_PRESENT') {
        throw new Error('Expected TX_HASH_PRESENT requeue rejection: ' + JSON.stringify(badRequeue));
      }

      // 2. Fund prize pool via REAL control plane ('fundPrizePool' -> contributeAdminPrize)
      const fundRes = await createAdminChainTxIntent({
        kind: 'escrow_fund_prize_pool',
        requestedBy: { userId: actorId, role: 'admin' },
        competitionId: compId,
        escrowCompetitionId: escrowCompId,
        amountBaseUnits: '5000000',
        reason: 'phase4_anvil_smoke_fund',
      });
      if (!fundRes.ok || !fundRes.intent) throw new Error('fund intent failed: ' + JSON.stringify(fundRes));
      createdIntentIds.push(fundRes.intent.id);
      await runWorkerOnce({ config, store, signer, publicClient: runnerClient, env: process.env });
      const fundRow = (await db.from('chain_tx_intents').select('*').eq('id', fundRes.intent.id).single()).data;
      if (fundRow.status !== 'confirmed' || !fundRow.tx_hash) {
        throw new Error('fund intent did not confirm: ' + JSON.stringify({ status: fundRow.status, code: fundRow.last_error_code, msg: fundRow.last_error_safe }));
      }

      // 3. Cancel competition via REAL control plane (unlocks 100% refunds, 0% fee)
      const cancelRes = await createAdminChainTxIntent({
        kind: 'escrow_cancel_competition',
        requestedBy: { userId: actorId, role: 'admin' },
        competitionId: compId,
        escrowCompetitionId: escrowCompId,
        reason: 'phase4_anvil_smoke_cancel',
      });
      if (!cancelRes.ok || !cancelRes.intent) throw new Error('cancel intent failed: ' + JSON.stringify(cancelRes));
      createdIntentIds.push(cancelRes.intent.id);
      await runWorkerOnce({ config, store, signer, publicClient: runnerClient, env: process.env });
      const cancelRow = (await db.from('chain_tx_intents').select('*').eq('id', cancelRes.intent.id).single()).data;
      if (cancelRow.status !== 'confirmed' || !cancelRow.tx_hash) {
        throw new Error('cancel intent did not confirm: ' + JSON.stringify({ status: cancelRow.status, code: cancelRow.last_error_code, msg: cancelRow.last_error_safe }));
      }

      // 4. Safe requeue test: mark a synthetic retryable_failed row (no tx_hash) -> requeue -> pending
      const retryRowId = crypto.randomUUID();
      createdIntentIds.push(retryRowId);
      const insRetry = await db
        .from('chain_tx_intents')
        .insert({
          id: retryRowId,
          idempotency_key: `phase4-requeue-smoke-${retryRowId}`,
          kind: 'escrow_cancel_competition',
          status: 'retryable_failed',
          chain_id: CHAIN_ID,
          signer_ref_kind: 'platform_escrow_admin',
          signer_role: 'COMPETITION_ADMIN_ROLE',
          requested_by_user_id: actorId,
          requested_by_role: 'admin',
          to_address: escrow.toLowerCase(),
          expected_contract_address: escrow.toLowerCase(),
          function_name: 'cancelCompetition',
          args_json: [escrowCompId],
          value_wei: '0',
          payload_hash: '0x' + '22'.repeat(32),
          attempt_count: 1,
          max_attempts: 5,
          confirmations_required: 12,
          next_retry_at: new Date(Date.now() + 60_000).toISOString(),
          last_error_code: 'SUBMISSION_RETRYABLE',
          last_error_safe: 'Simulated transient RPC timeout',
        })
        .select('*')
        .single();
      if (insRetry.error) throw new Error('insert retry row failed: ' + insRetry.error.message);

      const requeued = await requeueRetryableAdminTxIntent({
        intentId: retryRowId,
        requestedBy: { userId: actorId, role: 'admin' },
      });
      if (!requeued.ok || requeued.intent?.status !== 'pending' || requeued.intent?.next_retry_at !== null) {
        throw new Error('requeue failed: ' + JSON.stringify(requeued));
      }

      console.log(
        JSON.stringify({
          ok: true,
          localOnly: true,
          chainId: CHAIN_ID,
          escrow,
          usdc,
          escrowCompetitionId: escrowCompId,
          create: { intentId: createRow.id, status: createRow.status, txHash: createRow.tx_hash, duplicateReused: !c2.created },
          fund: { intentId: fundRow.id, status: fundRow.status, txHash: fundRow.tx_hash },
          cancel: { intentId: cancelRow.id, status: cancelRow.status, txHash: cancelRow.tx_hash },
          requeue: { confirmedBlockedCode: badRequeue.code, retryableRequeuedStatus: requeued.intent.status },
        })
      );
    } finally {
      if (createdIntentIds.length > 0) {
        await db.from('chain_tx_intent_events').delete().in('intent_id', createdIntentIds);
        await db.from('chain_tx_intents').delete().in('id', createdIntentIds);
      }
      await db.from('competitions').delete().eq('id', compId);
    }
  } finally {
    psql(`DELETE FROM public.profiles WHERE id='${actorId}'; DELETE FROM auth.users WHERE id='${actorId}';`);
    anvil.kill('SIGKILL');
  }
}

main().catch((e) => {
  console.error(e?.stack || e);
  process.exit(1);
});

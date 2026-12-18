/**
 * Phase 3 local-only Anvil integration smoke test (REAL runner + DB).
 * Safety: local Anvil only, local Docker Supabase only, temp Anvil keys only.
 * No .env.local, no prod/staging, no Base Sepolia/Mainnet.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import { createPublicClient, createWalletClient, decodeEventLog, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { foundry } from 'viem/chains';
import { createClient } from '@supabase/supabase-js';
const originalLoad=Module._load;
Module._load=function(request){if(request==='server-only')return {};return originalLoad.apply(this,arguments);};

const PORT = 18546;
const RPC_URL = `http://127.0.0.1:${PORT}`;
const CHAIN_ID = 84532;
// Anvil default test keys (public, local-only)
const ADMIN_PK = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'; // 0xf39F...
const FEE_RECIPIENT_PK = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d'; // 0x7099...

function loadArtifact(rel) { return JSON.parse(fs.readFileSync(path.join(process.cwd(), 'contracts', 'out', rel), 'utf8')); }
function sleep(ms){ return new Promise((r) => setTimeout(r, ms)); }
async function waitForAnvil(client) {
  for (let i = 0; i < 60; i++) { try { await client.getChainId(); return; } catch { await sleep(250); } }
  throw new Error('anvil did not start');
}
function mustLocalSupabase(url) {
  const u = new URL(url);
  if (!['127.0.0.1', 'localhost', '::1'].includes(u.hostname)) throw new Error('Refusing non-local Supabase URL');
}
function psql(sql) {
  const r = spawnSync('docker', ['exec', 'supabase_db_crypto-fantasy-league', 'psql', '-U', 'postgres', '-d', 'postgres', '-t', '-A', '-c', sql], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`psql failed: ${r.stderr || r.stdout}`);
  return String(r.stdout || '').trim();
}

async function main() {
  const env = {
    NODE_ENV: 'test',
    APP_ENV: 'local',
    SIGNING_WORKER_ALLOW_LOCAL: 'true',
    SIGNING_WORKER_RPC_URL: RPC_URL,
    SIGNING_WORKER_CHAIN_ID: String(CHAIN_ID),
    SUPABASE_URL: process.env.SUPABASE_URL || 'http://127.0.0.1:54321',
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '',
    SIGNING_WORKER_ID: `phase3-smoke-${Date.now()}`,
    SIGNING_WORKER_CONFIRMATIONS: '12',
    SIGNING_WORKER_TREASURY_PRIVATE_KEY: ADMIN_PK,
    SIGNING_WORKER_ESCROW_ADMIN_PRIVATE_KEY: ADMIN_PK,
  };
  if (!env.SUPABASE_SERVICE_ROLE_KEY) throw new Error('SUPABASE_SERVICE_ROLE_KEY (local) is required');
  mustLocalSupabase(env.SUPABASE_URL);
  if (/supabase\.co|supabase\.in/i.test(env.SUPABASE_URL)) throw new Error('Refusing hosted Supabase URL');
  Object.assign(process.env, env);
  if (psql("select count(*) from public.chain_tx_intents where chain_id=84532 and status not in ('confirmed','cancelled','failed');") !== '0') throw new Error('Refusing worker smoke with unrelated runnable local intents');
  const intentId = crypto.randomUUID();

  const anvil = spawn('anvil', ['--chain-id', String(CHAIN_ID), '--port', String(PORT), '--silent'], { stdio: 'ignore' });
  try {
    const chain = { ...foundry, id: CHAIN_ID };
    const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });
    await waitForAnvil(publicClient);
    const admin = privateKeyToAccount(ADMIN_PK);
    const feeRecipient = privateKeyToAccount(FEE_RECIPIENT_PK);
    const wallet = createWalletClient({ account: admin, chain, transport: http(RPC_URL) });

    const usdcArt = loadArtifact('CompetitionEscrow.t.sol/TestUSDC.json');
    const escrowArt = loadArtifact('CompetitionEscrow.sol/CompetitionEscrow.json');
    const usdcReceipt = await publicClient.waitForTransactionReceipt({ hash: await wallet.deployContract({ abi: usdcArt.abi, bytecode: usdcArt.bytecode.object, args: [] }) });
    const escrowReceipt = await publicClient.waitForTransactionReceipt({ hash: await wallet.deployContract({ abi: escrowArt.abi, bytecode: escrowArt.bytecode.object, args: [usdcReceipt.contractAddress, feeRecipient.address, admin.address] }) });
    const usdc = usdcReceipt.contractAddress;
    const escrow = escrowReceipt.contractAddress;
    if (!usdc || !escrow) throw new Error('deploy failed');
    env.SIGNING_WORKER_ESCROW_ADDRESS = escrow;
    env.SIGNING_WORKER_USDC_ADDRESS = usdc;
    Object.assign(process.env, env);

    const db = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

    // Real worker+DB integration: insert a pending escrow_create_competition intent.
    const intentRow = {
      id: intentId,
      idempotency_key: `phase3-smoke-${intentId}`,
      kind: 'escrow_create_competition',
      status: 'pending',
      chain_id: CHAIN_ID,
      signer_ref_kind: 'platform_escrow_admin',
      signer_role: 'COMPETITION_ADMIN_ROLE',
      requested_by_role: 'admin',
      to_address: escrow.toLowerCase(),
      expected_contract_address: escrow.toLowerCase(),
      function_name: 'createCompetition',
      args_json: ['Phase3 Smoke', 1, '0', '100', '1000', '2000', '3000', '4000'],
      value_wei: '0',
      payload_hash: '0x' + '11'.repeat(32),
      expected_events_json: [{ name: 'CompetitionCreated', requiredArgs: { name: 'Phase3 Smoke' } }],
      metadata_json: { smoke: true },
      attempt_count: 0,
      max_attempts: 5,
      confirmations_required: 12,
    };
    const ins = await db.from('chain_tx_intents').insert(intentRow).select('*').single();
    if (ins.error) throw new Error('Cannot insert intent row: ' + ins.error.message);

    const { loadWorkerConfig } = await import('../backend/signing/worker/config.ts');
    const { LocalDevSignerAdapter } = await import('../backend/signing/worker/local-dev-signer.ts');
    const { SupabaseWorkerStore } = await import('../backend/signing/worker/intent-store-worker.ts');
    const { runWorkerOnce, processClaimedIntent } = await import('../backend/signing/worker/runner.ts');
    const config = loadWorkerConfig(process.env);
    const signer = new LocalDevSignerAdapter(process.env);
    const runnerPublic = createPublicClient({ chain, transport: http(RPC_URL) });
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
    const runnerClient = new Proxy(runnerPublic, {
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

    const realStore = new SupabaseWorkerStore();
    let finalizeCalls = 0; let releaseCalls = 0;
    const store = Object.create(realStore);
    store.rpcFinalizeWithdrawal = async (withdrawalId, txHash) => { finalizeCalls++; return realStore.rpcFinalizeWithdrawal(withdrawalId, txHash); };
    store.rpcReleaseWithdrawal = async (withdrawalId, reason) => { releaseCalls++; return realStore.rpcReleaseWithdrawal(withdrawalId, reason); };

    const first = await runWorkerOnce({ config, store, signer, publicClient: runnerClient, env: process.env });
    const after1 = (await db.from('chain_tx_intents').select('*').eq('id', intentId).single()).data;
    if (!after1?.tx_hash) throw new Error('No tx_hash after worker run: ' + JSON.stringify({ first, status: after1?.status, code: after1?.last_error_code, msg: after1?.last_error_safe }));
    if (after1.status !== 'confirmed') throw new Error('Intent not confirmed: ' + after1.status + ' code=' + after1.last_error_code + ' msg=' + after1.last_error_safe);
    const receipt = await publicClient.getTransactionReceipt({ hash: after1.tx_hash });
    if (receipt.status !== 'success') throw new Error('On-chain tx reverted');

    const decoded = receipt.logs.map((l) => { try { return decodeEventLog({ abi: escrowArt.abi, data: l.data, topics: l.topics }); } catch { return null; } }).find((e) => e?.eventName === 'CompetitionCreated');
    if (!decoded || decoded.args.name !== 'Phase3 Smoke') throw new Error('CompetitionCreated event missing/mismatch');

    // Duplicate processing: same row with tx_hash must not submit/change tx.
    const second = await processClaimedIntent(after1, { config, store, signer, publicClient: runnerClient, env: process.env });
    const after2 = (await db.from('chain_tx_intents').select('*').eq('id', intentId).single()).data;
    if ((after2.tx_hash || '').toLowerCase() !== after1.tx_hash.toLowerCase()) throw new Error('Duplicate processing changed tx_hash');
    if (after2.status !== 'confirmed') throw new Error('Duplicate processing changed status: ' + after2.status);

    const events = (await db.from('chain_tx_intent_events').select('event_type,tx_hash').eq('intent_id', intentId)).data || [];
    const submittedEvents = events.filter((e) => e.event_type === 'submitted');
    if (submittedEvents.length !== 1) throw new Error('Expected exactly 1 submitted event, got ' + submittedEvents.length);

    // Exactly-once ledger accounting (DB): local-only withdrawal finalize called twice must yield one journal entry.
    const profileId = crypto.randomUUID();
    const withdrawalId = crypto.randomUUID();
    const txHash = after1.tx_hash.toLowerCase();
    psql(`BEGIN; DO $$ DECLARE first_result uuid; second_result uuid; BEGIN
      INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES('${profileId}','phase3-${profileId}@example.test','{}');
      PERFORM public.ensure_usdc_account('user_available','${profileId}'::uuid,null);
      PERFORM public.ensure_usdc_account('withdrawal_pending','${profileId}'::uuid,null);
      PERFORM public.ensure_usdc_account('external_chain_settlement',null,null);
      UPDATE public.usdc_accounts SET balance_base_units=1000000 WHERE account_type='withdrawal_pending' AND owner_user_id='${profileId}';
      INSERT INTO public.usdc_withdrawals(id,user_id,destination_address,amount_base_units,chain_id,status,mfa_verified,idempotency_key)
      VALUES('${withdrawalId}','${profileId}','0x70997970c51812dc3a010c7d01b50e0d17dc79c8',1000000,84532,'broadcasted',true,'phase3-smoke-${withdrawalId}');
      first_result:=public.confirm_usdc_withdrawal('${withdrawalId}','${txHash}');
      second_result:=public.confirm_usdc_withdrawal('${withdrawalId}','${txHash}');
      IF first_result IS NULL OR first_result<>second_result THEN RAISE EXCEPTION 'Withdrawal replay not idempotent'; END IF;
      IF NOT EXISTS(SELECT 1 FROM public.usdc_withdrawals WHERE id='${withdrawalId}' AND status='confirmed' AND tx_hash='${txHash}') THEN RAISE EXCEPTION 'Withdrawal not confirmed'; END IF;
      IF (SELECT count(*) FROM public.usdc_journal_entries WHERE idempotency_key='withdraw_confirm:${withdrawalId}')<>1 THEN RAISE EXCEPTION 'Duplicate withdrawal journal'; END IF;
      END $$; ROLLBACK;`);

    console.log(JSON.stringify({
      ok: true,
      localOnly: true,
      rpc: RPC_URL,
      chainId: CHAIN_ID,
      usdc,
      escrow,
      txHash: after1.tx_hash,
      intentStatus: after2.status,
      event: 'CompetitionCreated',
      firstRunCount: first.length,
      duplicateOutcome: second.outcome,
      submittedEventCount: submittedEvents.length,
      finalizeCalls,
      releaseCalls,
      ledger: { withdrawalStatus: 'confirmed', journalCount: 1, idempotent: true, isolatedFixtureRolledBack: true }
    }));
  } finally {
    psql(`DELETE FROM public.chain_tx_intent_events WHERE intent_id='${intentId}'; DELETE FROM public.chain_tx_intents WHERE id='${intentId}';`);
    anvil.kill('SIGKILL');
  }
}
main().catch((e) => { console.error(e?.stack || e); process.exit(1); });

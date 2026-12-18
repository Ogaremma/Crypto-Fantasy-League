/**
 * Hosted treasury-signer engine E2E against LOCAL Postgres + LOCAL Anvil.
 *
 * Runs the SAME engine code that the Cloudflare Worker entrypoint calls
 * (workers/treasury-signer/src/engine.ts) against:
 * - Local Supabase PostgREST + PostgreSQL (127.0.0.1:54321 / 54322)
 * - Local Anvil (chainId 84532) with TestUSDC etched at the canonical Base Sepolia USDC address
 *
 * Strictly local. Never touches Base Sepolia, Base Mainnet, or hosted Supabase.
 * Never prints secrets.
 */
import crypto from 'node:crypto';
import { execSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { createPublicClient, createWalletClient, http, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';

const ANVIL_PORT = 18546;
const RPC_URL = `http://127.0.0.1:${ANVIL_PORT}`;
const CHAIN_ID = 84532;
const BASE_SEPOLIA_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

// Public deterministic Anvil keys — local only.
const TREASURY_PK = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';

const results = [];
function check(name, passed, detail = '') {
  results.push({ name, passed, detail });
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

function localSupabaseStatus() {
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', 'npx supabase status -o json'], {
    encoding: 'utf8',
    timeout: 120_000,
  });
  if (r.status !== 0) throw new Error(`supabase status failed: ${r.stderr || r.stdout}`);
  const raw = String(r.stdout || '');
  const parsed = JSON.parse(raw.slice(raw.indexOf('{')));
  const url = parsed.API_URL;
  const serviceKey = parsed.SERVICE_ROLE_KEY || parsed.SECRET_KEY;
  if (!url || !/^http:\/\/(127\.0\.0\.1|localhost):\d+/.test(url)) {
    throw new Error(`Refusing non-local Supabase URL: ${url}`);
  }
  if (!serviceKey) throw new Error('Local service role key unavailable');
  return { url, serviceKey };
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

function loadArtifact(rel) {
  return JSON.parse(fs.readFileSync(path.join(process.cwd(), 'contracts', 'out', rel), 'utf8'));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitForAnvil(client) {
  for (let i = 0; i < 80; i++) {
    try {
      if ((await client.getChainId()) === CHAIN_ID) return;
    } catch {
      // retry
    }
    await sleep(250);
  }
  throw new Error('Anvil did not start');
}

function sqlList(ids) {
  return ids.map((id) => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error(`Invalid uuid ${id}`);
    return `'${id}'::uuid`;
  }).join(',');
}

async function cleanup({ admin, userId, intentIds, withdrawalIds }) {
  const sql = `
BEGIN;
SET LOCAL session_replication_role = replica;
CREATE TEMP TABLE _intents (id UUID PRIMARY KEY) ON COMMIT DROP;
${intentIds.length ? `INSERT INTO _intents VALUES ${intentIds.map((i) => `('${i}'::uuid)`).join(',')};` : ''}
CREATE TEMP TABLE _withdrawals (id UUID PRIMARY KEY, reserve_journal_entry_id UUID, settlement_journal_entry_id UUID) ON COMMIT DROP;
${withdrawalIds.length
    ? `INSERT INTO _withdrawals SELECT id, reserve_journal_entry_id, settlement_journal_entry_id FROM public.usdc_withdrawals WHERE id IN (${sqlList(withdrawalIds)});`
    : ''}
CREATE TEMP TABLE _journals (id UUID PRIMARY KEY) ON COMMIT DROP;
INSERT INTO _journals SELECT reserve_journal_entry_id FROM _withdrawals WHERE reserve_journal_entry_id IS NOT NULL
UNION SELECT settlement_journal_entry_id FROM _withdrawals WHERE settlement_journal_entry_id IS NOT NULL;
UPDATE public.usdc_withdrawals SET reserve_journal_entry_id = NULL, settlement_journal_entry_id = NULL WHERE id IN (SELECT id FROM _withdrawals);
UPDATE public.usdc_accounts a SET balance_base_units=a.balance_base_units-d.delta FROM
  (SELECT account_id,sum(CASE WHEN direction='credit' THEN amount_base_units ELSE -amount_base_units END) delta
   FROM public.usdc_ledger_lines WHERE journal_entry_id IN (SELECT id FROM _journals) GROUP BY account_id) d
  WHERE a.id=d.account_id AND a.account_type='external_chain_settlement';
DELETE FROM public.usdc_ledger_lines WHERE journal_entry_id IN (SELECT id FROM _journals);
DELETE FROM public.usdc_journal_entries WHERE id IN (SELECT id FROM _journals);
DELETE FROM public.chain_tx_intent_events WHERE intent_id IN (SELECT id FROM _intents);
DELETE FROM public.chain_tx_intents WHERE id IN (SELECT id FROM _intents);
DELETE FROM public.usdc_withdrawals WHERE id IN (SELECT id FROM _withdrawals);
DELETE FROM public.usdc_deposit_addresses WHERE user_id = '${userId}'::uuid;
DELETE FROM public.wallet_accounts WHERE user_id = '${userId}'::uuid;
DELETE FROM public.usdc_accounts WHERE owner_user_id = '${userId}'::uuid;
DELETE FROM public.profiles WHERE id = '${userId}'::uuid;
COMMIT;
`;
  try {
    execSync('docker exec -i supabase_db_crypto-fantasy-league psql -v ON_ERROR_STOP=1 -U postgres -d postgres', {
      input: sql,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    console.error('cleanup SQL failed:', err.stderr?.toString() || err.message);
  }
  await admin.auth.admin.deleteUser(userId).catch(() => undefined);
}

async function main() {
  const { url: SUPABASE_URL, serviceKey: SERVICE_KEY } = localSupabaseStatus();
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

  const runnable = Number(
    psql(
      `SELECT count(*) FROM public.chain_tx_intents WHERE chain_id = ${CHAIN_ID} AND status IN ('pending','claimed','processing','retryable_failed');`
    )
  );
  if (runnable !== 0) throw new Error(`Refusing to run with ${runnable} unrelated runnable local intent(s)`);

  const { runTreasuryBatch } = await import('../workers/treasury-signer/src/engine');
  const { PostgrestStore } = await import('../workers/treasury-signer/src/store');

  const treasury = privateKeyToAccount(TREASURY_PK);
  const runId = crypto.randomUUID().replaceAll('-', '').slice(0, 10);
  const destination = privateKeyToAccount(`0x${crypto.randomBytes(32).toString('hex')}`).address;

  const intentIds = [];
  const withdrawalIds = [];
  let userId = null;
  let anvil = null;

  try {
    const usdcArt = loadArtifact('CompetitionEscrow.t.sol/TestUSDC.json');
    anvil = spawn('anvil', ['--chain-id', String(CHAIN_ID), '--port', String(ANVIL_PORT), '--silent'], {
      stdio: 'ignore',
    });
    const chain = { ...baseSepolia, id: CHAIN_ID };
    const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });
    await waitForAnvil(publicClient);
    const treasuryWallet = createWalletClient({ account: treasury, chain, transport: http(RPC_URL) });

    await publicClient.request({ method: 'anvil_setCode', params: [BASE_SEPOLIA_USDC, usdcArt.deployedBytecode.object] });
    const decimals = await publicClient.readContract({
      address: BASE_SEPOLIA_USDC,
      abi: usdcArt.abi,
      functionName: 'decimals',
    });
    check('Local Anvil USDC etched at canonical Base Sepolia address', decimals === 6, BASE_SEPOLIA_USDC);

    await publicClient.waitForTransactionReceipt({
      hash: await treasuryWallet.writeContract({
        address: BASE_SEPOLIA_USDC,
        abi: usdcArt.abi,
        functionName: 'mint',
        args: [treasury.address, 100_000_000n],
      }),
    });
    await publicClient.waitForTransactionReceipt({
      hash: await treasuryWallet.sendTransaction({ to: destination, value: parseEther('1') }),
    });
    check('Funded local treasury with 100 test USDC', true, treasury.address);

    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: `treasury-e2e-${runId}@test.local`,
      password: `pw-${runId}-Aa1!`,
      email_confirm: true,
    });
    if (createErr || !created?.user) throw new Error(createErr?.message || 'createUser failed');
    userId = created.user.id;
    await admin.from('profiles').upsert({
      id: userId,
      username: `t_${runId}`.slice(0, 20),
      display_name: 'Treasury E2E',
      role: 'user',
      status: 'active',
    });

    const { data: availableAccId, error: accErr } = await admin.rpc('ensure_usdc_account', {
      p_account_type: 'user_available',
      p_owner_user_id: userId,
      p_competition_id: null,
    });
    if (accErr || !availableAccId) throw new Error(accErr?.message || 'ensure_usdc_account failed');
    const { error: seedErr } = await admin
      .from('usdc_accounts')
      .update({ balance_base_units: 100_000_000 })
      .eq('id', availableAccId);
    if (seedErr) throw new Error(`seed balance failed: ${seedErr.message}`);

    async function requestWithdrawal(amountBaseUnits, dest, keyTag) {
      const { data: wid, error } = await admin.rpc('request_usdc_withdrawal', {
        p_user_id: userId,
        p_destination_address: dest,
        p_amount_base_units: String(amountBaseUnits),
        p_mfa_verified: true,
        p_idempotency_key: `e2e:${runId}:${keyTag}`,
      });
      if (error || !wid) throw new Error(error?.message || 'request_usdc_withdrawal failed');
      withdrawalIds.push(wid);
      return wid;
    }

    async function createIntent({ withdrawalId, recipient, amountBaseUnits, keyTag }) {
      const { data, error } = await admin.rpc('create_chain_tx_intent', {
        p_idempotency_key: `treasury-e2e:${runId}:${keyTag}`,
        p_kind: 'usdc_transfer',
        p_chain_id: CHAIN_ID,
        p_signer_ref_kind: 'platform_treasury',
        p_signer_role: null,
        p_signer_user_id: null,
        p_signer_wallet_account_id: null,
        p_signer_address: treasury.address,
        p_requested_by_user_id: userId,
        p_requested_by_role: 'user',
        p_to_address: BASE_SEPOLIA_USDC,
        p_token_address: BASE_SEPOLIA_USDC,
        p_expected_contract_address: null,
        p_function_name: 'transfer',
        p_args_json: [recipient, String(amountBaseUnits)],
        p_value_wei: '0',
        p_amount_base_units: String(amountBaseUnits),
        p_payload_hash: `0x${'22'.repeat(32)}`,
        p_expected_events_json: [],
        p_related_competition_id: null,
        p_related_withdrawal_id: withdrawalId,
        p_related_escrow_competition_id: null,
        p_metadata_json: { e2e: true },
      });
      if (error || !data?.id) throw new Error(error?.message || 'create_chain_tx_intent failed');
      intentIds.push(data.id);
      return data;
    }

    const runtime = {
      supabaseUrl: SUPABASE_URL,
      serviceRoleKey: SERVICE_KEY,
      rpcUrl: RPC_URL,
      privateKey: TREASURY_PK,
      treasuryAddress: treasury.address,
      capBaseUnits: 1_000_000_000n,
      confirmationsRequired: 12,
      workerId: `treasury-e2e-${runId}`,
      leaseSeconds: 60,
      maxBatch: 5,
    };
    const localStore = new PostgrestStore(SUPABASE_URL, SERVICE_KEY, fetch);
    const deps = { store: localStore, receiptTimeoutMs: 30_000, receiptPollMs: 300 };

    // 1. Happy path: withdrawal -> reserved -> intent -> hosted engine signs/broadcasts -> confirmed ledger.
    const w1 = await requestWithdrawal(15_000_000n, destination, 'happy');
    const intent1 = await createIntent({
      withdrawalId: w1,
      recipient: destination,
      amountBaseUnits: 15_000_000n,
      keyTag: 'happy',
    });
    const early = await runTreasuryBatch(runtime, deps);
    const earlyResult = early.find(r => r.intentId === intent1.id);
    const premature = await admin.rpc('release_usdc_withdrawal_reservation', {
      p_withdrawal_id: w1, p_failure_reason: 'Local confirmation gate test',
    });
    check('One confirmation holds reservation and rejects cancellation',
      earlyResult?.reason === 'CONFIRMATIONS_PENDING' && !!premature.error, earlyResult?.reason);
    await publicClient.request({ method: 'anvil_mine', params: ['0xb'] });
    await admin.from('chain_tx_intents').update({next_retry_at: null}).eq('id',intent1.id);
    const first = await runTreasuryBatch(runtime, deps);
    const confirmed1 = first.find((r) => r.intentId === intent1.id);
    const row1 = (await admin.from('chain_tx_intents').select('*').eq('id', intent1.id).single()).data;
    const receipt = row1?.tx_hash
      ? await publicClient.getTransactionReceipt({ hash: row1.tx_hash })
      : null;
    const treasuryBal = await publicClient.readContract({
      address: BASE_SEPOLIA_USDC,
      abi: usdcArt.abi,
      functionName: 'balanceOf',
      args: [treasury.address],
    });
    const destBal = await publicClient.readContract({
      address: BASE_SEPOLIA_USDC,
      abi: usdcArt.abi,
      functionName: 'balanceOf',
      args: [destination],
    });
    check(
      '1. Hosted engine confirmed a real local transfer (15 USDC)',
      confirmed1?.outcome === 'confirmed' && row1?.status === 'confirmed' && receipt?.status === 'success' &&
        row1?.observed_confirmations >= 12 && earlyResult?.txHash === row1.tx_hash,
      `tx=${(row1?.tx_hash || '').slice(0, 14)}…, treasury=${treasuryBal}, dest=${destBal}`
    );
    check(
      '2. On-chain balances reconcile (treasury 85, destination 15)',
      treasuryBal === 85_000_000n && destBal === 15_000_000n,
      `treasury=${treasuryBal}, dest=${destBal}`
    );

    const withdrawal1 = (await admin.from('usdc_withdrawals').select('*').eq('id', w1).single()).data;
    const accounts = (await admin
      .from('usdc_accounts')
      .select('account_type, balance_base_units')
      .eq('owner_user_id', userId)).data || [];
    const available = accounts.find((a) => a.account_type === 'user_available')?.balance_base_units;
    const pending = accounts.find((a) => a.account_type === 'withdrawal_pending')?.balance_base_units;
    check(
      '3. Ledger finalized exactly once (withdrawal confirmed, available 85, pending 0)',
      withdrawal1?.status === 'confirmed' &&
        withdrawal1?.tx_hash?.toLowerCase() === row1?.tx_hash?.toLowerCase() &&
        String(available) === '85000000' &&
        String(pending ?? '0') === '0',
      `status=${withdrawal1?.status}, available=${available}, pending=${pending}`
    );

    const events1 = (await admin
      .from('chain_tx_intent_events')
      .select('event_type')
      .eq('intent_id', intent1.id)).data || [];
    check(
      '4. Audit trail shows exactly one submitted event',
      events1.filter((e) => e.event_type === 'submitted').length === 1,
      `events=${events1.map((e) => e.event_type).join(',')}`
    );

    const replay = await runTreasuryBatch(runtime, deps);
    const events1b = (await admin
      .from('chain_tx_intent_events')
      .select('event_type')
      .eq('intent_id', intent1.id)).data || [];
    check(
      '5. Replay run does not re-submit or double-finalize',
      replay.length === 0 && events1b.filter((e) => e.event_type === 'submitted').length === 1,
      `claimed=${replay.length}`
    );

    const lostId = await requestWithdrawal(1_000_000n, destination, 'lost-response');
    const lostIntent = await createIntent({withdrawalId:lostId, recipient:destination, amountBaseUnits:1_000_000n, keyTag:'lost-response'});
    const localWallet = createWalletClient({chain, transport:http(RPC_URL)});
    let sends = 0;
    const lostDeps = {...deps, walletClient:{sendRawTransaction:async input=>{
      sends++;
      await localWallet.sendRawTransaction(input);
      throw new Error('Simulated lost response');
    }}};
    const [unknown] = await runTreasuryBatch(runtime, lostDeps);
    const reserved = await admin.from('usdc_withdrawals').select('tx_hash,status').eq('id',lostId).single();
    check('Lost RPC response preserves hash and reservation', unknown?.reason==='BROADCAST_UNCERTAIN' &&
      !!unknown.txHash && reserved.data?.tx_hash===unknown.txHash && reserved.data.status==='queued', unknown?.reason);
    await publicClient.request({method:'anvil_mine',params:['0xb']});
    await admin.from('chain_tx_intents').update({next_retry_at:null}).eq('id',lostIntent.id);
    const finalize = localStore.finalizeWithdrawal.bind(localStore);
    localStore.finalizeWithdrawal = async (...args) => {
      await finalize(...args);
      throw new Error('Simulated lost ledger response');
    };
    const [interrupted] = await runTreasuryBatch(runtime,lostDeps);
    const journal = async () => (await admin.from('usdc_withdrawals').select('settlement_journal_entry_id')
      .eq('id', lostId).single()).data?.settlement_journal_entry_id;
    const committedId = await journal();
    localStore.finalizeWithdrawal = finalize;
    await admin.from('chain_tx_intents').update({next_retry_at:null}).eq('id',lostIntent.id);
    const [recovered] = await runTreasuryBatch(runtime,lostDeps);
    check('Lost ledger response reuses the committed journal', interrupted?.reason==='LEDGER_FINALIZE_FAILED' &&
      !!committedId && (await journal())===committedId && recovered?.outcome==='confirmed', recovered?.reason);
    check('Recovery reconciles the original hash without a second transfer', sends===1 && recovered?.outcome==='confirmed' &&
      recovered.txHash===unknown.txHash, recovered?.reason);

    // 2. Tampered recipient: intent args diverge from withdrawal destination -> blocked, no broadcast.
    const w2 = await requestWithdrawal(5_000_000n, destination, 'tamper');
    const tamperRecipient = '0x3333333333333333333333333333333333333333';
    const intent2 = await createIntent({
      withdrawalId: w2,
      recipient: tamperRecipient,
      amountBaseUnits: 5_000_000n,
      keyTag: 'tamper',
    });
    const second = await runTreasuryBatch(runtime, deps);
    const row2 = (await admin.from('chain_tx_intents').select('*').eq('id', intent2.id).single()).data;
    const withdrawal2 = (await admin.from('usdc_withdrawals').select('*').eq('id', w2).single()).data;
    check(
      '6. Tampered intent recipient is blocked before signing (no tx, funds still reserved)',
      second.find((r) => r.intentId === intent2.id)?.outcome === 'blocked' &&
        row2?.status === 'blocked' &&
        !row2?.tx_hash &&
        withdrawal2?.status === 'signing_disabled',
      `code=${row2?.last_error_code}`
    );
    await admin.rpc('release_usdc_withdrawal_reservation', {
      p_withdrawal_id: w2,
      p_failure_reason: 'E2E tamper case',
    });

    // 3. Cap enforcement: 1,500 USDC intent rejected although the ledger balance allows it.
    const { data: availAcc2 } = await admin.rpc('ensure_usdc_account', {
      p_account_type: 'user_available',
      p_owner_user_id: userId,
      p_competition_id: null,
    });
    await admin.from('usdc_accounts').update({ balance_base_units: 2_000_000_000 }).eq('id', availAcc2);
    const w3 = await requestWithdrawal(1_500_000_000n, destination, 'cap');
    const intent3 = await createIntent({
      withdrawalId: w3,
      recipient: destination,
      amountBaseUnits: 1_500_000_000n,
      keyTag: 'cap',
    });
    const third = await runTreasuryBatch(runtime, deps);
    const row3 = (await admin.from('chain_tx_intents').select('*').eq('id', intent3.id).single()).data;
    check(
      '7. Per-transaction cap (1,000 USDC) blocks a 1,500 USDC intent with no broadcast',
      third.find((r) => r.intentId === intent3.id)?.outcome === 'blocked' &&
        row3?.status === 'blocked' &&
        row3?.last_error_code === 'SPENDING_LIMIT_EXCEEDED',
      `code=${row3?.last_error_code}`
    );
    await admin.rpc('release_usdc_withdrawal_reservation', {
      p_withdrawal_id: w3,
      p_failure_reason: 'E2E cap case',
    });

    // 4. Store uses PostgREST exactly like the deployed Worker (same headers/payloads).
    const store = new PostgrestStore(SUPABASE_URL, SERVICE_KEY, fetch);
    const claimedNow = await store.claimBatch(`probe-${runId}`, 1, 30);
    check('8. PostgREST store claim RPC works (no runnable intents left)', claimedNow.length === 0, `claimed=${claimedNow.length}`);
  } finally {
    if (anvil) anvil.kill('SIGKILL');
    if (userId) await cleanup({ admin, userId, intentIds, withdrawalIds });
    const leftovers = userId
      ? Number(psql(`SELECT count(*) FROM public.usdc_accounts WHERE owner_user_id = '${userId}'::uuid;`))
      : 0;
    check('9. Fixtures cleaned up (no ledger rows left for the test user)', leftovers === 0, `accounts=${leftovers}`);
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\n=== HOSTED TREASURY SIGNER E2E: ${results.length - failed.length}/${results.length} passed, ${failed.length} failed ===`);
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : String(err));
  process.exitCode = 1;
});

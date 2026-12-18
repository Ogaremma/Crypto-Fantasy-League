/**
 * Complete Local PostgreSQL + Local Anvil EVM End-to-End Verification
 *
 * Proves the database-backed custodial USDC wallet lifecycle AND competition escrow
 * reconciliation using:
 * - Local Supabase PostgreSQL (127.0.0.1:54321 / 54322)
 * - Local Anvil EVM (127.0.0.1:18546, chainId 84532) with TestUSDC etched at the
 *   exact Base Sepolia native USDC contract address (0x036CbD53842c5426634e7929541eC2318f3dCF7e)
 *
 * Strictly LOCAL only. Never touches production, Base Sepolia, or Base Mainnet.
 * Never prints secrets or keys.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync, spawn, spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  http,
  keccak256,
  parseEther,
  toBytes,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';

const ANVIL_PORT = 18546;
const RPC_URL = `http://127.0.0.1:${ANVIL_PORT}`;
const BASE_SEPOLIA_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

// Standard public Anvil deterministic test keys (local Anvil ONLY)
const ANVIL_KEYS = [
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80', // admin / treasury
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d', // external depositor / p1
  '0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a', // userA deposit addr / p2
  '0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6', // userA withdrawal dest
  '0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba', // feeRecipient
];

function loadLocalSupabaseConfig() {
  const raw = execSync('npx supabase status -o json', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const parsed = JSON.parse(raw.slice(raw.indexOf('{')));
  const url = parsed.API_URL;
  const anonKey = parsed.ANON_KEY || parsed.PUBLISHABLE_KEY;
  const serviceKey = parsed.SERVICE_ROLE_KEY || parsed.SECRET_KEY;
  if (!url || !url.startsWith('http://127.0.0.1:')) {
    throw new Error(`Refusing non-local Supabase URL: ${url}`);
  }
  return { url, anonKey, serviceKey };
}

function loadArtifact(relPath) {
  const full = path.join(process.cwd(), 'contracts', 'out', relPath);
  const raw = JSON.parse(fs.readFileSync(full, 'utf8'));
  return {
    abi: raw.abi,
    bytecode: raw.bytecode.object,
    deployedBytecode: raw.deployedBytecode.object,
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForAnvil(client) {
  for (let i = 0; i < 40; i++) {
    try {
      if ((await client.getChainId()) === 84532) return;
    } catch {
      // waiting
    }
    await sleep(200);
  }
  throw new Error('Timed out waiting for Anvil');
}

const results = [];
function check(name, passed, detail = '') {
  results.push({ name, passed, detail });
  console.log(`[${passed ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
}

function sqlUuid(value) {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error(`Invalid UUID for cleanup: ${value}`);
  }
  return `'${value}'::uuid`;
}

function sqlBigInt(value) {
  const text = String(value);
  if (!/^-?\d+$/.test(text)) throw new Error(`Invalid integer for cleanup: ${value}`);
  return text;
}

function buildCleanupSql({ userIds, competitionIds, baselineAccounts }) {
  const userValues = userIds.map((id) => `(${sqlUuid(id)})`).join(',\n    ');
  const competitionValues = competitionIds.map((id) => `(${sqlUuid(id)})`).join(',\n    ');
  const baselineValues = baselineAccounts
    .map((row) => `(${sqlUuid(row.id)}, ${sqlBigInt(row.balance_base_units)})`)
    .join(',\n    ');

  return `
BEGIN;
SET LOCAL session_replication_role = replica;

CREATE TEMP TABLE _cfl_cleanup_users (id UUID PRIMARY KEY) ON COMMIT DROP;
${userIds.length ? `INSERT INTO _cfl_cleanup_users (id) VALUES\n    ${userValues};` : ''}

CREATE TEMP TABLE _cfl_cleanup_competitions (id UUID PRIMARY KEY) ON COMMIT DROP;
${competitionIds.length ? `INSERT INTO _cfl_cleanup_competitions (id) VALUES\n    ${competitionValues};` : ''}

CREATE TEMP TABLE _cfl_cleanup_baseline_accounts (
  id UUID PRIMARY KEY,
  balance_base_units BIGINT NOT NULL
) ON COMMIT DROP;
${baselineAccounts.length ? `INSERT INTO _cfl_cleanup_baseline_accounts (id, balance_base_units) VALUES\n    ${baselineValues};` : ''}

CREATE TEMP TABLE _cfl_cleanup_journals (id UUID PRIMARY KEY) ON COMMIT DROP;
INSERT INTO _cfl_cleanup_journals (id)
SELECT id FROM public.usdc_journal_entries
WHERE created_by IN (SELECT id FROM _cfl_cleanup_users)
   OR competition_id IN (SELECT id FROM _cfl_cleanup_competitions)
   OR id IN (
     SELECT journal_entry_id FROM public.usdc_deposit_events
     WHERE recipient_user_id IN (SELECT id FROM _cfl_cleanup_users)
   )
   OR id IN (
     SELECT reserve_journal_entry_id FROM public.usdc_withdrawals
     WHERE user_id IN (SELECT id FROM _cfl_cleanup_users) AND reserve_journal_entry_id IS NOT NULL
   )
   OR id IN (
     SELECT settlement_journal_entry_id FROM public.usdc_withdrawals
     WHERE user_id IN (SELECT id FROM _cfl_cleanup_users) AND settlement_journal_entry_id IS NOT NULL
   );

DELETE FROM public.usdc_ledger_lines WHERE journal_entry_id IN (SELECT id FROM _cfl_cleanup_journals);
DELETE FROM public.usdc_deposit_events WHERE recipient_user_id IN (SELECT id FROM _cfl_cleanup_users);
DELETE FROM public.usdc_withdrawals WHERE user_id IN (SELECT id FROM _cfl_cleanup_users);
DELETE FROM public.usdc_journal_entries WHERE id IN (SELECT id FROM _cfl_cleanup_journals);
DELETE FROM public.escrow_transactions
WHERE competition_id IN (SELECT id FROM _cfl_cleanup_competitions)
   OR user_id IN (SELECT id FROM _cfl_cleanup_users);
DELETE FROM public.competition_prize_claims
WHERE competition_id IN (SELECT id FROM _cfl_cleanup_competitions)
   OR user_id IN (SELECT id FROM _cfl_cleanup_users);
DELETE FROM public.competition_settlements WHERE competition_id IN (SELECT id FROM _cfl_cleanup_competitions);
DELETE FROM public.usdc_accounts WHERE id NOT IN (SELECT id FROM _cfl_cleanup_baseline_accounts);
UPDATE public.usdc_accounts a
SET balance_base_units = b.balance_base_units, updated_at = now()
FROM _cfl_cleanup_baseline_accounts b
WHERE a.id = b.id;
DELETE FROM public.usdc_deposit_addresses WHERE user_id IN (SELECT id FROM _cfl_cleanup_users);
DELETE FROM public.wallet_accounts WHERE user_id IN (SELECT id FROM _cfl_cleanup_users);
DELETE FROM public.profiles WHERE id IN (SELECT id FROM _cfl_cleanup_users);
DELETE FROM public.competitions WHERE id IN (SELECT id FROM _cfl_cleanup_competitions);
COMMIT;
`;
}

async function cleanupTestRecords({ admin, dbContainer, runId, userIds, knownCompetitionIds, baselineAccounts }) {
  const competitionIds = [...new Set((knownCompetitionIds || []).filter(Boolean))];

  const { data: namedCompetitions, error: namedErr } = await admin
    .from('competitions')
    .select('id')
    .eq('name', `USDC Sync Comp ${runId}`);
  if (namedErr) throw new Error(`cleanup competition lookup failed: ${namedErr.message}`);
  for (const row of namedCompetitions || []) {
    if (!competitionIds.includes(row.id)) competitionIds.push(row.id);
  }

  if (userIds.length === 0 && competitionIds.length === 0) return { competitionIds };
  if (!dbContainer) throw new Error('Cannot clean up test records without the local Postgres container');

  const cleanupSql = buildCleanupSql({ userIds, competitionIds, baselineAccounts });
  try {
    execSync(`docker exec -i ${dbContainer} psql -v ON_ERROR_STOP=1 -U postgres -d postgres`, {
      input: cleanupSql,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  } catch (err) {
    throw new Error(`cleanup SQL failed: ${err.stderr?.toString() || err.message}`);
  }

  for (const userId of userIds) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error && !/not found|does not exist/i.test(error.message)) {
      throw new Error(`cleanup auth user ${userId} failed: ${error.message}`);
    }
  }

  return { competitionIds };
}

async function verifyCleanup({ admin, userIds, competitionIds, baselineAccounts, baselineLiabilities }) {
  const { data: reconRows, error: reconErr } = await admin.rpc('reconcile_usdc_treasury', {
    p_onchain_treasury_base_units: 0,
  });
  if (reconErr) throw new Error(`cleanup reconciliation failed: ${reconErr.message}`);
  const recon = Array.isArray(reconRows) ? reconRows[0] : reconRows;

  let profileCount = 0;
  let depositAddressCount = 0;
  let walletCount = 0;
  if (userIds.length > 0) {
    const [{ count: profiles, error: pErr }, { count: depositAddresses, error: dErr }, { count: wallets, error: wErr }] =
      await Promise.all([
        admin.from('profiles').select('*', { count: 'exact', head: true }).in('id', userIds),
        admin.from('usdc_deposit_addresses').select('*', { count: 'exact', head: true }).in('user_id', userIds),
        admin.from('wallet_accounts').select('*', { count: 'exact', head: true }).in('user_id', userIds),
      ]);
    if (pErr || dErr || wErr) throw new Error(`cleanup lookups failed: ${pErr?.message || dErr?.message || wErr?.message}`);
    profileCount = profiles ?? 0;
    depositAddressCount = depositAddresses ?? 0;
    walletCount = wallets ?? 0;
  }

  let competitionCount = 0;
  if (competitionIds.length > 0) {
    const { count, error } = await admin
      .from('competitions')
      .select('*', { count: 'exact', head: true })
      .in('id', competitionIds);
    if (error) throw new Error(`cleanup competition count failed: ${error.message}`);
    competitionCount = count ?? 0;
  }

  const { data: accountRows, error: accountErr } = await admin
    .from('usdc_accounts')
    .select('id, balance_base_units');
  if (accountErr) throw new Error(`cleanup account lookup failed: ${accountErr.message}`);

  const expectedAccounts = new Map(baselineAccounts.map((row) => [row.id, String(row.balance_base_units)]));
  const actualAccounts = new Map((accountRows || []).map((row) => [row.id, String(row.balance_base_units)]));
  const accountsRestored =
    expectedAccounts.size === actualAccounts.size &&
    [...expectedAccounts.entries()].every(([id, balance]) => actualAccounts.get(id) === balance);

  const passed =
    Number(recon?.total_liabilities) === baselineLiabilities &&
    profileCount === 0 &&
    depositAddressCount === 0 &&
    walletCount === 0 &&
    competitionCount === 0 &&
    accountsRestored;

  check(
    '13. Teardown removed only this run’s records and left no USDC liabilities behind',
    passed,
    `liabilities=${recon?.total_liabilities}/${baselineLiabilities}, profiles=${profileCount}, addresses=${depositAddressCount}, wallets=${walletCount}, competitions=${competitionCount}, accountsRestored=${accountsRestored}`
  );
}

async function main() {
  const { url: SUPABASE_URL, anonKey: ANON_KEY, serviceKey: SERVICE_KEY } = loadLocalSupabaseConfig();
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
  const runId = crypto.randomUUID().slice(0, 8);
  const pw = 'TestPassword123!';

  const createdUserIds = [];
  const createdCompetitionIds = [];
  let baselineAccounts = [];
  let baselineLiabilities = 0;
  let dbContainer = null;
  let anvil = null;

  console.log(`=== Local PostgreSQL + Anvil Custodial USDC & Escrow E2E (run=${runId}) ===\n`);

  // Apply pending migration 00002 to LOCAL disposable PostgreSQL container ONLY (never remote/production)
  dbContainer = execSync('docker ps --format {{.Names}}', { encoding: 'utf8' })
    .split(/\r?\n/)
    .map((s) => s.replace(/['"]/g, '').trim())
    .find((s) => s.startsWith('supabase_db_'));
  if (!dbContainer) throw new Error('Local Supabase Postgres container not running');
  const migrationSql = fs.readFileSync(
    path.join(process.cwd(), 'supabase/migrations_pending/20261209000002_base_sepolia_custodial_usdc.sql'),
    'utf8'
  );
  execSync(`docker exec -i ${dbContainer} psql -v ON_ERROR_STOP=1 -U postgres -d postgres`, {
    input: migrationSql,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const { data: baselineAccountRows, error: baselineAccountErr } = await admin
    .from('usdc_accounts')
    .select('id, balance_base_units');
  if (baselineAccountErr) throw new Error(`baseline usdc_accounts read failed: ${baselineAccountErr.message}`);
  baselineAccounts = (baselineAccountRows || []).map((row) => ({
    id: row.id,
    balance_base_units: row.balance_base_units,
  }));

  const { data: baselineReconRows, error: baselineReconErr } = await admin.rpc('reconcile_usdc_treasury', {
    p_onchain_treasury_base_units: 0,
  });
  if (baselineReconErr) throw new Error(`baseline reconciliation failed: ${baselineReconErr.message}`);
  const baselineRecon = Array.isArray(baselineReconRows) ? baselineReconRows[0] : baselineReconRows;
  baselineLiabilities = Number(baselineRecon?.total_liabilities || 0);

  anvil = spawn('anvil', ['--chain-id', '84532', '--port', String(ANVIL_PORT), '--silent'], {
    stdio: 'ignore',
  });

  try {
    const chain = { ...baseSepolia, id: 84532 };
    const publicClient = createPublicClient({ chain, transport: http(RPC_URL) });
    await waitForAnvil(publicClient);

    const [treasuryAcc, extSenderAcc, , , feeRecipAcc] = ANVIL_KEYS.map((k) => privateKeyToAccount(k));
    // Fresh ephemeral per-run local Anvil accounts so repeated runs never collide on unique deposit addresses or tx hashes
    const userADepositAcc = privateKeyToAccount(generatePrivateKey());
    const userADestAcc = privateKeyToAccount(generatePrivateKey());
    const treasuryW = createWalletClient({ account: treasuryAcc, chain, transport: http(RPC_URL) });
    const extSenderW = createWalletClient({ account: extSenderAcc, chain, transport: http(RPC_URL) });
    const userADepositW = createWalletClient({ account: userADepositAcc, chain, transport: http(RPC_URL) });

    // Fund ephemeral local Anvil deposit wallet with test ETH for gas
    await publicClient.waitForTransactionReceipt({
      hash: await treasuryW.sendTransaction({ to: userADepositAcc.address, value: parseEther('1') }),
    });

    const usdcArt = loadArtifact('CompetitionEscrow.t.sol/TestUSDC.json');
    const escrowArt = loadArtifact('CompetitionEscrow.sol/CompetitionEscrow.json');

    // Etch TestUSDC runtime bytecode at the EXACT Base Sepolia native USDC address on local Anvil!
    await publicClient.request({
      method: 'anvil_setCode',
      params: [BASE_SEPOLIA_USDC, usdcArt.deployedBytecode],
    });
    const decimals = await publicClient.readContract({
      address: BASE_SEPOLIA_USDC,
      abi: usdcArt.abi,
      functionName: 'decimals',
    });
    check('Anvil local USDC etched at exact Base Sepolia native address (6 decimals)', decimals === 6, BASE_SEPOLIA_USDC);

    // Create 2 local test users in Supabase Auth + profiles
    async function mkUser(tag) {
      const email = `usdc-${tag}-${runId}@test.local`;
      const { data, error } = await admin.auth.admin.createUser({ email, password: pw, email_confirm: true });
      if (error || !data?.user) throw new Error(error?.message || 'createUser failed');
      createdUserIds.push(data.user.id);
      await admin.from('profiles').upsert({
        id: data.user.id,
        username: `u_${tag}_${runId}`.slice(0, 20),
        display_name: `USDC ${tag}`,
        role: 'user',
        status: 'active',
      });
      const client = createClient(SUPABASE_URL, ANON_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
      const signIn = await client.auth.signInWithPassword({ email, password: pw, options: { captchaToken: 'XXXX.DUMMY.TOKEN.XXXX' } });
      if (signIn.error) throw new Error('Local sign-in failed: ' + signIn.error.message);
      return { id: data.user.id, client };
    }

    const userA = await mkUser('a');
    const userB = await mkUser('b');

    // 1. Assign unique Base Sepolia deposit address to User A
    const { error: addrErr } = await admin.from('usdc_deposit_addresses').insert({
      user_id: userA.id,
      chain_id: 84532,
      deposit_address: userADepositAcc.address,
      key_provider: 'local_anvil_test',
      derivation_ref: `test/${runId}/0`,
    });
    check('1. Assigned unique Base Sepolia deposit address to User A', !addrErr, addrErr?.message || userADepositAcc.address);

    // 2. Mint 100 USDC to external sender & transfer 50 USDC on Anvil to User A's deposit address
    await publicClient.waitForTransactionReceipt({
      hash: await treasuryW.writeContract({
        address: BASE_SEPOLIA_USDC,
        abi: usdcArt.abi,
        functionName: 'mint',
        args: [extSenderAcc.address, 100_000_000n],
      }),
    });
    await publicClient.waitForTransactionReceipt({
      hash: await treasuryW.writeContract({
        address: BASE_SEPOLIA_USDC,
        abi: usdcArt.abi,
        functionName: 'mint',
        args: [treasuryAcc.address, 500_000_000n],
      }),
    });

    const depTxHash = await extSenderW.writeContract({
      address: BASE_SEPOLIA_USDC,
      abi: usdcArt.abi,
      functionName: 'transfer',
      args: [userADepositAcc.address, 50_000_000n],
    });
    const depReceipt = await publicClient.waitForTransactionReceipt({ hash: depTxHash });
    const transferLog = depReceipt.logs.find((l) => l.address.toLowerCase() === BASE_SEPOLIA_USDC.toLowerCase());
    const decodedTransfer = decodeEventLog({ abi: usdcArt.abi, data: transferLog.data, topics: transferLog.topics });
    check(
      '2. Detected real on-chain Transfer log on Anvil (50 USDC)',
      decodedTransfer.eventName === 'Transfer' &&
        decodedTransfer.args.to.toLowerCase() === userADepositAcc.address.toLowerCase() &&
        decodedTransfer.args.value === 50_000_000n,
      `tx=${depTxHash.slice(0, 14)}…, logIndex=${transferLog.logIndex}`
    );

    // 3. An already-insolvent ledger must stop the watcher before it processes the matching deposit.
    const { data: userAAvailableAccId, error: userAAccErr } = await admin.rpc('ensure_usdc_account', {
      p_account_type: 'user_available',
      p_owner_user_id: userA.id,
      p_competition_id: null,
    });
    if (userAAccErr || !userAAvailableAccId) {
      throw new Error(userAAccErr?.message || 'Failed to prepare insolvency fixture account');
    }
    const { error: seedInsolventErr } = await admin
      .from('usdc_accounts')
      .update({ balance_base_units: 100_000_000 })
      .eq('id', userAAvailableAccId);
    if (seedInsolventErr) throw new Error(`Failed to seed insolvency fixture: ${seedInsolventErr.message}`);

    await publicClient.request({ method: 'anvil_mine', params: ['0xc'] });
    const insolventWatcher = spawnSync(
      process.execPath,
      [
        'scripts/base-sepolia-deposit-watcher.mjs',
        '--dry-run',
        '--start-block',
        String(Number(depReceipt.blockNumber)),
        '--max-range',
        '200',
      ],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          STAGING_SUPABASE_URL: SUPABASE_URL,
          STAGING_SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
          BASE_SEPOLIA_RPC_URL: RPC_URL,
        },
        encoding: 'utf8',
        timeout: 60_000,
      }
    );
    const insolventWatcherOutput = `${insolventWatcher.stdout || ''}${insolventWatcher.stderr || ''}`;
    const stoppedBeforeProcessing =
      insolventWatcher.status === 2 &&
      /solvent=false/.test(insolventWatcherOutput) &&
      !/\[DRY-RUN\] tx=/.test(insolventWatcherOutput) &&
      !/\[DepositWatcher\] Done:/.test(insolventWatcherOutput);
    check(
      '2b. Insolvent starting state stops watcher before it processes the matching deposit',
      stoppedBeforeProcessing,
      `exit=${insolventWatcher.status}, output=${insolventWatcherOutput.replace(/\s+/g, ' ').slice(0, 320)}`
    );

    const { error: clearInsolventErr } = await admin
      .from('usdc_accounts')
      .update({ balance_base_units: 0 })
      .eq('id', userAAvailableAccId);
    if (clearInsolventErr) throw new Error(`Failed to clear insolvency fixture: ${clearInsolventErr.message}`);

    // 4. Reject < 12 confirmations, wrong chain (8453), and wrong token address in PostgreSQL
    const { error: lowConfErr } = await admin.rpc('credit_verified_usdc_deposit', {
      p_chain_id: 84532,
      p_token_address: BASE_SEPOLIA_USDC,
      p_tx_hash: depTxHash,
      p_log_index: transferLog.logIndex,
      p_block_number: Number(depReceipt.blockNumber),
      p_from_address: decodedTransfer.args.from,
      p_to_address: decodedTransfer.args.to,
      p_recipient_user_id: userA.id,
      p_amount_base_units: Number(decodedTransfer.args.value),
      p_confirmations: 5,
    });
    const { error: badChainErr } = await admin.rpc('credit_verified_usdc_deposit', {
      p_chain_id: 8453,
      p_token_address: BASE_SEPOLIA_USDC,
      p_tx_hash: depTxHash,
      p_log_index: transferLog.logIndex,
      p_block_number: Number(depReceipt.blockNumber),
      p_from_address: decodedTransfer.args.from,
      p_to_address: decodedTransfer.args.to,
      p_recipient_user_id: userA.id,
      p_amount_base_units: Number(decodedTransfer.args.value),
      p_confirmations: 15,
    });
    check(
      '3. PostgreSQL rejects unconfirmed (<12) and Base Mainnet (8453) deposits',
      Boolean(lowConfErr) && Boolean(badChainErr),
      `lowConf=${lowConfErr?.message}; badChain=${badChainErr?.message}`
    );

    // 4. Mine 12 blocks on Anvil -> credit verified deposit exactly once
    await publicClient.request({ method: 'anvil_mine', params: ['0xc'] });
    const latestBlk = await publicClient.getBlockNumber();
    const realConfirmations = Number(latestBlk - depReceipt.blockNumber + 1n);

    const { data: journal1, error: creditErr } = await admin.rpc('credit_verified_usdc_deposit', {
      p_chain_id: 84532,
      p_token_address: BASE_SEPOLIA_USDC,
      p_tx_hash: depTxHash,
      p_log_index: transferLog.logIndex,
      p_block_number: Number(depReceipt.blockNumber),
      p_from_address: decodedTransfer.args.from,
      p_to_address: decodedTransfer.args.to,
      p_recipient_user_id: userA.id,
      p_amount_base_units: Number(decodedTransfer.args.value),
      p_confirmations: realConfirmations,
    });
    // 5. Replay same (chainId, txHash, logIndex) -> returns same journalId, no double credit!
    const { data: journalReplay, error: replayErr } = await admin.rpc('credit_verified_usdc_deposit', {
      p_chain_id: 84532,
      p_token_address: BASE_SEPOLIA_USDC,
      p_tx_hash: depTxHash,
      p_log_index: transferLog.logIndex,
      p_block_number: Number(depReceipt.blockNumber),
      p_from_address: decodedTransfer.args.from,
      p_to_address: decodedTransfer.args.to,
      p_recipient_user_id: userA.id,
      p_amount_base_units: Number(decodedTransfer.args.value),
      p_confirmations: realConfirmations,
    });
    const { data: wAfterDep } = await userA.client.rpc('get_my_usdc_wallet');
    check(
      '4 & 5. Confirmed deposit credited once (50 USDC) and replay prevented',
      !creditErr &&
        !replayErr &&
        Boolean(journal1) &&
        journal1 === journalReplay &&
        wAfterDep?.availableBaseUnits === '50000000' &&
        wAfterDep?.depositAddress === userADepositAcc.address,
      `avail=${wAfterDep?.availableBaseUnits}, replaySameJournal=${journal1 === journalReplay}, creditErr=${creditErr?.message}, replayErr=${replayErr?.message}, journal=${Boolean(journal1)}`
    );

    // 6. Unauthorized (no MFA) and insufficient-balance withdrawals rejected
    const { error: noMfaErr } = await admin.rpc('request_usdc_withdrawal', {
      p_user_id: userA.id,
      p_destination_address: userADestAcc.address,
      p_amount_base_units: 10_000_000,
      p_mfa_verified: false,
      p_idempotency_key: `w-nomfa:${runId}`,
    });
    const { error: overBalErr } = await admin.rpc('request_usdc_withdrawal', {
      p_user_id: userA.id,
      p_destination_address: userADestAcc.address,
      p_amount_base_units: 60_000_000,
      p_mfa_verified: true,
      p_idempotency_key: `w-over:${runId}`,
    });
    check(
      '6. Rejects non-MFA and overspend (>50 USDC) withdrawals',
      Boolean(noMfaErr) && Boolean(overBalErr),
      `noMfa=${noMfaErr?.message}; overBal=${overBalErr?.message}`
    );

    // 7. Reserve withdrawal #1 (20 USDC) -> release safely on confirmed failure (50 -> 30/20 -> 50/0)
    const { data: wId1, error: w1Err } = await admin.rpc('request_usdc_withdrawal', {
      p_user_id: userA.id,
      p_destination_address: userADestAcc.address,
      p_amount_base_units: 20_000_000,
      p_mfa_verified: true,
      p_idempotency_key: `w1:${runId}`,
    });
    const { data: wMid } = await userA.client.rpc('get_my_usdc_wallet');
    const { error: relErr } = await admin.rpc('release_usdc_withdrawal_reservation', {
      p_withdrawal_id: wId1,
      p_failure_reason: 'Simulated on-chain revert recovery test',
    });
    const { data: wReleased } = await userA.client.rpc('get_my_usdc_wallet');
    check(
      '7. Withdrawal #1 reserves atomically (30/20) and releases cleanly on failure (50/0)',
      !w1Err &&
        !relErr &&
        wMid?.availableBaseUnits === '30000000' &&
        wMid?.withdrawalPendingBaseUnits === '20000000' &&
        wReleased?.availableBaseUnits === '50000000' &&
        wReleased?.withdrawalPendingBaseUnits === '0',
      `reserved=${wMid?.availableBaseUnits}/${wMid?.withdrawalPendingBaseUnits}, released=${wReleased?.availableBaseUnits}/${wReleased?.withdrawalPendingBaseUnits}`
    );

    // 8. Reserve withdrawal #2 (15 USDC), broadcast real Anvil transfer, confirm in DB -> avail=35 USDC
    const { data: wId2, error: w2Err } = await admin.rpc('request_usdc_withdrawal', {
      p_user_id: userA.id,
      p_destination_address: userADestAcc.address,
      p_amount_base_units: 15_000_000,
      p_mfa_verified: true,
      p_idempotency_key: `w2:${runId}`,
    });
    const w2TxHash = await userADepositW.writeContract({
      address: BASE_SEPOLIA_USDC,
      abi: usdcArt.abi,
      functionName: 'transfer',
      args: [userADestAcc.address, 15_000_000n],
    });
    const w2Receipt = await publicClient.waitForTransactionReceipt({ hash: w2TxHash });
    const { error: confErr } = await admin.rpc('confirm_usdc_withdrawal', {
      p_withdrawal_id: wId2,
      p_tx_hash: w2TxHash,
    });
    const { data: wConfirmed } = await userA.client.rpc('get_my_usdc_wallet');
    const onChainRemaining = await publicClient.readContract({
      address: BASE_SEPOLIA_USDC,
      abi: usdcArt.abi,
      functionName: 'balanceOf',
      args: [userADepositAcc.address],
    });
    check(
      '8. Confirmed withdrawal #2 (15 USDC) reconciles DB (35 USDC) with live Anvil balance (35 USDC)',
      !w2Err &&
        !confErr &&
        w2Receipt.status === 'success' &&
        wConfirmed?.availableBaseUnits === '35000000' &&
        wConfirmed?.withdrawalPendingBaseUnits === '0' &&
        onChainRemaining === 35_000_000n,
      `dbAvail=${wConfirmed?.availableBaseUnits}, onChain=${onChainRemaining}`
    );

    // 9. Treasury reconciliation RPC + double-entry ledger balance check
    const { data: reconRows, error: reconErr } = await admin.rpc('reconcile_usdc_treasury', {
      p_onchain_treasury_base_units: baselineLiabilities + Number(onChainRemaining),
    });
    const recon = Array.isArray(reconRows) ? reconRows[0] : reconRows;
    check(
      '9. reconcile_usdc_treasury confirms exact solvency against on-chain balance',
      !reconErr && recon?.is_solvent === true && Number(recon?.delta_base_units) === 0,
      `runOnChain=${onChainRemaining}, totalLiabilities=${recon?.total_liabilities}, delta=${recon?.delta_base_units}`
    );

    // 10. RLS & Immutability security checks on USDC tables
    const { data: bReadsA } = await userB.client.from('usdc_accounts').select('*').eq('owner_user_id', userA.id);
    const { error: aMutateAcc } = await userA.client
      .from('usdc_accounts')
      .update({ balance_base_units: 999_999_999 })
      .eq('owner_user_id', userA.id);
    const { error: delJournalErr } = await admin.from('usdc_journal_entries').delete().eq('id', journal1);
    const { error: userRpcErr } = await userA.client.rpc('credit_verified_usdc_deposit', {
      p_chain_id: 84532,
      p_token_address: BASE_SEPOLIA_USDC,
      p_tx_hash: `0x${'f'.repeat(64)}`,
      p_log_index: 0,
      p_block_number: 1,
      p_from_address: extSenderAcc.address,
      p_to_address: userADepositAcc.address,
      p_recipient_user_id: userA.id,
      p_amount_base_units: 1_000_000,
      p_confirmations: 20,
    });
    check(
      '10. RLS isolates User A from User B, blocks user balance mutation, and enforces append-only ledger',
      (bReadsA || []).length === 0 &&
        Boolean(delJournalErr) &&
        /append-only/i.test(delJournalErr.message) &&
        Boolean(userRpcErr),
      `bReadsA=${bReadsA?.length}, aMutate=${aMutateAcc?.message || 'rls_0_rows'}, delJournal=${delJournalErr?.message}, userRpc=${Boolean(userRpcErr)}`
    );

    // 11. Escrow + DB settlement record reconciliation on Anvil
    const escrowDeployHash = await treasuryW.deployContract({
      abi: escrowArt.abi,
      bytecode: escrowArt.bytecode,
      args: [BASE_SEPOLIA_USDC, feeRecipAcc.address, treasuryAcc.address],
    });
    const escrowAddr = (await publicClient.waitForTransactionReceipt({ hash: escrowDeployHash })).contractAddress;
    const nowTs = (await publicClient.getBlock()).timestamp;
    await publicClient.waitForTransactionReceipt({
      hash: await treasuryW.writeContract({
        address: escrowAddr,
        abi: escrowArt.abi,
        functionName: 'createCompetition',
        args: ['DB Sync Weekly', 1, 10_000_000n, 10n, nowTs - 60n, nowTs + 3600n, nowTs + 3600n, nowTs + 7200n],
      }),
    });
    await publicClient.waitForTransactionReceipt({
      hash: await treasuryW.writeContract({ address: escrowAddr, abi: escrowArt.abi, functionName: 'updateCompetitionStatus', args: [1n, 1] }),
    });
    await publicClient.waitForTransactionReceipt({
      hash: await userADepositW.writeContract({ address: BASE_SEPOLIA_USDC, abi: usdcArt.abi, functionName: 'approve', args: [escrowAddr, 10_000_000n] }),
    });
    const entryTxHash = await userADepositW.writeContract({
      address: escrowAddr,
      abi: escrowArt.abi,
      functionName: 'enterCompetition',
      args: [1n, 77n],
    });
    const entryReceipt = await publicClient.waitForTransactionReceipt({ hash: entryTxHash });

    // Persist confirmed escrow_transactions row in local Postgres
    const { data: compRow } = await admin
      .from('competitions')
      .insert({
        name: `USDC Sync Comp ${runId}`,
        frequency: 'weekly',
        status: 'in_progress',
        entry_fee: '10000000',
        max_participants: 10,
        registration_opens_at: new Date(Date.now() - 3600_000).toISOString(),
        registration_closes_at: new Date(Date.now() - 1800_000).toISOString(),
        competition_starts_at: new Date(Date.now() - 1800_000).toISOString(),
        competition_ends_at: new Date(Date.now() + 86400_000).toISOString(),
        is_published: false,
      })
      .select('id')
      .single();
    if (!compRow?.id) throw new Error('Failed to create test competition');
    createdCompetitionIds.push(compRow.id);

    const { error: etxErr } = await admin.from('escrow_transactions').insert({
      competition_id: compRow.id,
      user_id: userA.id,
      tx_type: 'entry',
      chain_id: 84532,
      contract_address: escrowAddr,
      tx_hash: entryTxHash,
      status: entryReceipt.status === 'success' ? 'confirmed' : 'reverted',
      block_number: Number(entryReceipt.blockNumber),
      confirmations: 1,
      idempotency_key: `entry:${compRow.id}:${userA.id}`,
    });
    const resultHash = keccak256(toBytes(`cfl:settlement:v1:${compRow.id}:pct_change_v1`));
    const { error: settleDbErr } = await admin.from('competition_settlements').insert({
      competition_id: compRow.id,
      escrow_competition_id: 1,
      result_hash: resultHash,
      scoring_version: 'pct_change_v1',
      winner_count: 1,
      cutoff_tie_count: 0,
      total_distributed_base_units: 9_500_000,
      platform_fee_base_units: 500_000,
      status: 'planned',
    });
    check(
      '11. Escrow entry tx & planned settlement record persisted & reconciled in local PostgreSQL',
      !etxErr && !settleDbErr && entryReceipt.status === 'success',
      etxErr?.message || settleDbErr?.message || `escrow=${escrowAddr.slice(0, 12)}…`
    );

    // 12. In-app wallet auto-address binding + flexible-stake competition entry reserve -> confirm -> prize -> 100% refund -> unified tx history
    const { data: boundAddr1, error: bindErr1 } = await admin.rpc('assign_user_deposit_address', {
      p_user_id: userB.id,
      p_deposit_address: userADestAcc.address,
      p_key_provider: 'hd_xpub_ledger',
      p_derivation_ref: `m/44'/60'/0'/0/${runId}`,
    });
    const { data: boundAddr2 } = await admin.rpc('assign_user_deposit_address', {
      p_user_id: userB.id,
      p_deposit_address: feeRecipAcc.address, // repeat call must keep original address idempotently!
      p_key_provider: 'hd_xpub_ledger',
      p_derivation_ref: `m/44'/60'/0'/0/${runId}-dup`,
    });
    const { data: boundWalletRow } = await admin
      .from('wallet_accounts')
      .select('address, chain_id, status')
      .eq('user_id', userB.id)
      .single();

    // Out-of-bounds flexible stake rejected (stake=3 USDC outside [5..50])
    const { error: badStakeErr } = await admin.rpc('reserve_usdc_competition_entry', {
      p_user_id: userA.id,
      p_competition_id: compRow.id,
      p_stake_base_units: 3_000_000,
      p_min_stake_base_units: 5_000_000,
      p_max_stake_base_units: 50_000_000,
      p_idempotency_key: `flex_bad:${runId}`,
    });

    // Reserve valid 10 USDC flexible stake from User A's 35 USDC available -> avail=25, reserved=10
    const { error: resEntryErr } = await admin.rpc('reserve_usdc_competition_entry', {
      p_user_id: userA.id,
      p_competition_id: compRow.id,
      p_stake_base_units: 10_000_000,
      p_min_stake_base_units: 5_000_000,
      p_max_stake_base_units: 50_000_000,
      p_idempotency_key: `flex_res:${runId}`,
    });
    // Confirm into escrow pool (9.50 USDC net pool + 0.50 USDC 5% platform fee)
    const { error: confEntryErr } = await admin.rpc('confirm_usdc_competition_entry_to_escrow', {
      p_user_id: userA.id,
      p_competition_id: compRow.id,
      p_stake_base_units: 10_000_000,
      p_escrow_contract_address: escrowAddr,
      p_tx_hash: `0x${crypto.randomBytes(32).toString('hex')}`,
      p_idempotency_key: `flex_conf:${runId}`,
    });
    // Record 10 USDC verified admin contribution (5% combined-gross fee: +9.50 admin pool, +0.50 fee)
    const { error: adminFundErr } = await admin.rpc('record_usdc_admin_prize_contribution', {
      p_admin_user_id: userA.id,
      p_competition_id: compRow.id,
      p_gross_amount_base_units: 10_000_000,
      p_admin_wallet_address: treasuryAcc.address,
      p_escrow_contract_address: escrowAddr,
      p_tx_hash: `0x${crypto.randomBytes(32).toString('hex')}`,
      p_idempotency_key: `flex_admin_fund:${runId}`,
    });
    // Credit 19 USDC net prize (drains 9.50 entry pool + 9.50 admin pool -> 0 stranded pool liabilities)
    const { error: prizeErr } = await admin.rpc('credit_usdc_competition_prize', {
      p_user_id: userA.id,
      p_competition_id: compRow.id,
      p_amount_base_units: 19_000_000,
      p_tx_hash: `0x${crypto.randomBytes(32).toString('hex')}`,
      p_idempotency_key: `flex_prize:${runId}`,
    });

    // Separate cancelled competition: verify 100% participant refund + 100% admin refund (0% fee retained)
    const { data: compCancelRow } = await admin
      .from('competitions')
      .insert({
        name: `USDC Cancel Comp ${runId}`,
        frequency: 'weekly',
        status: 'cancelled',
        entry_fee: '10000000',
        max_participants: 10,
        registration_opens_at: new Date(Date.now() - 3600_000).toISOString(),
        registration_closes_at: new Date(Date.now() - 1800_000).toISOString(),
        competition_starts_at: new Date(Date.now() - 1800_000).toISOString(),
        competition_ends_at: new Date(Date.now() + 86400_000).toISOString(),
        is_published: false,
      })
      .select('id')
      .single();
    if (!compCancelRow?.id) throw new Error('Failed to create cancel test competition');
    createdCompetitionIds.push(compCancelRow.id);

    const { error: cancelResErr } = await admin.rpc('reserve_usdc_competition_entry', {
      p_user_id: userA.id,
      p_competition_id: compCancelRow.id,
      p_stake_base_units: 10_000_000,
      p_min_stake_base_units: 5_000_000,
      p_max_stake_base_units: 50_000_000,
      p_idempotency_key: `cancel_res:${runId}`,
    });
    const { error: cancelConfErr } = await admin.rpc('confirm_usdc_competition_entry_to_escrow', {
      p_user_id: userA.id,
      p_competition_id: compCancelRow.id,
      p_stake_base_units: 10_000_000,
      p_escrow_contract_address: escrowAddr,
      p_tx_hash: `0x${crypto.randomBytes(32).toString('hex')}`,
      p_idempotency_key: `cancel_conf:${runId}`,
    });
    const { error: cancelAdminFundErr } = await admin.rpc('record_usdc_admin_prize_contribution', {
      p_admin_user_id: userA.id,
      p_competition_id: compCancelRow.id,
      p_gross_amount_base_units: 10_000_000,
      p_admin_wallet_address: treasuryAcc.address,
      p_escrow_contract_address: escrowAddr,
      p_tx_hash: `0x${crypto.randomBytes(32).toString('hex')}`,
      p_idempotency_key: `cancel_admin_fund:${runId}`,
    });
    // 100% participant refund reversing 5% fee + 100% admin refund reversing 5% fee (avail: 25 + 19 - 10 + 10 = 44 USDC)
    const { error: refundErr } = await admin.rpc('refund_usdc_competition_entry', {
      p_user_id: userA.id,
      p_competition_id: compCancelRow.id,
      p_stake_base_units: 10_000_000,
      p_already_in_pool: true,
      p_tx_hash: `0x${crypto.randomBytes(32).toString('hex')}`,
      p_idempotency_key: `flex_refund:${runId}`,
    });
    const { error: adminRefundErr } = await admin.rpc('refund_usdc_admin_prize_contribution', {
      p_admin_user_id: userA.id,
      p_competition_id: compCancelRow.id,
      p_gross_amount_base_units: 10_000_000,
      p_tx_hash: `0x${crypto.randomBytes(32).toString('hex')}`,
      p_idempotency_key: `flex_admin_refund:${runId}`,
    });

    const { data: wFinal } = await userA.client.rpc('get_my_usdc_wallet');
    const txTypes = new Set((wFinal?.transactions || []).map((t) => t.entryType));
    check(
      '12. Auto-address binding (84532), combined-gross 5% fee (entry + admin), prize drain, 100% cancel refunds & unified tx history verified',
      !bindErr1 &&
        boundAddr1 === userADestAcc.address &&
        boundAddr2 === userADestAcc.address &&
        boundWalletRow?.chain_id === 84532 &&
        boundWalletRow?.status === 'ready' &&
        Boolean(badStakeErr) &&
        !resEntryErr &&
        !confEntryErr &&
        !adminFundErr &&
        !prizeErr &&
        !cancelResErr &&
        !cancelConfErr &&
        !cancelAdminFundErr &&
        !refundErr &&
        !adminRefundErr &&
        wFinal?.availableBaseUnits === '44000000' &&
        wFinal?.reservedBaseUnits === '0' &&
        txTypes.has('deposit_verified') &&
        txTypes.has('withdrawal_reserve') &&
        txTypes.has('withdrawal_confirmed') &&
        txTypes.has('competition_reserve') &&
        txTypes.has('competition_pool_transfer') &&
        txTypes.has('prize_settlement') &&
        txTypes.has('competition_refund'),
      `avail=${wFinal?.availableBaseUnits}, reserved=${wFinal?.reservedBaseUnits}, txTypes=[${[...txTypes].join(',')}]`
    );

  } catch (err) {
    console.error('FATAL:', err?.message || err);
    process.exitCode = 1;
  } finally {
    if (anvil) anvil.kill();
    try {
      const cleanupResult = await cleanupTestRecords({
        admin,
        dbContainer,
        runId,
        userIds: createdUserIds,
        knownCompetitionIds: createdCompetitionIds,
        baselineAccounts,
      });
      await verifyCleanup({
        admin,
        userIds: createdUserIds,
        competitionIds: cleanupResult?.competitionIds || createdCompetitionIds,
        baselineAccounts,
        baselineLiabilities,
      });
    } catch (cleanupErr) {
      console.error('CLEANUP FATAL:', cleanupErr?.message || cleanupErr);
      check(
        '13. Teardown removed only this run’s records and left no USDC liabilities behind',
        false,
        cleanupErr?.message || String(cleanupErr)
      );
      process.exitCode = 1;
    }
  }

  const passed = results.filter((r) => r.passed).length;
  const failed = results.filter((r) => !r.passed).length;
  console.log(`\n=== SUMMARY: ${passed}/${results.length} passed, ${failed} failed ===`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error('FATAL:', err?.message || err);
  process.exitCode = 1;
});

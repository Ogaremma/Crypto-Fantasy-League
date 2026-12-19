#!/usr/bin/env node
/**
 * Base Sepolia (84532) Real Testnet End-to-End Lifecycle Runner (REPAIR & COMPLETE)
 *
 * Runs TWO complete lifecycles against the deployed, verified CompetitionEscrow:
 *   1. Settlement competition:
 *      create -> open -> 2 x 1 USDC entries -> 2 USDC admin fund
 *      -> close -> in-progress -> completed -> settle (95% prize / 5% fee)
 *      -> winner claimPrize -> admin claimPlatformFees
 *   2. Cancellation competition:
 *      create -> open -> 2 x 1 USDC entries -> 2 USDC admin fund
 *      -> cancelCompetition -> 2 x claimRefund (100%) -> reclaimAdminContributionOnCancel (100%)
 *
 * Every DB mutation that records an on-chain transaction is gated on:
 *   - a successful Base Sepolia receipt,
 *   - the correct escrow address and chain id,
 *   - the expected decoded event + matching competition id,
 *   - >= 12 confirmations.
 *
 * STRICT SAFETY GUARDRAILS:
 *   - Refuses to run without --confirm-base-sepolia.
 *   - Refuses any chainId !== 84532.
 *   - Refuses production Supabase (checks supabase/.temp/project-ref).
 *   - NEVER logs or stores private keys.
 *   - Fails safely on any mismatch, missing event, low confirmations, or failed tx.
 *
 * This script does NOT broadcast anything unless explicitly authorized.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  formatUnits,
  getAddress,
  http,
  keccak256,
  toBytes,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';

const BASE_SEPOLIA_CHAIN_ID = 84532;
const BASE_SEPOLIA_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const USDC_DECIMALS = 6;
const MIN_CONFIRMATIONS = Math.max(12, Number(process.env.DEPOSIT_WATCHER_MIN_CONFIRMATIONS || 12));
const MIN_GAS_ETH = 500_000_000_000_000n; // 0.0005 Base Sepolia ETH per signer

const EMPTY_BYTES32 = '0x' + '0'.repeat(64);

const COMPETITION_ADMIN_ROLE = keccak256(toBytes('COMPETITION_ADMIN_ROLE'));
const SETTLER_ROLE = keccak256(toBytes('SETTLER_ROLE'));

const ERC20_ABI = [
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'allowance', stateMutability: 'view', inputs: [{ type: 'address' }, { type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'approve', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'transfer', stateMutability: 'nonpayable', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] },
  {
    type: 'event',
    name: 'Transfer',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'from', type: 'address' },
      { indexed: true, name: 'to', type: 'address' },
      { indexed: false, name: 'value', type: 'uint256' },
    ],
  },
];

const ESCROW_ABI = [
  { type: 'function', name: 'usdc', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'paused', stateMutability: 'view', inputs: [], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'competitionCount', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'hasRole', stateMutability: 'view', inputs: [{ name: 'role', type: 'bytes32' }, { name: 'account', type: 'address' }], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'getCompetition', stateMutability: 'view', inputs: [{ name: 'competitionId', type: 'uint256' }], outputs: [{ type: 'tuple', components: [
    { name: 'id', type: 'uint256' },
    { name: 'name', type: 'string' },
    { name: 'frequency', type: 'uint8' },
    { name: 'entryFee', type: 'uint256' },
    { name: 'minEntryStake', type: 'uint256' },
    { name: 'maxEntryStake', type: 'uint256' },
    { name: 'maxParticipants', type: 'uint256' },
    { name: 'currentParticipants', type: 'uint256' },
    { name: 'registrationOpensAt', type: 'uint256' },
    { name: 'registrationClosesAt', type: 'uint256' },
    { name: 'competitionStartsAt', type: 'uint256' },
    { name: 'competitionEndsAt', type: 'uint256' },
    { name: 'status', type: 'uint8' },
    { name: 'participantEntryPool', type: 'uint256' },
    { name: 'platformFeeAccrued', type: 'uint256' },
    { name: 'netParticipantPool', type: 'uint256' },
    { name: 'adminPrizePool', type: 'uint256' },
    { name: 'totalDistributed', type: 'uint256' },
    { name: 'resultHash', type: 'bytes32' },
    { name: 'platformFeeClaimed', type: 'bool' }
  ] }] },
  { type: 'function', name: 'createCompetition', stateMutability: 'nonpayable', inputs: [
    { name: 'name', type: 'string' }, { name: 'frequency', type: 'uint8' }, { name: 'entryFee', type: 'uint256' },
    { name: 'maxParticipants', type: 'uint256' }, { name: 'registrationOpensAt', type: 'uint256' },
    { name: 'registrationClosesAt', type: 'uint256' }, { name: 'competitionStartsAt', type: 'uint256' },
    { name: 'competitionEndsAt', type: 'uint256' }
  ], outputs: [{ name: 'competitionId', type: 'uint256' }] },
  { type: 'function', name: 'updateCompetitionStatus', stateMutability: 'nonpayable', inputs: [{ name: 'competitionId', type: 'uint256' }, { name: 'newStatus', type: 'uint8' }], outputs: [] },
  { type: 'function', name: 'contributeAdminPrize', stateMutability: 'nonpayable', inputs: [{ name: 'competitionId', type: 'uint256' }, { name: 'amount', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'enterCompetition', stateMutability: 'nonpayable', inputs: [{ name: 'competitionId', type: 'uint256' }, { name: 'squadId', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'settleCompetition', stateMutability: 'nonpayable', inputs: [
    { name: 'competitionId', type: 'uint256' }, { name: 'winners', type: 'address[]' },
    { name: 'amounts', type: 'uint256[]' }, { name: 'cutoffTieCount', type: 'uint256' },
    { name: 'resultHash', type: 'bytes32' }
  ], outputs: [] },
  { type: 'function', name: 'claimPrize', stateMutability: 'nonpayable', inputs: [], outputs: [] },
  { type: 'function', name: 'claimPlatformFees', stateMutability: 'nonpayable', inputs: [{ name: 'competitionId', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'cancelCompetition', stateMutability: 'nonpayable', inputs: [{ name: 'competitionId', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'claimRefund', stateMutability: 'nonpayable', inputs: [{ name: 'competitionId', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'reclaimAdminContributionOnCancel', stateMutability: 'nonpayable', inputs: [{ name: 'competitionId', type: 'uint256' }], outputs: [] },
  { type: 'function', name: 'claimablePrizes', stateMutability: 'view', inputs: [{ name: 'winner', type: 'address' }], outputs: [{ type: 'uint256' }] },
  { type: 'event', name: 'CompetitionCreated', anonymous: false, inputs: [
    { indexed: true, name: 'competitionId', type: 'uint256' }, { indexed: false, name: 'name', type: 'string' },
    { indexed: false, name: 'frequency', type: 'uint8' }, { indexed: false, name: 'entryFee', type: 'uint256' },
    { indexed: false, name: 'maxParticipants', type: 'uint256' }, { indexed: false, name: 'registrationOpensAt', type: 'uint256' },
    { indexed: false, name: 'registrationClosesAt', type: 'uint256' }, { indexed: false, name: 'competitionStartsAt', type: 'uint256' },
    { indexed: false, name: 'competitionEndsAt', type: 'uint256' }
  ] },
  { type: 'event', name: 'CompetitionStatusUpdated', anonymous: false, inputs: [{ indexed: true, name: 'competitionId', type: 'uint256' }, { indexed: false, name: 'previousStatus', type: 'uint8' }, { indexed: false, name: 'newStatus', type: 'uint8' }] },
  { type: 'event', name: 'CompetitionEntered', anonymous: false, inputs: [{ indexed: true, name: 'competitionId', type: 'uint256' }, { indexed: true, name: 'participant', type: 'address' }, { indexed: true, name: 'squadId', type: 'uint256' }, { indexed: false, name: 'entryFee', type: 'uint256' }, { indexed: false, name: 'platformFee', type: 'uint256' }] },
  { type: 'event', name: 'AdminPrizeContributed', anonymous: false, inputs: [{ indexed: true, name: 'competitionId', type: 'uint256' }, { indexed: true, name: 'administrator', type: 'address' }, { indexed: false, name: 'amount', type: 'uint256' }] },
  { type: 'event', name: 'CompetitionSettled', anonymous: false, inputs: [{ indexed: true, name: 'competitionId', type: 'uint256' }, { indexed: false, name: 'winnerCount', type: 'uint256' }, { indexed: false, name: 'totalDistributed', type: 'uint256' }, { indexed: true, name: 'resultHash', type: 'bytes32' }] },
  { type: 'event', name: 'PrizeClaimed', anonymous: false, inputs: [{ indexed: true, name: 'winner', type: 'address' }, { indexed: false, name: 'amount', type: 'uint256' }] },
  { type: 'event', name: 'PlatformFeeClaimed', anonymous: false, inputs: [{ indexed: true, name: 'competitionId', type: 'uint256' }, { indexed: true, name: 'recipient', type: 'address' }, { indexed: false, name: 'amount', type: 'uint256' }] },
  { type: 'event', name: 'CompetitionCancelled', anonymous: false, inputs: [{ indexed: true, name: 'competitionId', type: 'uint256' }, { indexed: true, name: 'cancelledBy', type: 'address' }] },
  { type: 'event', name: 'EntryRefunded', anonymous: false, inputs: [{ indexed: true, name: 'competitionId', type: 'uint256' }, { indexed: true, name: 'participant', type: 'address' }, { indexed: false, name: 'amount', type: 'uint256' }] },
  { type: 'event', name: 'AdminContributionReclaimed', anonymous: false, inputs: [{ indexed: true, name: 'competitionId', type: 'uint256' }, { indexed: true, name: 'administrator', type: 'address' }, { indexed: false, name: 'amount', type: 'uint256' }] },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function requireEnv(name) {
  const val = process.env[name]?.trim();
  if (!val) throw new Error(`Missing required environment variable: ${name}`);
  return val;
}

export const E2E_PRIVATE_KEY_ENV_NAMES = [
  'TEST_ADMIN_PRIVATE_KEY',
  'TEST_PLAYER1_PRIVATE_KEY',
  'TEST_PLAYER2_PRIVATE_KEY',
];

export function normalizePrivateKeyEnv(name, rawValue) {
  const raw = rawValue ?? '';
  const trimmed = raw.trim();
  const unquoted =
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'")))
      ? trimmed.slice(1, -1).trim()
      : trimmed;

  const present = unquoted.length > 0;
  const normalized = !present
    ? ''
    : /^0x[0-9a-fA-F]{64}$/.test(unquoted)
      ? `0x${unquoted.slice(2).toLowerCase()}`
      : /^[0-9a-fA-F]{64}$/.test(unquoted)
        ? `0x${unquoted.toLowerCase()}`
        : unquoted;

  return {
    name,
    present,
    length: unquoted.length,
    has0xPrefix: unquoted.startsWith('0x') || unquoted.startsWith('0X'),
    normalized,
    isValidHexPk: /^0x[0-9a-fA-F]{64}$/.test(normalized),
  };
}

export function loadPrivateKeyAccount(name, rawValue = process.env[name]) {
  const info = normalizePrivateKeyEnv(name, rawValue);
  if (!info.present) {
    throw new Error(`${name} is missing/empty (length=0)`);
  }
  if (!info.isValidHexPk) {
    throw new Error(
      `${name} is invalid: expected 32-byte hex private key (64 hex chars, optional 0x prefix); got length=${info.length}, has0xPrefix=${info.has0xPrefix}`
    );
  }
  return privateKeyToAccount(info.normalized);
}

export function privateKeyEnvDiagnostics(names = E2E_PRIVATE_KEY_ENV_NAMES, env = process.env) {
  return names.map((name) => {
    const info = normalizePrivateKeyEnv(name, env[name]);
    return {
      name: info.name,
      present: info.present,
      length: info.length,
      has0xPrefix: info.has0xPrefix,
      acceptedFormat: info.isValidHexPk,
    };
  });
}

function assertNotProductionSupabase(url) {
  const refPath = path.join(process.cwd(), 'supabase', '.temp', 'project-ref');
  if (fs.existsSync(refPath)) {
    const prodRef = fs.readFileSync(refPath, 'utf8').trim();
    if (prodRef && url.includes(prodRef)) {
      throw new Error('REFUSED: STAGING_SUPABASE_URL matches linked production Supabase project-ref!');
    }
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function waitForConfirmations(publicClient, blockNumber, minConfirmations) {
  for (;;) {
    const latest = await publicClient.getBlockNumber();
    const conf = latest >= blockNumber ? Number(latest - blockNumber + 1n) : 0;
    if (conf >= minConfirmations) return conf;
    process.stdout.write(`.`);
    await sleep(4000);
  }
}

async function main() {
  if (!process.argv.includes('--confirm-base-sepolia')) {
    console.error('Safety gate: pass --confirm-base-sepolia ONLY after explicit deployment approval.');
    console.error('Required env: BASE_SEPOLIA_RPC_URL, COMPETITION_ESCROW_ADDRESS, STAGING_SUPABASE_URL,');
    console.error('  STAGING_SUPABASE_SERVICE_ROLE_KEY, TEST_ADMIN_PRIVATE_KEY, TEST_PLAYER1_PRIVATE_KEY, TEST_PLAYER2_PRIVATE_KEY');
    process.exit(1);
  }

  const rpcUrl = requireEnv('BASE_SEPOLIA_RPC_URL');
  const escrowAddr = getAddress(requireEnv('COMPETITION_ESCROW_ADDRESS'));
  const stagingUrl = requireEnv('STAGING_SUPABASE_URL');
  const stagingServiceKey = requireEnv('STAGING_SUPABASE_SERVICE_ROLE_KEY');
  assertNotProductionSupabase(stagingUrl);

  // Testnet-only ephemeral signers supplied from local operator shell (never persisted).
  const keyDiagnostics = privateKeyEnvDiagnostics();
  console.log('Key env diagnostics (no secret values):', JSON.stringify(keyDiagnostics));
  for (const d of keyDiagnostics) {
    assert(d.present && d.acceptedFormat, `${d.name} invalid/missing (present=${d.present}, length=${d.length}, has0xPrefix=${d.has0xPrefix})`);
  }
  const adminAcc = loadPrivateKeyAccount('TEST_ADMIN_PRIVATE_KEY');
  const p1Acc = loadPrivateKeyAccount('TEST_PLAYER1_PRIVATE_KEY');
  const p2Acc = loadPrivateKeyAccount('TEST_PLAYER2_PRIVATE_KEY');

  const signers = [adminAcc.address, p1Acc.address, p2Acc.address].map((a) => a.toLowerCase());
  assert(new Set(signers).size === 3, 'Admin, Player 1 and Player 2 must be distinct wallets.');

  const publicClient = createPublicClient({ chain: baseSepolia, transport: http(rpcUrl) });
  const chainId = await publicClient.getChainId();
  assert(chainId === BASE_SEPOLIA_CHAIN_ID, `Refusing non-Base-Sepolia chainId=${chainId}`);

  const [usdcOnEscrow, usdcDecimals, paused, adminHasAdminRole, adminHasSettlerRole] = await Promise.all([
    publicClient.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'usdc' }),
    publicClient.readContract({ address: BASE_SEPOLIA_USDC, abi: ERC20_ABI, functionName: 'decimals' }),
    publicClient.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'paused' }),
    publicClient.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'hasRole', args: [COMPETITION_ADMIN_ROLE, adminAcc.address] }),
    publicClient.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'hasRole', args: [SETTLER_ROLE, adminAcc.address] }),
  ]);
  assert(usdcOnEscrow.toLowerCase() === BASE_SEPOLIA_USDC.toLowerCase(), `Invalid escrow USDC binding: ${usdcOnEscrow}`);
  assert(Number(usdcDecimals) === USDC_DECIMALS, `Invalid USDC decimals: ${usdcDecimals}`);
  assert(paused === false, 'CompetitionEscrow is paused; cannot run E2E.');
  assert(adminHasAdminRole, 'Admin wallet is missing COMPETITION_ADMIN_ROLE.');
  assert(adminHasSettlerRole, 'Admin wallet is missing SETTLER_ROLE.');

  const adminWallet = createWalletClient({ account: adminAcc, chain: baseSepolia, transport: http(rpcUrl) });
  const p1Wallet = createWalletClient({ account: p1Acc, chain: baseSepolia, transport: http(rpcUrl) });
  const p2Wallet = createWalletClient({ account: p2Acc, chain: baseSepolia, transport: http(rpcUrl) });

  const ENTRY_FEE = 1_000_000n; // 1.00 USDC
  const ADMIN_CONTRIB = 2_000_000n; // 2.00 USDC
  const GROSS_PER_COMP = ENTRY_FEE * 2n + ADMIN_CONTRIB; // 4.00 USDC
  const PLATFORM_FEE = (GROSS_PER_COMP * 500n) / 10000n; // 0.20 USDC (5%)
  const PRIZE = GROSS_PER_COMP - PLATFORM_FEE; // 3.80 USDC (95%)

  const initialEscrowBalance = await publicClient.readContract({ address: BASE_SEPOLIA_USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [escrowAddr] });
  const initialCompetitionCount = await publicClient.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'competitionCount' });

  console.log('--- Preflight Check ---');
  console.log(`Escrow: ${escrowAddr} (chainId ${chainId})`);
  console.log(`Escrow USDC balance: ${formatUnits(initialEscrowBalance, USDC_DECIMALS)} USDC`);
  console.log(`On-chain competitionCount: ${initialCompetitionCount}`);
  console.log(`Admin fees: 5% = ${formatUnits(PLATFORM_FEE, USDC_DECIMALS)} USDC, prize 95% = ${formatUnits(PRIZE, USDC_DECIMALS)} USDC per 4.00 USDC gross`);

  for (const [label, acc, requiredUsdc] of [
    ['TEST_ADMIN', adminAcc, ADMIN_CONTRIB * 2n],
    ['TEST_PLAYER1', p1Acc, ENTRY_FEE * 2n],
    ['TEST_PLAYER2', p2Acc, ENTRY_FEE * 2n],
  ]) {
    const [ethBal, usdcBal, allowance] = await Promise.all([
      publicClient.getBalance({ address: acc.address }),
      publicClient.readContract({ address: BASE_SEPOLIA_USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [acc.address] }),
      publicClient.readContract({ address: BASE_SEPOLIA_USDC, abi: ERC20_ABI, functionName: 'allowance', args: [acc.address, escrowAddr] }),
    ]);
    console.log(`[${label}] ${acc.address}: ${formatUnits(ethBal, 18)} ETH | ${formatUnits(usdcBal, USDC_DECIMALS)} USDC | allowance ${formatUnits(allowance, USDC_DECIMALS)}`);
    assert(acc.address === getAddress(acc.address), 'malformed address');
    assert(ethBal >= MIN_GAS_ETH, `${label} needs >= ${formatUnits(MIN_GAS_ETH, 18)} Base Sepolia ETH for gas.`);
    assert(usdcBal >= requiredUsdc, `${label} needs >= ${formatUnits(requiredUsdc, USDC_DECIMALS)} Base Sepolia USDC.`);
    if (allowance < requiredUsdc) {
      console.warn(`  note: ${label} allowance is below ${formatUnits(requiredUsdc, USDC_DECIMALS)}; exact approvals will be sent.`);
    }
  }

  const supabase = createClient(stagingUrl, stagingServiceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const runId = crypto.randomUUID().slice(0, 8);

  const schemaCheck = await supabase.from('competitions').select('id, is_test, is_published').limit(1);
  if (schemaCheck.error) {
    throw new Error(`Staging schema check failed (apply pending migrations incl. competition is_test/is_published): ${schemaCheck.error.message}`);
  }

  const adminProfile = await supabase.from('profiles').select('id').eq('role', 'super_admin').limit(1).maybeSingle();
  assert(adminProfile.data?.id, 'No super_admin profile found in staging for escrow record created_by.');
  const adminId = adminProfile.data.id;

  async function rpc(fn, args, label) {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) throw new Error(`RPC ${label || fn} failed: ${error.message}`);
    return data;
  }

  async function setupUser(tag, address) {
    // deposit_address is globally UNIQUE, so reuse any test user already bound to this
    // wallet instead of failing on re-runs of the same three operator test wallets.
    const existing = await supabase
      .from('usdc_deposit_addresses')
      .select('user_id')
      .ilike('deposit_address', address)
      .maybeSingle();
    if (existing.error) throw new Error(`deposit address lookup ${tag} failed: ${existing.error.message}`);

    let userId;
    if (existing.data?.user_id) {
      userId = existing.data.user_id;
      const prof = await supabase.from('profiles').select('id').eq('id', userId).maybeSingle();
      if (!prof.data?.id) {
        const { error: pErr } = await supabase.from('profiles').upsert({ id: userId, username: `u_${tag}_${runId}`, display_name: `E2E ${tag}`, role: 'user', status: 'active' });
        if (pErr) throw new Error(`profiles upsert ${tag} failed: ${pErr.message}`);
      }
      console.log(`  reusing existing test user ${userId} bound to ${address}`);
    } else {
      const email = `e2e-${tag}-${runId}@test.local`;
      const generatedPassword = `E2e!${crypto.randomUUID().replaceAll('-', '')}aA1`;
      const { data, error } = await supabase.auth.admin.createUser({ email, password: generatedPassword, email_confirm: true });
      if (error || !data?.user) throw new Error(`createUser ${tag} failed: ${error?.message}`);
      userId = data.user.id;
      const { error: pErr } = await supabase.from('profiles').upsert({ id: userId, username: `u_${tag}_${runId}`, display_name: `E2E ${tag}`, role: 'user', status: 'active' });
      if (pErr) throw new Error(`profiles upsert ${tag} failed: ${pErr.message}`);
      await rpc('assign_user_deposit_address', { p_user_id: userId, p_deposit_address: address, p_key_provider: 'e2e_test', p_derivation_ref: `e2e/${runId}/${tag}` }, `assign_user_deposit_address ${tag}`);
    }

    // Seed user_available to simulate a prior verified deposit so the entry RPC can reserve.
    const avail = await supabase.from('usdc_accounts').select('id').match({ owner_user_id: userId, account_type: 'user_available' }).single();
    if (avail.error || !avail.data) throw new Error(`user_available account missing for ${tag}`);
    const seeded = 10n * ENTRY_FEE;
    const upd = await supabase.from('usdc_accounts').update({ balance_base_units: Number(seeded) }).eq('id', avail.data.id);
    if (upd.error) throw new Error(`seed user_available ${tag} failed: ${upd.error.message}`);
    return userId;
  }

  const user1Id = await setupUser('p1', p1Acc.address);
  const user2Id = await setupUser('p2', p2Acc.address);

  function decodeEscrowEvent(receipt, eventName) {
    for (const log of receipt.logs) {
      try {
        const decoded = decodeEventLog({ abi: ESCROW_ABI, data: log.data, topics: log.topics });
        if (decoded.eventName === eventName) return decoded.args;
      } catch {
        // not an escrow event
      }
    }
    return null;
  }

  async function waitAndVerify(txHash, eventName, expectedArgs, label) {
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    assert(receipt.status === 'success', `${label}: tx reverted (${txHash})`);
    const conf = await waitForConfirmations(publicClient, receipt.blockNumber, MIN_CONFIRMATIONS);
    assert(conf >= MIN_CONFIRMATIONS, `${label}: confirmations ${conf} < ${MIN_CONFIRMATIONS}`);
    const args = decodeEscrowEvent(receipt, eventName);
    assert(args, `${label}: missing ${eventName} event in ${txHash}`);
    const logIndex = receipt.logs.findIndex((log) => {
      try {
        return decodeEventLog({ abi: ESCROW_ABI, data: log.data, topics: log.topics }).eventName === eventName;
      } catch {
        return false;
      }
    });
    for (const [k, v] of Object.entries(expectedArgs)) {
      const got = args[k];
      assert(got !== undefined, `${label}: ${eventName}.${k} missing`);
      assert(got.toString().toLowerCase() === v.toString().toLowerCase(), `${label}: ${eventName}.${k} expected ${v} got ${got}`);
    }
    return { receipt, conf, args, logIndex };
  }

  async function recordEscrowTx({ competitionId, userId, txType, txHash, blockNumber, confirmations, key }) {
    const { error } = await supabase.from('escrow_transactions').upsert({
      competition_id: competitionId,
      user_id: userId ?? null,
      tx_type: txType,
      chain_id: BASE_SEPOLIA_CHAIN_ID,
      contract_address: escrowAddr,
      tx_hash: txHash,
      status: 'confirmed',
      block_number: Number(blockNumber),
      confirmations,
      idempotency_key: key,
      confirmed_at: new Date().toISOString(),
    }, { onConflict: 'idempotency_key' });
    if (error) throw new Error(`escrow_transactions(${txType}) insert failed: ${error.message}`);
  }

  async function createTestCompetition(tag) {
    const block = await publicClient.getBlock();
    const now = block.timestamp;
    const name = `${tag} ${runId}`;
    const opens = now - 60n;
    const closes = now + 3600n;
    const starts = now + 3600n;
    const ends = now + 7200n;

    const createHash = await adminWallet.writeContract({
      address: escrowAddr,
      abi: ESCROW_ABI,
      functionName: 'createCompetition',
      args: [name, 1 /* Weekly */, ENTRY_FEE, 10n, opens, closes, starts, ends],
    });
    const { receipt, conf, args } = await waitAndVerify(createHash, 'CompetitionCreated', { entryFee: ENTRY_FEE, name }, `${tag} create`);
    const escrowId = args.competitionId;
    assert(escrowId > 0n, `${tag}: invalid escrow competition id`);

    const onChain = await publicClient.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'getCompetition', args: [escrowId] });
    assert(onChain.id === escrowId, `${tag}: on-chain id mismatch`);
    assert(onChain.name === name, `${tag}: on-chain name mismatch`);

    const { data: dbComp, error: cErr } = await supabase.from('competitions').insert({
      name,
      frequency: 'weekly',
      status: 'registration_open',
      entry_fee: ENTRY_FEE.toString(),
      max_participants: 10,
      current_participants: 0,
      registration_opens_at: new Date(Number(opens) * 1000).toISOString(),
      registration_closes_at: new Date(Number(closes) * 1000).toISOString(),
      competition_starts_at: new Date(Number(starts) * 1000).toISOString(),
      competition_ends_at: new Date(Number(ends) * 1000).toISOString(),
      is_test: true,
      is_published: false,
    }).select('id, is_test, is_published').single();
    if (cErr) throw new Error(`${tag}: competitions insert failed: ${cErr.message}`);
    assert(dbComp.is_test === true && dbComp.is_published === false, `${tag}: DB competition must be is_test=true and unpublished`);

    await recordEscrowTx({ competitionId: dbComp.id, userId: null, txType: 'create_competition', txHash: createHash, blockNumber: receipt.blockNumber, confirmations: conf, key: `create:${dbComp.id}` });

    // Upcoming -> RegistrationOpen
    const openHash = await adminWallet.writeContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'updateCompetitionStatus', args: [escrowId, 1] });
    await waitAndVerify(openHash, 'CompetitionStatusUpdated', { competitionId: escrowId, newStatus: 1 }, `${tag} open`);

    return { escrowId, dbId: dbComp.id, name };
  }

  async function enterAndConfirm(comp, wallet, userId, squadId) {
    const approveHash = await wallet.writeContract({ address: BASE_SEPOLIA_USDC, abi: ERC20_ABI, functionName: 'approve', args: [escrowAddr, ENTRY_FEE] });
    await publicClient.waitForTransactionReceipt({ hash: approveHash });

    const reserveKey = `reserve:${comp.dbId}:${userId}`;
    await rpc('reserve_usdc_competition_entry', {
      p_user_id: userId,
      p_competition_id: comp.dbId,
      p_stake_base_units: Number(ENTRY_FEE),
      p_min_stake_base_units: Number(ENTRY_FEE),
      p_max_stake_base_units: Number(ENTRY_FEE),
      p_idempotency_key: reserveKey,
    }, 'reserve_usdc_competition_entry');

    const enterHash = await wallet.writeContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'enterCompetition', args: [comp.escrowId, squadId] });
    const { receipt, conf } = await waitAndVerify(enterHash, 'CompetitionEntered', { competitionId: comp.escrowId, participant: wallet.account.address, entryFee: ENTRY_FEE }, `${comp.name} enter`);

    await rpc('confirm_usdc_competition_entry_to_escrow', {
      p_user_id: userId,
      p_competition_id: comp.dbId,
      p_stake_base_units: Number(ENTRY_FEE),
      p_escrow_contract_address: escrowAddr,
      p_tx_hash: enterHash,
      p_idempotency_key: `confirm:${comp.dbId}:${userId}`,
    }, 'confirm_usdc_competition_entry_to_escrow');

    // RPC records the entry row; verify it against chain.
    const row = await supabase.from('escrow_transactions').select('tx_hash, status, confirmations, contract_address').eq('idempotency_key', `escrow_tx:confirm:${comp.dbId}:${userId}`).maybeSingle();
    if (row.data) {
      assert(row.data.tx_hash.toLowerCase() === enterHash.toLowerCase(), 'entry DB tx_hash mismatch');
      assert(row.data.status === 'confirmed' && row.data.confirmations >= MIN_CONFIRMATIONS, 'entry DB not confirmed');
      assert(row.data.contract_address.toLowerCase() === escrowAddr.toLowerCase(), 'entry DB contract mismatch');
    }
    return conf;
  }

  async function adminFund(comp) {
    const approveHash = await adminWallet.writeContract({ address: BASE_SEPOLIA_USDC, abi: ERC20_ABI, functionName: 'approve', args: [escrowAddr, ADMIN_CONTRIB] });
    await publicClient.waitForTransactionReceipt({ hash: approveHash });
    const fundHash = await adminWallet.writeContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'contributeAdminPrize', args: [comp.escrowId, ADMIN_CONTRIB] });
    await waitAndVerify(fundHash, 'AdminPrizeContributed', { competitionId: comp.escrowId, administrator: adminAcc.address, amount: ADMIN_CONTRIB }, `${comp.name} admin fund`);
    await rpc('record_usdc_admin_prize_contribution', {
      p_admin_user_id: adminId,
      p_competition_id: comp.dbId,
      p_gross_amount_base_units: Number(ADMIN_CONTRIB),
      p_admin_wallet_address: adminAcc.address,
      p_escrow_contract_address: escrowAddr,
      p_tx_hash: fundHash,
      p_idempotency_key: `adminfund:${comp.dbId}`,
    }, 'record_usdc_admin_prize_contribution');
    return fundHash;
  }

  // -------------------------------------------------------------------------
  // Competition 1: settlement
  // -------------------------------------------------------------------------
  console.log('\n=== Competition 1: Settlement ===');
  const comp1 = await createTestCompetition('Base Sepolia Settlement E2E');
  await enterAndConfirm(comp1, p1Wallet, user1Id, 1001n);
  await enterAndConfirm(comp1, p2Wallet, user2Id, 1002n);
  await adminFund(comp1);

  const c1BeforeSettle = await publicClient.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'getCompetition', args: [comp1.escrowId] });
  assert(c1BeforeSettle.participantEntryPool === ENTRY_FEE * 2n, 'comp1 participant pool mismatch');
  assert(c1BeforeSettle.adminPrizePool === ADMIN_CONTRIB, 'comp1 admin pool mismatch');
  assert(c1BeforeSettle.platformFeeAccrued === PLATFORM_FEE, `comp1 fee mismatch: ${c1BeforeSettle.platformFeeAccrued}`);
  assert(GROSS_PER_COMP === c1BeforeSettle.participantEntryPool + c1BeforeSettle.adminPrizePool, 'comp1 gross mismatch');

  for (const [status, label] of [[2, 'RegistrationClosed'], [3, 'InProgress'], [4, 'Completed']]) {
    const h = await adminWallet.writeContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'updateCompetitionStatus', args: [comp1.escrowId, status] });
    await waitAndVerify(h, 'CompetitionStatusUpdated', { competitionId: comp1.escrowId, newStatus: status }, `comp1 ${label}`);
  }

  const resultHash = keccak256(toBytes(`cfl:settle:${runId}:${comp1.dbId}`));
  const settleHash = await adminWallet.writeContract({
    address: escrowAddr, abi: ESCROW_ABI, functionName: 'settleCompetition',
    args: [comp1.escrowId, [p1Acc.address], [PRIZE], 0n, resultHash],
  });
  const settle = await waitAndVerify(settleHash, 'CompetitionSettled', { competitionId: comp1.escrowId, totalDistributed: PRIZE, resultHash }, 'comp1 settle');

  const settleRow = await supabase.from('competition_settlements').upsert({
    competition_id: comp1.dbId,
    escrow_competition_id: Number(comp1.escrowId),
    result_hash: resultHash,
    scoring_version: 'pct_change_v1',
    winner_count: 1,
    cutoff_tie_count: 0,
    total_distributed_base_units: Number(PRIZE),
    platform_fee_base_units: Number(PLATFORM_FEE),
    status: 'confirmed',
    settlement_tx_hash: settleHash,
    confirmed_at: new Date().toISOString(),
  }, { onConflict: 'competition_id' }).select('escrow_competition_id, settlement_tx_hash').single();
  if (settleRow.error) throw new Error(`competition_settlements insert failed: ${settleRow.error.message}`);
  assert(settleRow.data.settlement_tx_hash.toLowerCase() === settleHash.toLowerCase(), 'settlement DB tx_hash mismatch');
  await recordEscrowTx({ competitionId: comp1.dbId, userId: null, txType: 'settle', txHash: settleHash, blockNumber: settle.receipt.blockNumber, confirmations: settle.conf, key: `settle:${comp1.dbId}` });

  const claimHash = await p1Wallet.writeContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'claimPrize' });
  const claim = await waitAndVerify(claimHash, 'PrizeClaimed', { winner: p1Acc.address, amount: PRIZE }, 'comp1 prize claim');

  const prizeRow = await supabase.from('competition_prize_claims').upsert({
    competition_id: comp1.dbId,
    user_id: user1Id,
    winner_address: p1Acc.address,
    amount_base_units: Number(PRIZE),
    status: 'claimable',
    claim_tx_hash: null,
    claimed_at: null,
  }, { onConflict: 'competition_id,user_id' }).select('id').single();
  if (prizeRow.error) throw new Error(`competition_prize_claims insert failed: ${prizeRow.error.message}`);
  const creditResult = await rpc('verify_and_credit_competition_prize', {
    p_competition_id: comp1.dbId,
    p_winner_address: p1Acc.address,
    p_user_id: user1Id,
    p_claimed_amount_base_units: Number(PRIZE),
    p_tx_hash: claimHash,
    p_log_index: claim.logIndex,
    p_idempotency_key: `escrow_prize_credit:${BASE_SEPOLIA_CHAIN_ID}:${claimHash}:${claim.logIndex}`,
  }, 'verify_and_credit_competition_prize');
  assert(creditResult?.status === 'credited', `prize credit status expected credited, got ${creditResult?.status}`);
  const creditedRow = await supabase.from('competition_prize_claims')
    .select('status, credit_status, claim_tx_hash, credit_journal_entry_id')
    .eq('competition_id', comp1.dbId).eq('user_id', user1Id).single();
  if (creditedRow.error) throw new Error(`competition_prize_claims read failed: ${creditedRow.error.message}`);
  assert(creditedRow.data.status === 'claimed', 'prize claim status not marked claimed');
  assert(creditedRow.data.credit_status === 'credited', 'prize claim credit_status not credited');
  assert(creditedRow.data.claim_tx_hash.toLowerCase() === claimHash.toLowerCase(), 'prize claim DB tx_hash mismatch');
  assert(Boolean(creditedRow.data.credit_journal_entry_id), 'prize claim missing credit journal entry id');
  await recordEscrowTx({ competitionId: comp1.dbId, userId: user1Id, txType: 'prize_claim', txHash: claimHash, blockNumber: claim.receipt.blockNumber, confirmations: claim.conf, key: `prize:${comp1.dbId}` });

  const feeHash = await adminWallet.writeContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'claimPlatformFees', args: [comp1.escrowId] });
  const fee = await waitAndVerify(feeHash, 'PlatformFeeClaimed', { competitionId: comp1.escrowId, amount: PLATFORM_FEE }, 'comp1 fee claim');
  await recordEscrowTx({ competitionId: comp1.dbId, userId: adminId, txType: 'fee_claim', txHash: feeHash, blockNumber: fee.receipt.blockNumber, confirmations: fee.conf, key: `fee:${comp1.dbId}` });

  // -------------------------------------------------------------------------
  // Competition 2: cancellation
  // -------------------------------------------------------------------------
  console.log('\n=== Competition 2: Cancellation ===');
  const comp2 = await createTestCompetition('Base Sepolia Cancellation E2E');
  await enterAndConfirm(comp2, p1Wallet, user1Id, 2001n);
  await enterAndConfirm(comp2, p2Wallet, user2Id, 2002n);
  await adminFund(comp2);

  const cancelHash = await adminWallet.writeContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'cancelCompetition', args: [comp2.escrowId] });
  await waitAndVerify(cancelHash, 'CompetitionCancelled', { competitionId: comp2.escrowId, cancelledBy: adminAcc.address }, 'comp2 cancel');

  const refunds = [
    [p1Wallet, user1Id],
    [p2Wallet, user2Id],
  ];
  for (const [wallet, userId] of refunds) {
    const rHash = await wallet.writeContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'claimRefund', args: [comp2.escrowId] });
    const r = await waitAndVerify(rHash, 'EntryRefunded', { competitionId: comp2.escrowId, participant: wallet.account.address, amount: ENTRY_FEE }, 'comp2 refund');
    await rpc('refund_usdc_competition_entry', {
      p_user_id: userId, p_competition_id: comp2.dbId, p_stake_base_units: Number(ENTRY_FEE), p_already_in_pool: true, p_tx_hash: rHash, p_idempotency_key: `refund:${comp2.dbId}:${userId}`,
    }, 'refund_usdc_competition_entry');
    await recordEscrowTx({ competitionId: comp2.dbId, userId, txType: 'refund', txHash: rHash, blockNumber: r.receipt.blockNumber, confirmations: r.conf, key: `refund:${comp2.dbId}:${userId}` });
  }

  const reclaimHash = await adminWallet.writeContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'reclaimAdminContributionOnCancel', args: [comp2.escrowId] });
  const reclaim = await waitAndVerify(reclaimHash, 'AdminContributionReclaimed', { competitionId: comp2.escrowId, administrator: adminAcc.address, amount: ADMIN_CONTRIB }, 'comp2 admin reclaim');
  await rpc('refund_usdc_admin_prize_contribution', {
    p_admin_user_id: adminId, p_competition_id: comp2.dbId, p_gross_amount_base_units: Number(ADMIN_CONTRIB), p_tx_hash: reclaimHash, p_idempotency_key: `adminrefund:${comp2.dbId}`,
  }, 'refund_usdc_admin_prize_contribution');
  await recordEscrowTx({ competitionId: comp2.dbId, userId: adminId, txType: 'refund', txHash: reclaimHash, blockNumber: reclaim.receipt.blockNumber, confirmations: reclaim.conf, key: `adminrefund:${comp2.dbId}` });

  // -------------------------------------------------------------------------
  // Final on-chain + DB reconciliation
  // -------------------------------------------------------------------------
  console.log('\n=== Final Reconciliation ===');
  const [c1Final, c2Final, finalEscrowBalance, finalCompetitionCount] = await Promise.all([
    publicClient.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'getCompetition', args: [comp1.escrowId] }),
    publicClient.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'getCompetition', args: [comp2.escrowId] }),
    publicClient.readContract({ address: BASE_SEPOLIA_USDC, abi: ERC20_ABI, functionName: 'balanceOf', args: [escrowAddr] }),
    publicClient.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'competitionCount' }),
  ]);

  console.log(`Competition 1 (Settlement): status=${c1Final.status} (5=Settled), totalDistributed=${formatUnits(c1Final.totalDistributed, USDC_DECIMALS)} USDC, fee=${formatUnits(c1Final.platformFeeAccrued, USDC_DECIMALS)} USDC, feeClaimed=${c1Final.platformFeeClaimed}`);
  console.log(`Competition 2 (Cancellation): status=${c2Final.status} (6=Cancelled), platformFeeAccrued=${formatUnits(c2Final.platformFeeAccrued, USDC_DECIMALS)} USDC`);
  console.log(`Escrow USDC: initial=${formatUnits(initialEscrowBalance, USDC_DECIMALS)} final=${formatUnits(finalEscrowBalance, USDC_DECIMALS)}`);
  console.log(`competitionCount: ${initialCompetitionCount} -> ${finalCompetitionCount} (expected +2)`);

  assert(c1Final.status === 5, 'Competition 1 not Settled');
  assert(c1Final.totalDistributed === PRIZE, 'Competition 1 prize mismatch');
  assert(c1Final.platformFeeClaimed === true, 'Competition 1 platform fee not claimed');
  assert(c1Final.platformFeeAccrued === PLATFORM_FEE, 'Competition 1 fee accrual mismatch');

  assert(c2Final.status === 6, 'Competition 2 not Cancelled');
  assert(c2Final.platformFeeAccrued === 0n, 'Competition 2 retained a fee on cancellation');

  assert(finalCompetitionCount === initialCompetitionCount + 2n, 'competitionCount did not increase by exactly 2');

  // The strictest stranded-funds proof: after both lifecycles the escrow token
  // balance returns to its pre-test value, so no USDC is stranded.
  assert(finalEscrowBalance === initialEscrowBalance, `Stranded USDC detected: escrow ${formatUnits(finalEscrowBalance, USDC_DECIMALS)} != initial ${formatUnits(initialEscrowBalance, USDC_DECIMALS)}`);

  // DB <-> chain consistency for DB records touched above.
  const [db1, db2, escrowRows, settleDb, prizeDb] = await Promise.all([
    supabase.from('competitions').select('id, is_test, is_published, status').eq('id', comp1.dbId).single(),
    supabase.from('competitions').select('id, is_test, is_published, status').eq('id', comp2.dbId).single(),
    supabase.from('escrow_transactions').select('tx_hash, status, confirmations, competition_id, contract_address').in('competition_id', [comp1.dbId, comp2.dbId]),
    supabase.from('competition_settlements').select('settlement_tx_hash, escrow_competition_id').eq('competition_id', comp1.dbId).single(),
    supabase.from('competition_prize_claims').select('claim_tx_hash').eq('competition_id', comp1.dbId).single(),
  ]);
  assert(db1.data?.is_test === true && db1.data?.is_published === false, 'DB competition 1 visibility flags wrong');
  assert(db2.data?.is_test === true && db2.data?.is_published === false, 'DB competition 2 visibility flags wrong');
  assert(settleDb.data?.settlement_tx_hash.toLowerCase() === settleHash.toLowerCase(), 'settlement DB row mismatch');
  assert(Number(settleDb.data?.escrow_competition_id) === Number(comp1.escrowId), 'settlement escrow id mismatch');
  assert(prizeDb.data?.claim_tx_hash.toLowerCase() === claimHash.toLowerCase(), 'prize claim DB row mismatch');
  for (const row of escrowRows.data || []) {
    assert(row.status === 'confirmed', 'escrow_transactions row not confirmed');
    assert(row.confirmations >= MIN_CONFIRMATIONS, 'escrow_transactions row below confirmation threshold');
    assert(row.contract_address.toLowerCase() === escrowAddr.toLowerCase(), 'escrow_transactions contract mismatch');
    const receipt = await publicClient.getTransactionReceipt({ hash: row.tx_hash });
    assert(receipt.status === 'success', `DB tx ${row.tx_hash} not successful on-chain`);
  }

  console.log('\n=== BASE SEPOLIA E2E LIFECYCLE: SUCCESS (settlement + cancellation, 0 USDC stranded) ===');
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch((err) => {
    console.error('\nBASE SEPOLIA E2E FATAL:', err?.message || err);
    process.exit(1);
  });
}

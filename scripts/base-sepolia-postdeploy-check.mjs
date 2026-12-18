#!/usr/bin/env node
/**
 * Base Sepolia (84532) Post-Deployment Verification Script (100% READ-ONLY)
 *
 * Verifies a deployed CompetitionEscrow instance on Base Sepolia:
 * - RPC chainId === 84532
 * - Bytecode exists at COMPETITION_ESCROW_ADDRESS
 * - usdc() === 0x036CbD53842c5426634e7929541eC2318f3dCF7e (symbol=USDC, decimals=6)
 * - platformFeeRecipient() matches expected PLATFORM_FEE_RECIPIENT
 * - paused() === false
 * - ESCROW_SUPER_ADMIN holds DEFAULT_ADMIN_ROLE, COMPETITION_ADMIN_ROLE, SETTLER_ROLE, PAUSER_ROLE
 * - DEPLOYER_ADDRESS (if distinct from superAdmin) holds ZERO privileged roles
 * - Optional dedicated operational role checks (ESCROW_COMPETITION_ADMIN, ESCROW_SETTLER, ESCROW_PAUSER)
 * - Optional BaseScan Sepolia verification check via Etherscan V2 API
 */

import { createPublicClient, getAddress, http, isAddress } from 'viem';
import { baseSepolia } from 'viem/chains';

const BASE_SEPOLIA_CHAIN_ID = 84532;
const BASE_SEPOLIA_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

const ESCROW_ABI = [
  { type: 'function', name: 'usdc', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'platformFeeRecipient', stateMutability: 'view', inputs: [], outputs: [{ type: 'address' }] },
  { type: 'function', name: 'paused', stateMutability: 'view', inputs: [], outputs: [{ type: 'bool' }] },
  { type: 'function', name: 'competitionCount', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'DEFAULT_ADMIN_ROLE', stateMutability: 'view', inputs: [], outputs: [{ type: 'bytes32' }] },
  { type: 'function', name: 'COMPETITION_ADMIN_ROLE', stateMutability: 'view', inputs: [], outputs: [{ type: 'bytes32' }] },
  { type: 'function', name: 'SETTLER_ROLE', stateMutability: 'view', inputs: [], outputs: [{ type: 'bytes32' }] },
  { type: 'function', name: 'PAUSER_ROLE', stateMutability: 'view', inputs: [], outputs: [{ type: 'bytes32' }] },
  {
    type: 'function',
    name: 'hasRole',
    stateMutability: 'view',
    inputs: [{ type: 'bytes32' }, { type: 'address' }],
    outputs: [{ type: 'bool' }],
  },
];

const ERC20_ABI = [
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'symbol', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
];

let failures = 0;
function check(ok, label, detail) {
  if (!ok) failures++;
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${label} — ${detail}`);
}

async function main() {
  const escrowRaw = process.env.COMPETITION_ESCROW_ADDRESS?.trim() || process.argv[2];
  if (!escrowRaw || !isAddress(escrowRaw)) {
    console.error('Usage: COMPETITION_ESCROW_ADDRESS=0x... node scripts/base-sepolia-postdeploy-check.mjs');
    process.exit(1);
  }
  const escrowAddr = getAddress(escrowRaw);
  const rpcUrl = process.env.BASE_SEPOLIA_RPC_URL?.trim() || 'https://sepolia.base.org';
  const client = createPublicClient({ chain: baseSepolia, transport: http(rpcUrl) });

  console.log(`=== Base Sepolia Post-Deployment Verification (${escrowAddr}) ===\n`);

  const chainId = await client.getChainId();
  check(chainId === BASE_SEPOLIA_CHAIN_ID, 'Chain ID', `chainId=${chainId} (expected ${BASE_SEPOLIA_CHAIN_ID})`);

  const code = await client.getCode({ address: escrowAddr });
  check(Boolean(code && code !== '0x'), 'Contract Bytecode', code ? `${(code.length - 2) / 2} bytes deployed` : 'empty');

  const [usdcAddr, feeRecipient, paused, competitionCount, defaultAdminRole, compAdminRole, settlerRole, pauserRole] =
    await Promise.all([
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'usdc' }),
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'platformFeeRecipient' }),
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'paused' }),
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'competitionCount' }),
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'DEFAULT_ADMIN_ROLE' }),
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'COMPETITION_ADMIN_ROLE' }),
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'SETTLER_ROLE' }),
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'PAUSER_ROLE' }),
    ]);

  const [decimals, symbol] = await Promise.all([
    client.readContract({ address: usdcAddr, abi: ERC20_ABI, functionName: 'decimals' }),
    client.readContract({ address: usdcAddr, abi: ERC20_ABI, functionName: 'symbol' }),
  ]);

  check(
    usdcAddr.toLowerCase() === BASE_SEPOLIA_USDC.toLowerCase() && Number(decimals) === 6 && symbol === 'USDC',
    'Native Base Sepolia USDC Binding',
    `usdc=${usdcAddr}, symbol=${symbol}, decimals=${decimals}`
  );

  const expectedFee = process.env.PLATFORM_FEE_RECIPIENT?.trim();
  if (expectedFee && isAddress(expectedFee)) {
    check(
      feeRecipient.toLowerCase() === expectedFee.toLowerCase(),
      'Platform Fee Recipient',
      `onChain=${feeRecipient}, expected=${getAddress(expectedFee)}`
    );
  } else {
    check(feeRecipient !== '0x0000000000000000000000000000000000000000', 'Platform Fee Recipient', `onChain=${feeRecipient}`);
  }

  check(paused === false, 'Initial Pause State', `paused=${paused}, competitionCount=${competitionCount}`);

  const superAdmin = process.env.ESCROW_SUPER_ADMIN?.trim();
  if (superAdmin && isAddress(superAdmin)) {
    const sa = getAddress(superAdmin);
    const [rDef, rAdmin, rSettle, rPause] = await Promise.all([
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'hasRole', args: [defaultAdminRole, sa] }),
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'hasRole', args: [compAdminRole, sa] }),
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'hasRole', args: [settlerRole, sa] }),
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'hasRole', args: [pauserRole, sa] }),
    ]);
    check(
      rDef && rAdmin && rSettle && rPause,
      'Super Admin Role Matrix',
      `${sa}: DEFAULT_ADMIN=${rDef}, COMPETITION_ADMIN=${rAdmin}, SETTLER=${rSettle}, PAUSER=${rPause}`
    );
  }

  const deployer = process.env.DEPLOYER_ADDRESS?.trim();
  if (deployer && isAddress(deployer) && (!superAdmin || deployer.toLowerCase() !== superAdmin.toLowerCase())) {
    const dep = getAddress(deployer);
    const [dDef, dAdmin, dSettle, dPause] = await Promise.all([
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'hasRole', args: [defaultAdminRole, dep] }),
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'hasRole', args: [compAdminRole, dep] }),
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'hasRole', args: [settlerRole, dep] }),
      client.readContract({ address: escrowAddr, abi: ESCROW_ABI, functionName: 'hasRole', args: [pauserRole, dep] }),
    ]);
    check(
      !dDef && !dAdmin && !dSettle && !dPause,
      'Deployer Zero-Privilege Check',
      `${dep} holds zero roles (DEFAULT=${dDef}, ADMIN=${dAdmin}, SETTLER=${dSettle}, PAUSER=${dPause})`
    );
  }

  // Optional operational role assertions
  const roleTargets = [
    ['ESCROW_COMPETITION_ADMIN', compAdminRole, process.env.ESCROW_COMPETITION_ADMIN?.trim()],
    ['ESCROW_SETTLER', settlerRole, process.env.ESCROW_SETTLER?.trim()],
    ['ESCROW_PAUSER', pauserRole, process.env.ESCROW_PAUSER?.trim()],
  ];
  for (const [name, roleHash, addr] of roleTargets) {
    if (!addr || !isAddress(addr)) continue;
    const has = await client.readContract({
      address: escrowAddr,
      abi: ESCROW_ABI,
      functionName: 'hasRole',
      args: [roleHash, getAddress(addr)],
    });
    check(has, `Operational Role (${name})`, `${getAddress(addr)} hasRole=${has}`);
  }

  // Optional BaseScan Sepolia source verification status via Etherscan V2 API
  const apiKey = process.env.BASESCAN_API_KEY?.trim();
  if (apiKey) {
    try {
      const url = `https://api.etherscan.io/v2/api?chainid=84532&module=contract&action=getabi&address=${escrowAddr}&apikey=${encodeURIComponent(apiKey)}`;
      const res = await fetch(url);
      const json = await res.json();
      const verified = json?.status === '1' && typeof json?.result === 'string' && json.result.includes('enterCompetition');
      check(verified, 'BaseScan Sepolia Source Verification', verified ? 'Verified ABI returned' : `Not verified (${json?.result || 'unknown'})`);
    } catch (err) {
      check(false, 'BaseScan Sepolia Source Verification', err instanceof Error ? err.message : String(err));
    }
  }

  console.log(`\nExplorer: https://sepolia.basescan.org/address/${escrowAddr}`);
  console.log(`=== POST-DEPLOY SUMMARY: ${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} FAILED`} ===`);
  if (failures > 0) process.exit(1);
}

main().catch((err) => {
  console.error('POST-DEPLOY CHECK FATAL:', err?.message || err);
  process.exit(1);
});

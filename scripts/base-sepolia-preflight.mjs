#!/usr/bin/env node
/**
 * Base Sepolia (84532) Pre-Deployment Preflight Validator (100% READ-ONLY)
 *
 * Checks RPC connectivity, native Base Sepolia USDC (address + 6 decimals),
 * deployer wallet ETH balance, Safe/Super Admin & PLATFORM_FEE_RECIPIENT addresses,
 * BaseScan API key presence, staging-vs-production Supabase isolation, and
 * NEXT_PUBLIC_* secret/private-key leak hygiene.
 *
 * NEVER sends transactions, NEVER modifies databases, and NEVER prints secret values.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPublicClient, encodeDeployData, formatEther, formatGwei, getAddress, http, isAddress } from 'viem';
import { baseSepolia } from 'viem/chains';

const BASE_SEPOLIA_CHAIN_ID = 84532;
const BASE_SEPOLIA_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';

// Gas-based deployment cost safety parameters (replaces arbitrary fixed ETH floor)
export const FALLBACK_DEPLOYMENT_GAS_ESTIMATE = 3_500_000n;
export const GAS_SAFETY_MARGIN_MULTIPLIER = 3n;
export const L1_DATA_AND_SPIKE_BUFFER_WEI = 200_000_000_000_000n; // 0.0002 ETH buffer for Base L1 data fee + gas volatility
const MIN_EFFECTIVE_GAS_PRICE_WEI = 1_000_000n; // 0.001 gwei floor if RPC reports 0

export function readLatestDryRunGasLimit(cwd = process.cwd()) {
  try {
    const dryRunPath = path.join(
      cwd,
      'contracts',
      'broadcast',
      'DeployCompetitionEscrow.s.sol',
      String(BASE_SEPOLIA_CHAIN_ID),
      'dry-run',
      'run-latest.json'
    );
    if (!fs.existsSync(dryRunPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(dryRunPath, 'utf8'));
    if (Number(parsed?.chain) !== BASE_SEPOLIA_CHAIN_ID) return null;
    const rawGas = parsed?.transactions?.[0]?.transaction?.gas;
    if (typeof rawGas !== 'string' && typeof rawGas !== 'number' && typeof rawGas !== 'bigint') return null;
    const gas = BigInt(rawGas);
    return gas > 0n ? gas : null;
  } catch {
    return null;
  }
}

export async function estimateLiveDeploymentGas({
  client,
  deployerAddr,
  feeRecipientAddr,
  superAdminAddr,
  cwd = process.cwd(),
}) {
  try {
    if (!feeRecipientAddr || !superAdminAddr) return null;
    if (
      !isAddress(feeRecipientAddr) ||
      !isAddress(superAdminAddr) ||
      feeRecipientAddr.toLowerCase() === ZERO_ADDRESS ||
      superAdminAddr.toLowerCase() === ZERO_ADDRESS ||
      feeRecipientAddr.toLowerCase() === BASE_SEPOLIA_USDC.toLowerCase() ||
      superAdminAddr.toLowerCase() === BASE_SEPOLIA_USDC.toLowerCase() ||
      feeRecipientAddr.toLowerCase() === superAdminAddr.toLowerCase()
    ) {
      return null;
    }
    const artifactPath = path.join(cwd, 'contracts', 'out', 'CompetitionEscrow.sol', 'CompetitionEscrow.json');
    if (!fs.existsSync(artifactPath)) return null;
    const artifact = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
    const bytecode = artifact?.bytecode?.object;
    if (!Array.isArray(artifact?.abi) || typeof bytecode !== 'string' || !bytecode.startsWith('0x')) return null;

    const data = encodeDeployData({
      abi: artifact.abi,
      bytecode,
      args: [BASE_SEPOLIA_USDC, getAddress(feeRecipientAddr), getAddress(superAdminAddr)],
    });
    const gas = await client.estimateGas({ account: getAddress(deployerAddr), data });
    return gas > 0n ? gas : null;
  } catch {
    return null;
  }
}

export function evaluateDeployerGasCoverage({
  balanceWei,
  gasEstimate,
  gasPriceWei,
  safetyMarginMultiplier = GAS_SAFETY_MARGIN_MULTIPLIER,
  bufferWei = L1_DATA_AND_SPIKE_BUFFER_WEI,
}) {
  const balance = BigInt(balanceWei);
  const gas = BigInt(gasEstimate);
  const gasPrice = BigInt(gasPriceWei);
  const margin = BigInt(safetyMarginMultiplier);
  const buffer = BigInt(bufferWei);

  if (gas <= 0n || gasPrice <= 0n || margin < 1n || buffer < 0n) {
    throw new Error('Invalid gas coverage inputs');
  }

  const estimatedCostWei = gas * gasPrice;
  const requiredWei = estimatedCostWei * margin + buffer;
  const sufficient = balance >= requiredWei;
  const coverageMultiple =
    estimatedCostWei > 0n ? Number((balance * 10n) / estimatedCostWei) / 10 : 0;

  return {
    sufficient,
    balanceWei: balance,
    gasEstimate: gas,
    gasPriceWei: gasPrice,
    estimatedCostWei,
    requiredWei,
    safetyMarginMultiplier: margin,
    bufferWei: buffer,
    coverageMultiple,
  };
}

const ERC20_META_ABI = [
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'symbol', stateMutability: 'view', inputs: [], outputs: [{ type: 'string' }] },
];

const checks = [];
function record(status, label, detail) {
  checks.push({ status, label, detail });
  const icon = status === 'PASS' ? 'PASS' : status === 'WARN' ? 'WARN' : 'FAIL';
  console.log(`[${icon}] ${label} — ${detail}`);
}

function readLinkedProjectRef() {
  const refPath = path.join(process.cwd(), 'supabase', '.temp', 'project-ref');
  if (!fs.existsSync(refPath)) return null;
  return fs.readFileSync(refPath, 'utf8').trim() || null;
}

function scanEnvForPublicSecretLeaks() {
  const suspiciousPublicKeys = [];
  const forbiddenPatterns = [/PRIVATE_KEY/i, /MNEMONIC/i, /SEED_PHRASE/i, /SERVICE_ROLE/i, /SECRET/i, /DEPLOYER_KEY/i];

  for (const key of Object.keys(process.env)) {
    if (!key.startsWith('NEXT_PUBLIC_')) continue;
    if (forbiddenPatterns.some((re) => re.test(key))) {
      suspiciousPublicKeys.push(`env:${key}`);
    }
    const val = process.env[key] || '';
    if (/^0x[a-fA-F0-9]{64}$/.test(val.trim())) {
      suspiciousPublicKeys.push(`env:${key}(64-hex-value)`);
    }
  }

  const envLocalPath = path.join(process.cwd(), '.env.local');
  if (fs.existsSync(envLocalPath)) {
    const lines = fs.readFileSync(envLocalPath, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const m = /^(NEXT_PUBLIC_[A-Za-z0-9_]+)=(.*)$/.exec(line.trim());
      if (!m) continue;
      const [, k, v] = m;
      if (forbiddenPatterns.some((re) => re.test(k))) {
        suspiciousPublicKeys.push(`.env.local:${k}`);
      }
      if (/^0x[a-fA-F0-9]{64}$/.test(v.trim().replace(/^['"]|['"]$/g, ''))) {
        suspiciousPublicKeys.push(`.env.local:${k}(64-hex-value)`);
      }
    }
  }
  return suspiciousPublicKeys;
}

async function main() {
  console.log('=== Base Sepolia (84532) Deployment Preflight Check (READ-ONLY) ===\n');

  // 1. Mainnet flag guardrail
  const enableMainnet = String(process.env.NEXT_PUBLIC_ENABLE_MAINNET || 'false').toLowerCase();
  if (enableMainnet === 'true' || enableMainnet === '1') {
    record('FAIL', 'Mainnet Guardrail', 'NEXT_PUBLIC_ENABLE_MAINNET must be false for Base Sepolia staging');
  } else {
    record('PASS', 'Mainnet Guardrail', 'NEXT_PUBLIC_ENABLE_MAINNET is false');
  }

  // 2. NEXT_PUBLIC_* private key / secret hygiene
  const leaks = scanEnvForPublicSecretLeaks();
  if (leaks.length > 0) {
    record('FAIL', 'Frontend Env Hygiene', `Forbidden secret/key pattern in NEXT_PUBLIC_*: ${leaks.join(', ')}`);
  } else {
    record('PASS', 'Frontend Env Hygiene', 'Zero private keys or service secrets in NEXT_PUBLIC_* variables');
  }

  // 3. Base Sepolia RPC connectivity & chainId 84532
  const rpcUrl = process.env.BASE_SEPOLIA_RPC_URL?.trim() || 'https://sepolia.base.org';
  const usingPublicRpc = rpcUrl === 'https://sepolia.base.org';
  const client = createPublicClient({ chain: baseSepolia, transport: http(rpcUrl) });

  try {
    const [chainId, latestBlock] = await Promise.all([client.getChainId(), client.getBlockNumber()]);
    if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
      record('FAIL', 'Base Sepolia RPC Chain ID', `Expected ${BASE_SEPOLIA_CHAIN_ID}, got ${chainId}`);
    } else if (usingPublicRpc) {
      record(
        'WARN',
        'Base Sepolia RPC',
        `Connected (chainId=${chainId}, block=${latestBlock}), but BASE_SEPOLIA_RPC_URL is unset (using rate-limited public fallback)`
      );
    } else {
      record('PASS', 'Base Sepolia RPC', `Dedicated RPC connected (chainId=${chainId}, block=${latestBlock})`);
    }

    // 4. Native Base Sepolia USDC validation (address, bytecode, 6 decimals, symbol)
    const usdcCode = await client.getCode({ address: BASE_SEPOLIA_USDC });
    if (!usdcCode || usdcCode === '0x') {
      record('FAIL', 'Native Base Sepolia USDC', `No bytecode at ${BASE_SEPOLIA_USDC}`);
    } else {
      const [decimals, symbol] = await Promise.all([
        client.readContract({ address: BASE_SEPOLIA_USDC, abi: ERC20_META_ABI, functionName: 'decimals' }),
        client.readContract({ address: BASE_SEPOLIA_USDC, abi: ERC20_META_ABI, functionName: 'symbol' }),
      ]);
      if (Number(decimals) === 6 && symbol === 'USDC') {
        record('PASS', 'Native Base Sepolia USDC', `${BASE_SEPOLIA_USDC} verified (symbol=${symbol}, decimals=${decimals})`);
      } else {
        record('FAIL', 'Native Base Sepolia USDC', `Unexpected token metadata: symbol=${symbol}, decimals=${decimals}`);
      }
    }

    const superAdminRaw = process.env.ESCROW_SUPER_ADMIN?.trim();
    const feeRecipientRaw = process.env.PLATFORM_FEE_RECIPIENT?.trim();
    const allowEoa = String(process.env.ALLOW_EOA_SUPER_ADMIN || 'false').toLowerCase() === 'true';

    // 5. Deployer wallet check (public address only — never pass private key to this script)
    const deployerAddr = process.env.DEPLOYER_ADDRESS?.trim();
    if (!deployerAddr) {
      record('FAIL', 'Deployer Wallet', 'DEPLOYER_ADDRESS is not set (provide public 0x address of Base Sepolia deployer)');
    } else if (!isAddress(deployerAddr)) {
      record('FAIL', 'Deployer Wallet', `Invalid EVM address: ${deployerAddr}`);
    } else {
      const checksummedDeployer = getAddress(deployerAddr);
      const [balance, rpcGasPrice, feeEstimate, liveGas] = await Promise.all([
        client.getBalance({ address: checksummedDeployer }),
        client.getGasPrice(),
        client.estimateFeesPerGas().catch(() => null),
        estimateLiveDeploymentGas({
          client,
          deployerAddr: checksummedDeployer,
          feeRecipientAddr: feeRecipientRaw,
          superAdminAddr: superAdminRaw,
        }),
      ]);
      const dryRunGas = readLatestDryRunGasLimit();

      let gasEstimate;
      let gasSource;
      if (liveGas && dryRunGas) {
        gasEstimate = liveGas > dryRunGas ? liveGas : dryRunGas;
        gasSource = `max(rpc_estimateGas=${liveGas}, dry_run_gasLimit=${dryRunGas})`;
      } else if (liveGas) {
        gasEstimate = liveGas;
        gasSource = `rpc_estimateGas=${liveGas}`;
      } else if (dryRunGas) {
        gasEstimate = dryRunGas;
        gasSource = `dry_run_gasLimit=${dryRunGas}`;
      } else {
        gasEstimate = FALLBACK_DEPLOYMENT_GAS_ESTIMATE;
        gasSource = `conservative_fallback=${FALLBACK_DEPLOYMENT_GAS_ESTIMATE}`;
      }

      const maxFeePerGas = feeEstimate?.maxFeePerGas ?? 0n;
      let effectiveGasPriceWei = maxFeePerGas > rpcGasPrice ? maxFeePerGas : rpcGasPrice;
      if (effectiveGasPriceWei < MIN_EFFECTIVE_GAS_PRICE_WEI) {
        effectiveGasPriceWei = MIN_EFFECTIVE_GAS_PRICE_WEI;
      }

      const coverage = evaluateDeployerGasCoverage({
        balanceWei: balance,
        gasEstimate,
        gasPriceWei: effectiveGasPriceWei,
      });

      const detail =
        `${checksummedDeployer} has ${formatEther(coverage.balanceWei)} ETH on Base Sepolia ` +
        `(est. deploy cost ${formatEther(coverage.estimatedCostWei)} ETH at ${formatGwei(coverage.gasPriceWei)} gwei ` +
        `for ${coverage.gasEstimate} gas [${gasSource}]; required with ${coverage.safetyMarginMultiplier}x margin + ` +
        `${formatEther(coverage.bufferWei)} ETH L1/spike buffer: ${formatEther(coverage.requiredWei)} ETH; ` +
        `~${coverage.coverageMultiple}x est. cost)`;

      if (!coverage.sufficient) {
        record('FAIL', 'Deployer ETH Balance', `Insufficient balance for deployment + safety margin — ${detail}`);
      } else {
        record('PASS', 'Deployer ETH Balance', detail);
      }
    }

    // 6. ESCROW_SUPER_ADMIN validation (Safe multisig or explicitly opted-in hardware EOA)

    if (!superAdminRaw) {
      record('FAIL', 'ESCROW_SUPER_ADMIN', 'Not set (provide Base Sepolia Safe multisig or hardware-wallet address)');
    } else if (!isAddress(superAdminRaw) || superAdminRaw.toLowerCase() === '0x0000000000000000000000000000000000000000') {
      record('FAIL', 'ESCROW_SUPER_ADMIN', `Invalid or zero address: ${superAdminRaw}`);
    } else if (superAdminRaw.toLowerCase() === BASE_SEPOLIA_USDC.toLowerCase()) {
      record('FAIL', 'ESCROW_SUPER_ADMIN', 'Cannot equal USDC contract address');
    } else {
      const checksummed = getAddress(superAdminRaw);
      const code = await client.getCode({ address: checksummed });
      const isContract = Boolean(code && code !== '0x');
      if (isContract) {
        record('PASS', 'ESCROW_SUPER_ADMIN', `${checksummed} verified as deployed smart contract / Safe on Base Sepolia`);
      } else if (allowEoa) {
        record('WARN', 'ESCROW_SUPER_ADMIN', `${checksummed} is an EOA (ALLOW_EOA_SUPER_ADMIN=true; prefer Safe multisig)`);
      } else {
        record(
          'FAIL',
          'ESCROW_SUPER_ADMIN',
          `${checksummed} has no contract bytecode on Base Sepolia; deploy a Safe or set ALLOW_EOA_SUPER_ADMIN=true for hardware wallet`
        );
      }
    }

    // 7. PLATFORM_FEE_RECIPIENT validation
    if (!feeRecipientRaw) {
      record('FAIL', 'PLATFORM_FEE_RECIPIENT', 'Not set (provide dedicated fee treasury address on Base Sepolia)');
    } else if (!isAddress(feeRecipientRaw) || feeRecipientRaw.toLowerCase() === '0x0000000000000000000000000000000000000000') {
      record('FAIL', 'PLATFORM_FEE_RECIPIENT', `Invalid or zero address: ${feeRecipientRaw}`);
    } else if (feeRecipientRaw.toLowerCase() === BASE_SEPOLIA_USDC.toLowerCase()) {
      record('FAIL', 'PLATFORM_FEE_RECIPIENT', 'Cannot equal USDC contract address');
    } else if (superAdminRaw && feeRecipientRaw.toLowerCase() === superAdminRaw.toLowerCase()) {
      record('FAIL', 'PLATFORM_FEE_RECIPIENT', 'Must be distinct from ESCROW_SUPER_ADMIN');
    } else {
      record('PASS', 'PLATFORM_FEE_RECIPIENT', `${getAddress(feeRecipientRaw)} valid & distinct`);
    }
  } catch (err) {
    record('FAIL', 'Base Sepolia RPC Connectivity', err instanceof Error ? err.message : String(err));
  }

  // 8. BaseScan / Etherscan V2 API key presence
  if (!process.env.BASESCAN_API_KEY?.trim()) {
    record('FAIL', 'BASESCAN_API_KEY', 'Not set (required for BaseScan Sepolia source verification via Etherscan V2 API)');
  } else {
    record('PASS', 'BASESCAN_API_KEY', 'Configured (value redacted)');
  }

  // 9. Staging Supabase isolation check (NEVER mix with linked production project!)
  const linkedProdRef = readLinkedProjectRef();
  const stagingUrl = process.env.STAGING_SUPABASE_URL?.trim();
  const stagingServiceKey = process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!stagingUrl || !stagingServiceKey) {
    record(
      'FAIL',
      'Staging Supabase Environment',
      'STAGING_SUPABASE_URL and/or STAGING_SUPABASE_SERVICE_ROLE_KEY not set (provision a separate staging Supabase project)'
    );
  } else if (linkedProdRef && stagingUrl.includes(linkedProdRef)) {
    record(
      'FAIL',
      'Staging/Production Isolation',
      'CRITICAL: STAGING_SUPABASE_URL matches the linked production Supabase project-ref! Refusing to mix environments.'
    );
  } else if (process.env.NEXT_PUBLIC_SUPABASE_URL && stagingUrl === process.env.NEXT_PUBLIC_SUPABASE_URL.trim()) {
    record(
      'WARN',
      'Staging/Production Isolation',
      'STAGING_SUPABASE_URL equals NEXT_PUBLIC_SUPABASE_URL in current shell; verify this is NOT production.'
    );
  } else {
    record('PASS', 'Staging Supabase Isolation', `Separate staging Supabase URL configured (distinct from linked prod ref)`);
  }

  const fails = checks.filter((c) => c.status === 'FAIL').length;
  const warns = checks.filter((c) => c.status === 'WARN').length;
  const passes = checks.filter((c) => c.status === 'PASS').length;
  console.log(`\n=== PREFLIGHT SUMMARY: ${passes} passed, ${warns} warnings, ${fails} missing/failed ===`);
  if (fails > 0) process.exit(1);
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch((err) => {
    console.error('PREFLIGHT FATAL:', err?.message || err);
    process.exit(1);
  });
}

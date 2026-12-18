#!/usr/bin/env node
/**
 * Base Sepolia (84532) Deposit Watcher & Treasury Reconciliation CLI
 *
 * Scans native Base Sepolia USDC (0x036CbD53842c5426634e7929541eC2318f3dCF7e)
 * Transfer logs up to safeBlock = latestBlock - (MIN_CONFIRMATIONS - 1) (>= 12 blocks),
 * credits confirmed user deposits atomically via `credit_verified_usdc_deposit`,
 * advances `usdc_chain_cursors`, and reconciles on-chain balances via `reconcile_usdc_treasury`.
 *
 * Usage:
 *   STAGING_SUPABASE_URL=... STAGING_SUPABASE_SERVICE_ROLE_KEY=... BASE_SEPOLIA_RPC_URL=... \
 *     node scripts/base-sepolia-deposit-watcher.mjs [--dry-run] [--start-block <n>] [--max-range <n>]
 *
 * NEVER connects to Base Mainnet (8453) or the linked production Supabase project.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import { createPublicClient, http, parseAbiItem } from 'viem';
import { baseSepolia } from 'viem/chains';

const BASE_SEPOLIA_CHAIN_ID = 84532;
const BASE_SEPOLIA_USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const MIN_CONFIRMATIONS = Math.max(12, Number(process.env.DEPOSIT_WATCHER_MIN_CONFIRMATIONS || 12));

const USDC_TRANSFER_EVENT = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const ERC20_ABI = [
  { type: 'function', name: 'decimals', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint8' }] },
  { type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] },
];

function parseArg(name) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : null;
}

function assertNotProductionSupabase(url) {
  const refPath = path.join(process.cwd(), 'supabase', '.temp', 'project-ref');
  if (fs.existsSync(refPath)) {
    const prodRef = fs.readFileSync(refPath, 'utf8').trim();
    if (prodRef && url.includes(prodRef)) {
      throw new Error('REFUSED: STAGING_SUPABASE_URL matches the linked production Supabase project-ref.');
    }
  }
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const startBlockArg = parseArg('--start-block');
  const maxRangeArg = BigInt(parseArg('--max-range') || '2000');

  const supabaseUrl = process.env.STAGING_SUPABASE_URL?.trim();
  const serviceKey = process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY?.trim();
  const rpcUrl = process.env.BASE_SEPOLIA_RPC_URL?.trim() || 'https://sepolia.base.org';

  if (!supabaseUrl || !serviceKey) {
    throw new Error('STAGING_SUPABASE_URL and STAGING_SUPABASE_SERVICE_ROLE_KEY are required.');
  }
  assertNotProductionSupabase(supabaseUrl);

  const client = createPublicClient({ chain: baseSepolia, transport: http(rpcUrl) });
  const chainId = await client.getChainId();
  if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
    throw new Error(`RPC chainId mismatch: expected Base Sepolia (${BASE_SEPOLIA_CHAIN_ID}), got ${chainId}.`);
  }

  const decimals = await client.readContract({ address: BASE_SEPOLIA_USDC, abi: ERC20_ABI, functionName: 'decimals' });
  if (Number(decimals) !== 6) {
    throw new Error(`Unexpected USDC decimals: ${decimals}`);
  }

  const supabase = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const [{ data: cursorRow, error: cErr }, { data: addrRows, error: aErr }, latestBlock] = await Promise.all([
    supabase
      .from('usdc_chain_cursors')
      .select('last_processed_block')
      .eq('chain_id', BASE_SEPOLIA_CHAIN_ID)
      .eq('contract_address', BASE_SEPOLIA_USDC.toLowerCase())
      .maybeSingle(),
    supabase.from('usdc_deposit_addresses').select('user_id, deposit_address').eq('chain_id', BASE_SEPOLIA_CHAIN_ID),
    client.getBlockNumber(),
  ]);
  if (cErr) throw new Error(`usdc_chain_cursors error: ${cErr.message}`);
  if (aErr) throw new Error(`usdc_deposit_addresses error: ${aErr.message}`);

  const safeBlock = latestBlock - BigInt(MIN_CONFIRMATIONS - 1);
  let fromBlock;
  if (cursorRow?.last_processed_block) {
    fromBlock = BigInt(cursorRow.last_processed_block) + 1n;
  } else if (startBlockArg) {
    fromBlock = BigInt(startBlockArg);
  } else if (process.env.ESCROW_DEPLOYMENT_BLOCK) {
    fromBlock = BigInt(process.env.ESCROW_DEPLOYMENT_BLOCK);
  } else {
    fromBlock = safeBlock > maxRangeArg ? safeBlock - maxRangeArg + 1n : 1n;
  }

  const map = new Map((addrRows || []).map((r) => [r.deposit_address.toLowerCase(), r.user_id]));
  console.log(
    `[DepositWatcher] chainId=${chainId} latest=${latestBlock} safe=${safeBlock} minConf=${MIN_CONFIRMATIONS} watchedAddrs=${map.size} dryRun=${dryRun}`
  );

  async function reconcileTreasury(label) {
    const reconcileAddrs = new Set(map.keys());
    const escrowAddr = (
      process.env.COMPETITION_ESCROW_ADDRESS ||
      process.env.NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS ||
      ''
    ).trim();
    if (/^0x[a-fA-F0-9]{40}$/.test(escrowAddr)) {
      reconcileAddrs.add(escrowAddr.toLowerCase());
    }
    let onChainTotal = 0n;
    for (const addr of reconcileAddrs) {
      onChainTotal += await client.readContract({
        address: BASE_SEPOLIA_USDC,
        abi: ERC20_ABI,
        functionName: 'balanceOf',
        args: [addr],
      });
    }
    const { data: reconRows, error: rErr } = await supabase.rpc('reconcile_usdc_treasury', {
      p_onchain_treasury_base_units: onChainTotal.toString(),
    });
    if (rErr) throw new Error(`reconcile_usdc_treasury failed: ${rErr.message}`);
    const recon = Array.isArray(reconRows) ? reconRows[0] : reconRows;
    console.log(
      `[${label}] checkedAddrs=${reconcileAddrs.size} onChain=${onChainTotal} liabilities=${recon?.total_liabilities} delta=${recon?.delta_base_units} solvent=${recon?.is_solvent}`
    );
    return { onChainTotal, recon };
  }

  // Read-only preflight: never credit a deposit while the ledger is already insolvent.
  const preflight = await reconcileTreasury('PreflightReconciliation');
  if (preflight.recon?.is_solvent !== true) {
    console.error('ALERT: Treasury insolvent before deposit processing; no deposits will be credited. Pause withdrawals and investigate immediately.');
    process.exitCode = 2;
    return;
  }

  let matched = 0;
  let credited = 0;

  if (map.size > 0 && fromBlock <= safeBlock) {
    let cursor = fromBlock;
    while (cursor <= safeBlock) {
      const end = cursor + maxRangeArg - 1n < safeBlock ? cursor + maxRangeArg - 1n : safeBlock;
      const logs = await client.getLogs({
        address: BASE_SEPOLIA_USDC,
        event: USDC_TRANSFER_EVENT,
        fromBlock: cursor,
        toBlock: end,
      });

      for (const log of logs) {
        const toLower = log.args.to?.toLowerCase();
        if (!toLower || !map.has(toLower)) continue;
        matched++;
        const receipt = await client.getTransactionReceipt({ hash: log.transactionHash });
        if (receipt.status !== 'success') continue;
        const confirmations = Number(latestBlock - receipt.blockNumber + 1n);
        if (confirmations < MIN_CONFIRMATIONS) continue;

        if (!dryRun) {
          const { error: creditErr } = await supabase.rpc('credit_verified_usdc_deposit', {
            p_chain_id: BASE_SEPOLIA_CHAIN_ID,
            p_token_address: BASE_SEPOLIA_USDC,
            p_tx_hash: log.transactionHash,
            p_log_index: log.logIndex,
            p_block_number: Number(receipt.blockNumber),
            p_from_address: log.args.from,
            p_to_address: log.args.to,
            p_recipient_user_id: map.get(toLower),
            p_amount_base_units: Number(log.args.value),
            p_confirmations: confirmations,
          });
          if (creditErr) throw new Error(`credit_verified_usdc_deposit failed: ${creditErr.message}`);
        }
        credited++;
        console.log(
          `  -> ${dryRun ? '[DRY-RUN]' : '[CREDITED]'} tx=${log.transactionHash} logIndex=${log.logIndex} to=${log.args.to} amount=${log.args.value} conf=${confirmations}`
        );
      }

      if (!dryRun) {
        const { error: upErr } = await supabase.from('usdc_chain_cursors').upsert(
          {
            chain_id: BASE_SEPOLIA_CHAIN_ID,
            contract_address: BASE_SEPOLIA_USDC.toLowerCase(),
            last_processed_block: Number(end),
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'chain_id,contract_address' }
        );
        if (upErr) throw new Error(`cursor update failed: ${upErr.message}`);
      }
      cursor = end + 1n;
    }
  }

  // Post-run reconciliation catches any accounting drift introduced by this scan.
  const postRun = await reconcileTreasury('Reconciliation');
  console.log(`[DepositWatcher] Done: matched=${matched}, credited=${credited}, dryRun=${dryRun}`);

  if (postRun.recon && postRun.recon.is_solvent !== true) {
    console.error('ALERT: Treasury solvency invariant failed! Pause withdrawals and investigate immediately.');
    process.exitCode = 2;
    return;
  }
}

main().catch((err) => {
  console.error('DEPOSIT WATCHER FATAL:', err?.message || err);
  process.exit(1);
});

import 'server-only';

import { decodeEventLog, isAddress, parseAbiItem, type Hex } from 'viem';
import { getSupabaseServiceClient } from '@backend/supabase/server';
import { assertRpcIsBaseSepolia, createBaseSepoliaEscrowReadClient } from '@backend/escrow/client';
import {
  BASE_SEPOLIA_CHAIN_ID,
  BASE_SEPOLIA_USDC_ADDRESS,
  MIN_DEPOSIT_CONFIRMATIONS,
  USDC_DECIMALS,
  verifyBaseSepoliaUsdcDepositEvent,
} from '@/lib/custodial-usdc';
import { ERC20_METADATA_ABI } from '@/lib/escrow-abi';
import {
  assertTestnetOnly,
  getDepositWatcherMaxBlockRange,
  getDepositWatcherMaxWindowsPerRun,
  getEscrowDeploymentBlock,
  getMinDepositConfirmations,
  getServerBaseSepoliaRpcUrl,
} from '@/lib/config';

const USDC_TRANSFER_EVENT = parseAbiItem(
  'event Transfer(address indexed from, address indexed to, uint256 value)'
);

export interface BlockRangeWindow {
  fromBlock: bigint;
  toBlock: bigint;
}

export interface ReconciliationSnapshot {
  onChainTreasuryBaseUnits: bigint;
  totalLiabilitiesBaseUnits: bigint;
  deltaBaseUnits: bigint;
  isSolvent: boolean;
  checkedAddressCount: number;
}

export interface DepositWatcherLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

const defaultLogger: DepositWatcherLogger = {
  info(message, meta) {
    console.log(meta ? `${message} ${JSON.stringify(meta)}` : message);
  },
  warn(message, meta) {
    console.warn(meta ? `${message} ${JSON.stringify(meta)}` : message);
  },
  error(message, meta) {
    console.error(meta ? `${message} ${JSON.stringify(meta)}` : message);
  },
};

export interface DepositWatcherRpcClient {
  getChainId(): Promise<number>;
  getBlockNumber(): Promise<bigint>;
  readContract(args: {
    address: `0x${string}`;
    abi: readonly unknown[];
    functionName: string;
    args?: readonly unknown[];
  }): Promise<unknown>;
  getLogs(args: {
    address: `0x${string}`;
    event: typeof USDC_TRANSFER_EVENT;
    fromBlock: bigint;
    toBlock: bigint;
  }): Promise<
    Array<{
      transactionHash: `0x${string}` | null;
      logIndex: number | null;
      blockNumber: bigint | null;
      blockHash?: Hex | null;
      removed?: boolean;
      args: {
        from?: `0x${string}`;
        to?: `0x${string}`;
        value?: bigint;
      };
    }>
  >;
  getTransactionReceipt(args: { hash: `0x${string}` }): Promise<{
    blockNumber: bigint;
    blockHash: Hex;
    transactionHash: Hex;
    logs: readonly { address: string; logIndex: number; topics: [] | [Hex, ...Hex[]]; data: Hex; removed?: boolean }[];
    status: 'success' | 'reverted' | string;
  }>;
}

export interface DepositWatcherDeps {
  client?: DepositWatcherRpcClient;
  service?: ReturnType<typeof getSupabaseServiceClient>;
  logger?: DepositWatcherLogger;
}

export interface DepositWatcherCycleOptions {
  rpcUrl?: string;
  minConfirmations?: number;
  maxBlockRange?: bigint;
  maxWindowsPerRun?: number;
  startBlock?: bigint;
  extraTreasuryAddresses?: readonly `0x${string}`[];
  dryRun?: boolean;
  deps?: DepositWatcherDeps;
}

export type DepositWatcherCycleStatus = 'ok' | 'insolvent_preflight' | 'insolvent_postrun';

export interface DepositWatcherCycleSummary {
  status: DepositWatcherCycleStatus;
  solvent: boolean;
  chainId: typeof BASE_SEPOLIA_CHAIN_ID;
  tokenAddress: typeof BASE_SEPOLIA_USDC_ADDRESS;
  latestBlock: bigint;
  safeBlock: bigint;
  minConfirmations: number;
  windowsPlanned: number;
  windowsScanned: number;
  hasMoreWindows: boolean;
  watchedAddresses: number;
  matchedLogs: number;
  creditedDeposits: number;
  skippedLogs: number;
  cursorAdvancedTo: bigint | null;
  dryRun: boolean;
  preflightReconciliation: ReconciliationSnapshot;
  postRunReconciliation: ReconciliationSnapshot | null;
}

export interface SerializedReconciliationSnapshot {
  onChainTreasuryBaseUnits: string;
  totalLiabilitiesBaseUnits: string;
  deltaBaseUnits: string;
  isSolvent: boolean;
  checkedAddressCount: number;
}

export interface SerializedDepositWatcherCycleSummary {
  status: DepositWatcherCycleStatus;
  solvent: boolean;
  chainId: typeof BASE_SEPOLIA_CHAIN_ID;
  tokenAddress: typeof BASE_SEPOLIA_USDC_ADDRESS;
  latestBlock: string;
  safeBlock: string;
  minConfirmations: number;
  windowsPlanned: number;
  windowsScanned: number;
  hasMoreWindows: boolean;
  watchedAddresses: number;
  matchedLogs: number;
  creditedDeposits: number;
  skippedLogs: number;
  cursorAdvancedTo: string | null;
  dryRun: boolean;
  preflightReconciliation: SerializedReconciliationSnapshot;
  postRunReconciliation: SerializedReconciliationSnapshot | null;
}

function serializeReconciliation(snapshot: ReconciliationSnapshot): SerializedReconciliationSnapshot {
  return {
    onChainTreasuryBaseUnits: snapshot.onChainTreasuryBaseUnits.toString(),
    totalLiabilitiesBaseUnits: snapshot.totalLiabilitiesBaseUnits.toString(),
    deltaBaseUnits: snapshot.deltaBaseUnits.toString(),
    isSolvent: snapshot.isSolvent,
    checkedAddressCount: snapshot.checkedAddressCount,
  };
}

export function serializeWatcherCycleSummary(
  summary: DepositWatcherCycleSummary
): SerializedDepositWatcherCycleSummary {
  return {
    status: summary.status,
    solvent: summary.solvent,
    chainId: summary.chainId,
    tokenAddress: summary.tokenAddress,
    latestBlock: summary.latestBlock.toString(),
    safeBlock: summary.safeBlock.toString(),
    minConfirmations: summary.minConfirmations,
    windowsPlanned: summary.windowsPlanned,
    windowsScanned: summary.windowsScanned,
    hasMoreWindows: summary.hasMoreWindows,
    watchedAddresses: summary.watchedAddresses,
    matchedLogs: summary.matchedLogs,
    creditedDeposits: summary.creditedDeposits,
    skippedLogs: summary.skippedLogs,
    cursorAdvancedTo: summary.cursorAdvancedTo !== null ? summary.cursorAdvancedTo.toString() : null,
    dryRun: summary.dryRun,
    preflightReconciliation: serializeReconciliation(summary.preflightReconciliation),
    postRunReconciliation: summary.postRunReconciliation
      ? serializeReconciliation(summary.postRunReconciliation)
      : null,
  };
}

/**
 * Pure block-window planner enforcing:
 * - Hard minimum confirmation lag (>= 12 confirmations) so unfinalized blocks are never credited.
 * - Chunked eth_getLogs windows (default <= 200 blocks for public RPC compatibility) to prevent range rejections.
 * - Optional per-run window cap so serverless invocations never time out during catch-up.
 */
export function computeWatcherBlockWindows(input: {
  lastProcessedBlock: bigint | null;
  latestBlock: bigint;
  minConfirmations?: number;
  maxBlockRange?: bigint;
  maxWindows?: number;
  startBlock?: bigint;
}): { safeBlock: bigint; windows: BlockRangeWindow[]; hasMoreWindows: boolean } {
  const effectiveMinConf = Math.max(MIN_DEPOSIT_CONFIRMATIONS, input.minConfirmations ?? MIN_DEPOSIT_CONFIRMATIONS);
  const maxRange = input.maxBlockRange && input.maxBlockRange > 0n ? input.maxBlockRange : 200n;
  const maxWindows = input.maxWindows && input.maxWindows > 0 ? Math.floor(input.maxWindows) : Number.POSITIVE_INFINITY;
  const confOffset = BigInt(effectiveMinConf - 1);

  if (input.latestBlock < confOffset) {
    return { safeBlock: 0n, windows: [], hasMoreWindows: false };
  }

  const safeBlock = input.latestBlock - confOffset;
  let fromBlock: bigint;

  if (input.lastProcessedBlock !== null && input.lastProcessedBlock > 0n) {
    fromBlock = input.lastProcessedBlock + 1n;
  } else if (input.startBlock !== undefined && input.startBlock > 0n) {
    fromBlock = input.startBlock;
  } else {
    // Default bootstrap lookback window when no cursor exists yet
    fromBlock = safeBlock > maxRange ? safeBlock - maxRange + 1n : 1n;
  }

  if (fromBlock > safeBlock) {
    return { safeBlock, windows: [], hasMoreWindows: false };
  }

  const windows: BlockRangeWindow[] = [];
  let cursor = fromBlock;
  while (cursor <= safeBlock && windows.length < maxWindows) {
    const end = cursor + maxRange - 1n;
    const toBlock = end < safeBlock ? end : safeBlock;
    windows.push({ fromBlock: cursor, toBlock });
    cursor = toBlock + 1n;
  }

  return { safeBlock, windows, hasMoreWindows: cursor <= safeBlock };
}

async function reconcileWatchedAddresses(params: {
  client: DepositWatcherRpcClient;
  service: ReturnType<typeof getSupabaseServiceClient>;
  watchedAddresses: Iterable<string>;
  extraTreasuryAddresses?: readonly `0x${string}`[];
}): Promise<ReconciliationSnapshot> {
  const uniqueAddrs = new Set<`0x${string}`>();
  for (const addr of params.watchedAddresses) {
    uniqueAddrs.add(addr.toLowerCase() as `0x${string}`);
  }
  for (const addr of params.extraTreasuryAddresses ?? []) {
    uniqueAddrs.add(addr.toLowerCase() as `0x${string}`);
  }

  const addressList = [...uniqueAddrs];
  let onChainTreasuryBaseUnits = 0n;
  const BATCH_SIZE = 10;
  for (let i = 0; i < addressList.length; i += BATCH_SIZE) {
    const batch = addressList.slice(i, i + BATCH_SIZE);
    const balances = await Promise.all(
      batch.map(
        (address) =>
          params.client.readContract({
            address: BASE_SEPOLIA_USDC_ADDRESS,
            abi: ERC20_METADATA_ABI,
            functionName: 'balanceOf',
            args: [address],
          }) as Promise<bigint>
      )
    );
    for (const bal of balances) {
      onChainTreasuryBaseUnits += bal;
    }
  }

  const { data: reconRows, error: reconErr } = await (params.service.rpc as any)('reconcile_usdc_treasury', {
    p_onchain_treasury_base_units: onChainTreasuryBaseUnits.toString(),
  });
  if (reconErr) {
    throw new Error(`reconcile_usdc_treasury failed: ${reconErr.message}`);
  }

  const row = Array.isArray(reconRows) ? reconRows[0] : reconRows;
  if (!row) {
    throw new Error('reconcile_usdc_treasury returned no rows');
  }

  return {
    onChainTreasuryBaseUnits,
    totalLiabilitiesBaseUnits: BigInt(row.total_liabilities ?? 0),
    deltaBaseUnits: BigInt(row.delta_base_units ?? 0),
    isSolvent: row.is_solvent === true,
    checkedAddressCount: uniqueAddrs.size,
  };
}

/**
 * Scans Base Sepolia native USDC Transfer logs up to the confirmed safe block,
 * enforces preflight and post-run solvency reconciliation, credits confirmed deposits
 * atomically via `credit_verified_usdc_deposit`, and advances `usdc_chain_cursors`
 * only after each window completes without error.
 */
export async function runBaseSepoliaDepositWatcherCycle(
  options: DepositWatcherCycleOptions = {}
): Promise<DepositWatcherCycleSummary> {
  assertTestnetOnly('Base Sepolia deposit watcher');

  const logger = options.deps?.logger ?? defaultLogger;
  const rpcUrl = options.rpcUrl ?? getServerBaseSepoliaRpcUrl();
  const minConfirmations = Math.max(MIN_DEPOSIT_CONFIRMATIONS, options.minConfirmations ?? getMinDepositConfirmations());
  const maxBlockRange = options.maxBlockRange ?? getDepositWatcherMaxBlockRange();
  const maxWindowsPerRun = options.maxWindowsPerRun ?? getDepositWatcherMaxWindowsPerRun();
  const dryRun = options.dryRun === true;

  const client: DepositWatcherRpcClient =
    options.deps?.client ?? (createBaseSepoliaEscrowReadClient(rpcUrl) as unknown as DepositWatcherRpcClient);

  if (options.deps?.client) {
    const chainId = await client.getChainId();
    if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
      throw new Error(`RPC chainId mismatch: expected Base Sepolia (${BASE_SEPOLIA_CHAIN_ID}), got ${chainId}.`);
    }
  } else {
    await assertRpcIsBaseSepolia(client as unknown as ReturnType<typeof createBaseSepoliaEscrowReadClient>);
  }

  // Validate native Base Sepolia USDC token contract & 6 decimals on-chain before scanning
  const decimals = await client.readContract({
    address: BASE_SEPOLIA_USDC_ADDRESS,
    abi: ERC20_METADATA_ABI,
    functionName: 'decimals',
  });
  if (Number(decimals) !== USDC_DECIMALS) {
    throw new Error(`Native Base Sepolia USDC decimals mismatch: expected ${USDC_DECIMALS}, got ${decimals}.`);
  }

  const service = options.deps?.service ?? getSupabaseServiceClient();

  const [{ data: cursorRow, error: cursorErr }, { data: addrRows, error: addrErr, count }, latestBlock] = await Promise.all([
    service
      .from('usdc_chain_cursors' as any)
      .select('last_processed_block')
      .eq('chain_id', BASE_SEPOLIA_CHAIN_ID)
      .eq('contract_address', BASE_SEPOLIA_USDC_ADDRESS.toLowerCase())
      .maybeSingle<{ last_processed_block: number }>(),
    service
      .from('usdc_deposit_addresses' as any)
      .select('user_id, deposit_address', { count: 'exact' })
      .eq('chain_id', BASE_SEPOLIA_CHAIN_ID),
    client.getBlockNumber(),
  ]);

  if (cursorErr) throw new Error(`Failed to read usdc_chain_cursors: ${cursorErr.message}`);
  if (addrErr) throw new Error(`Failed to read usdc_deposit_addresses: ${addrErr.message}`);
  if (!addrRows || count !== addrRows.length) throw new Error('Incomplete deposit address list. Cursor unchanged.');

  const addressToUserId = new Map<string, string>();
  for (const row of ((addrRows ?? []) as unknown as Array<{ user_id: string; deposit_address: string }>)) {
    if (!row.user_id || !isAddress(row.deposit_address, { strict: false }) || /^0x0{40}$/i.test(row.deposit_address) ||
        addressToUserId.has(row.deposit_address.toLowerCase())) throw new Error('Invalid or duplicate deposit binding.');
    addressToUserId.set(row.deposit_address.toLowerCase(), row.user_id);
  }

  const lastProcessedBlock =
    cursorRow && cursorRow.last_processed_block !== null ? BigInt(cursorRow.last_processed_block) : null;

  const startBlock = options.startBlock ?? getEscrowDeploymentBlock();
  if (!dryRun && addressToUserId.size && !lastProcessedBlock && (!startBlock || startBlock < 1n || startBlock > latestBlock)) {
    throw new Error('Set a verified first scan block before enabling deposit credits.');
  }
  const { safeBlock, windows, hasMoreWindows } = computeWatcherBlockWindows({
    lastProcessedBlock,
    latestBlock,
    minConfirmations,
    maxBlockRange,
    maxWindows: maxWindowsPerRun,
    startBlock,
  });

  logger.info('[DepositWatcher][START]', {
    chainId: BASE_SEPOLIA_CHAIN_ID,
    latestBlock: latestBlock.toString(),
    safeBlock: safeBlock.toString(),
    lastProcessedBlock: lastProcessedBlock !== null ? lastProcessedBlock.toString() : null,
    minConfirmations,
    watchedAddresses: addressToUserId.size,
    windowsPlanned: windows.length,
    hasMoreWindows,
    dryRun,
  });

  // Read-only preflight solvency check: never scan, credit, or advance cursor while insolvent.
  const preflightReconciliation = await reconcileWatchedAddresses({
    client,
    service,
    watchedAddresses: addressToUserId.keys(),
    extraTreasuryAddresses: options.extraTreasuryAddresses,
  });

  logger.info('[DepositWatcher][PREFLIGHT_RECONCILIATION]', serializeReconciliation(preflightReconciliation) as unknown as Record<string, unknown>);

  if (!preflightReconciliation.isSolvent) {
    logger.error('[DepositWatcher][ALERT][INSOLVENT_PREFLIGHT]', {
      message: 'Treasury insolvent before deposit processing; no deposits will be credited.',
      ...serializeReconciliation(preflightReconciliation),
    });
    return {
      status: 'insolvent_preflight',
      solvent: false,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      tokenAddress: BASE_SEPOLIA_USDC_ADDRESS,
      latestBlock,
      safeBlock,
      minConfirmations,
      windowsPlanned: windows.length,
      windowsScanned: 0,
      hasMoreWindows,
      watchedAddresses: addressToUserId.size,
      matchedLogs: 0,
      creditedDeposits: 0,
      skippedLogs: 0,
      cursorAdvancedTo: null,
      dryRun,
      preflightReconciliation,
      postRunReconciliation: null,
    };
  }

  let windowsScanned = 0;
  let matchedLogs = 0;
  let creditedDeposits = 0;
  let skippedLogs = 0;
  let cursorAdvancedTo: bigint | null = null;

  if (addressToUserId.size > 0 && windows.length > 0) {
    for (const window of windows) {
      let logs: Awaited<ReturnType<DepositWatcherRpcClient['getLogs']>>;
      try {
        logs = await client.getLogs({
          address: BASE_SEPOLIA_USDC_ADDRESS,
          event: USDC_TRANSFER_EVENT,
          fromBlock: window.fromBlock,
          toBlock: window.toBlock,
        });
      } catch (err) {
        const message = err instanceof Error && /\b429\b/.test(err.message) ? '429 Too Many Requests' : 'RPC unavailable';
        logger.error('[DepositWatcher][ERROR][RPC_GET_LOGS]', {
          fromBlock: window.fromBlock.toString(),
          toBlock: window.toBlock.toString(),
          cursorAdvancedTo: cursorAdvancedTo !== null ? cursorAdvancedTo.toString() : null,
          error: message,
        });
        throw new Error(
          `RPC getLogs failed for blocks ${window.fromBlock.toString()}-${window.toBlock.toString()}: ${message}`
        );
      }

      for (const log of logs) {
        const toAddr = log.args.to?.toLowerCase();
        if (!toAddr || !addressToUserId.has(toAddr)) continue;

        matchedLogs++;
        const recipientUserId = addressToUserId.get(toAddr)!;
        const fromAddr = log.args.from;
        const value = log.args.value;

        if (log.removed || !log.blockHash || !log.transactionHash || log.logIndex === null || log.blockNumber === null ||
            !fromAddr || value === undefined || log.blockNumber < window.fromBlock || log.blockNumber > window.toBlock) {
          throw new Error('Incomplete or stale deposit log. Retry this window.');
        }

        let receipt: Awaited<ReturnType<DepositWatcherRpcClient['getTransactionReceipt']>>;
        try {
          receipt = await client.getTransactionReceipt({ hash: log.transactionHash });
        } catch (err) {
          const message = err instanceof Error && /timeout/i.test(err.message) ? 'RPC timeout' : 'RPC unavailable';
          logger.error('[DepositWatcher][ERROR][RPC_GET_RECEIPT]', {
            txHash: log.transactionHash,
            fromBlock: window.fromBlock.toString(),
            toBlock: window.toBlock.toString(),
            error: message,
          });
          throw new Error(`RPC getTransactionReceipt failed for ${log.transactionHash}: ${message}`);
        }

        const confirmations = latestBlock >= receipt.blockNumber ? Number(latestBlock - receipt.blockNumber + 1n) : 0;
        const event = receipt.logs.find(item => item.logIndex === log.logIndex);
        if (receipt.status !== 'success' || receipt.blockNumber !== log.blockNumber || receipt.blockHash !== log.blockHash ||
            receipt.transactionHash !== log.transactionHash || confirmations < minConfirmations || !event || event.removed ||
            event.address.toLowerCase() !== BASE_SEPOLIA_USDC_ADDRESS.toLowerCase()) {
          throw new Error('Deposit receipt mismatch. Retry this window.');
        }
        const decoded = decodeEventLog({ abi: [USDC_TRANSFER_EVENT], data: event.data, topics: event.topics, strict: true });
        if (decoded.args.from.toLowerCase() !== fromAddr.toLowerCase() || decoded.args.to.toLowerCase() !== toAddr || decoded.args.value !== value) {
          throw new Error('Deposit transfer mismatch. Retry this window.');
        }

        const check = verifyBaseSepoliaUsdcDepositEvent({
          chainId: BASE_SEPOLIA_CHAIN_ID,
          tokenAddress: BASE_SEPOLIA_USDC_ADDRESS,
          txHash: log.transactionHash,
          logIndex: log.logIndex,
          blockNumber: receipt.blockNumber,
          fromAddress: fromAddr,
          toAddress: log.args.to!,
          expectedDepositAddress: log.args.to!,
          amountBaseUnits: value,
          confirmations,
          receiptSuccess: receipt.status === 'success',
        });

        if (!check.valid) {
          skippedLogs++;
          logger.warn('[DepositWatcher][SKIP][VALIDATION_FAILED]', {
            txHash: log.transactionHash,
            logIndex: log.logIndex,
            reason: check.reason,
            confirmations,
          });
          continue;
        }

        let journalEntryId: string | null = null;
        if (!dryRun) {
          const { data: creditData, error: creditErr } = await (service.rpc as any)('credit_verified_usdc_deposit', {
            p_chain_id: BASE_SEPOLIA_CHAIN_ID,
            p_token_address: BASE_SEPOLIA_USDC_ADDRESS,
            p_tx_hash: log.transactionHash,
            p_log_index: log.logIndex,
            p_block_number: Number(receipt.blockNumber),
            p_from_address: fromAddr,
            p_to_address: log.args.to!,
            p_recipient_user_id: recipientUserId,
            p_amount_base_units: value.toString(),
            p_confirmations: confirmations,
          });
          if (creditErr) {
            logger.error('[DepositWatcher][ERROR][CREDIT_FAILED]', {
              txHash: log.transactionHash,
              logIndex: log.logIndex,
              error: creditErr.message,
            });
            throw new Error(`credit_verified_usdc_deposit failed for ${log.transactionHash}: ${creditErr.message}`);
          }
          journalEntryId = typeof creditData === 'string' ? creditData : null;
          if (!journalEntryId) throw new Error('Missing deposit journal. Retry this window.');
          creditedDeposits++;
        }
        logger.info(dryRun ? '[DepositWatcher][DRY_RUN_MATCH]' : '[DepositWatcher][CREDITED]', {
          txHash: log.transactionHash,
          logIndex: log.logIndex,
          blockNumber: receipt.blockNumber.toString(),
          toAddress: log.args.to,
          amountBaseUnits: value.toString(),
          confirmations,
          journalEntryId,
        });
      }

      if (!dryRun) {
        const { error: upsertErr } = await service.from('usdc_chain_cursors' as any).upsert(
          {
            chain_id: BASE_SEPOLIA_CHAIN_ID,
            contract_address: BASE_SEPOLIA_USDC_ADDRESS.toLowerCase(),
            last_processed_block: Number(window.toBlock),
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'chain_id,contract_address' }
        );
        if (upsertErr) {
          logger.error('[DepositWatcher][ERROR][CURSOR_UPDATE_FAILED]', {
            toBlock: window.toBlock.toString(),
            error: upsertErr.message,
          });
          throw new Error(`Failed to update usdc_chain_cursors: ${upsertErr.message}`);
        }
      }
      windowsScanned++;
      if (!dryRun) cursorAdvancedTo = window.toBlock;
    }
  }

  // Post-run reconciliation catches any accounting drift introduced during this scan.
  const postRunReconciliation = await reconcileWatchedAddresses({
    client,
    service,
    watchedAddresses: addressToUserId.keys(),
    extraTreasuryAddresses: options.extraTreasuryAddresses,
  });

  logger.info('[DepositWatcher][POSTRUN_RECONCILIATION]', serializeReconciliation(postRunReconciliation) as unknown as Record<string, unknown>);

  const status: DepositWatcherCycleStatus = postRunReconciliation.isSolvent ? 'ok' : 'insolvent_postrun';
  if (!postRunReconciliation.isSolvent) {
    logger.error('[DepositWatcher][ALERT][INSOLVENT_POSTRUN]', {
      message: 'Treasury solvency invariant failed after deposit scan; pause withdrawals and investigate immediately.',
      ...serializeReconciliation(postRunReconciliation),
    });
  }

  const summary: DepositWatcherCycleSummary = {
    status,
    solvent: postRunReconciliation.isSolvent,
    chainId: BASE_SEPOLIA_CHAIN_ID,
    tokenAddress: BASE_SEPOLIA_USDC_ADDRESS,
    latestBlock,
    safeBlock,
    minConfirmations,
    windowsPlanned: windows.length,
    windowsScanned,
    hasMoreWindows,
    watchedAddresses: addressToUserId.size,
    matchedLogs,
    creditedDeposits,
    skippedLogs,
    cursorAdvancedTo,
    dryRun,
    preflightReconciliation,
    postRunReconciliation,
  };

  logger.info('[DepositWatcher][DONE]', {
    status: summary.status,
    solvent: summary.solvent,
    windowsScanned: summary.windowsScanned,
    hasMoreWindows: summary.hasMoreWindows,
    matchedLogs: summary.matchedLogs,
    creditedDeposits: summary.creditedDeposits,
    skippedLogs: summary.skippedLogs,
    cursorAdvancedTo: summary.cursorAdvancedTo !== null ? summary.cursorAdvancedTo.toString() : null,
    dryRun: summary.dryRun,
  });

  return summary;
}

/**
 * Reconciles live on-chain Base Sepolia USDC balances across all assigned deposit/treasury addresses
 * against PostgreSQL double-entry liabilities via `reconcile_usdc_treasury`.
 */
export async function runBaseSepoliaTreasuryReconciliation(options: {
  extraTreasuryAddresses?: readonly `0x${string}`[];
  rpcUrl?: string;
} = {}) {
  assertTestnetOnly('Base Sepolia treasury reconciliation');

  const client = createBaseSepoliaEscrowReadClient(options.rpcUrl ?? getServerBaseSepoliaRpcUrl());
  await assertRpcIsBaseSepolia(client);

  const service = getSupabaseServiceClient();
  const { data: addrRows, error: addrErr, count } = await service
    .from('usdc_deposit_addresses' as any)
    .select('deposit_address', { count: 'exact' })
    .eq('chain_id', BASE_SEPOLIA_CHAIN_ID);
  if (addrErr) throw new Error(`Failed to load deposit addresses for reconciliation: ${addrErr.message}`);
  if (!addrRows || count !== addrRows.length) throw new Error('Incomplete deposit address list.');

  const uniqueAddrs = new Set<`0x${string}`>();
  for (const row of ((addrRows ?? []) as unknown as Array<{ deposit_address: string }>)) {
    uniqueAddrs.add(row.deposit_address.toLowerCase() as `0x${string}`);
  }
  for (const addr of options.extraTreasuryAddresses ?? []) {
    uniqueAddrs.add(addr.toLowerCase() as `0x${string}`);
  }

  const addressList = [...uniqueAddrs];
  let onChainTreasuryBaseUnits = 0n;
  const BATCH_SIZE = 10;
  for (let i = 0; i < addressList.length; i += BATCH_SIZE) {
    const batch = addressList.slice(i, i + BATCH_SIZE);
    const balances = await Promise.all(
      batch.map((address) =>
        client.readContract({
          address: BASE_SEPOLIA_USDC_ADDRESS,
          abi: ERC20_METADATA_ABI,
          functionName: 'balanceOf',
          args: [address],
        })
      )
    );
    for (const bal of balances) {
      onChainTreasuryBaseUnits += bal;
    }
  }

  const { data: reconRows, error: reconErr } = await (service.rpc as any)('reconcile_usdc_treasury', {
    p_onchain_treasury_base_units: onChainTreasuryBaseUnits.toString(),
  });
  if (reconErr) throw new Error(`reconcile_usdc_treasury failed: ${reconErr.message}`);

  const row = Array.isArray(reconRows) ? reconRows[0] : reconRows;
  return {
    checkedAddressCount: uniqueAddrs.size,
    onChainTreasuryBaseUnits,
    reconciliation: row,
  };
}

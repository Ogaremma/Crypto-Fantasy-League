
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  http,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { erc20Abi } from 'viem';
import { validateRelayerTxIntent } from '@backend/signing/policy';
import type { RelayerTxIntent } from '@backend/signing/types';
import { COMPETITION_ESCROW_ABI } from '@/lib/escrow-abi';
import { assertRuntimeGuards, type WorkerConfig } from './config';
import { LocalDevSignerAdapter, redactWorkerError } from './local-dev-signer';
import { planIntentTx } from './tx-planner';
import type { WorkerIntentRow, WorkerStore } from './intent-store-worker';

const KNOWN_EVENT_ABIS = [...COMPETITION_ESCROW_ABI, ...erc20Abi] as const;

export interface RunnerDeps {
  config: WorkerConfig;
  store: WorkerStore;
  signer: LocalDevSignerAdapter;
  publicClient?: ReturnType<typeof createPublicClient>;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
  receiptTimeoutMs?: number;
  receiptPollMs?: number;
}

export interface ProcessResult {
  intentId: string;
  outcome: 'confirmed' | 'submitted' | 'retryable_failed' | 'failed' | 'blocked' | 'skipped';
  txHash?: string | null;
  reason?: string;
}

function normalizeIntent(row: WorkerIntentRow): RelayerTxIntent {
  return {
    idempotencyKey: row.idempotency_key,
    kind: row.kind as RelayerTxIntent['kind'],
    chainId: row.chain_id,
    signerRef:
      row.signer_ref_kind === 'platform_treasury'
        ? { kind: 'platform_treasury' }
        : row.signer_ref_kind === 'platform_escrow_admin'
          ? { kind: 'platform_escrow_admin', role: (row.signer_role as any) ?? 'COMPETITION_ADMIN_ROLE' }
          : { kind: 'user_participant', userId: row.signer_user_id ?? '', expectedAddress: (row.signer_address as Address | undefined) ?? undefined },
    to: row.to_address as Address,
    tokenAddress: (row.token_address as Address | null) ?? undefined,
    expectedContractAddress: (row.expected_contract_address as Address | null) ?? undefined,
    functionName: row.function_name ?? undefined,
    args: Array.isArray(row.args_json) ? (row.args_json as unknown[]) : [],
    valueWei: row.value_wei ?? '0',
    amountBaseUnits: row.amount_base_units ? BigInt(row.amount_base_units) : undefined,
    requestedBy: { userId: row.requested_by_user_id ?? undefined, role: row.requested_by_role as any },
    related: {
      competitionId: (row as any).related_competition_id ?? undefined,
      withdrawalId: (row as any).related_withdrawal_id ?? undefined,
      escrowCompetitionId: (row as any).related_escrow_competition_id ?? undefined,
    },
    metadata: (row.metadata_json as Record<string, unknown> | null) ?? undefined,
    expectedEvents: (row.expected_events_json as any[]) ?? [],
  };
}

function isRetryableMessage(msg: string): boolean {
  const m = msg.toLowerCase();
  return ['timeout', 'timed out', 'network', 'fetch failed', 'econn', '429', '503', 'nonce too low', 'replacement transaction underpriced', 'temporarily', 'rate limit']
    .some((x) => m.includes(x));
}

function ensureSafeToAddress(config: WorkerConfig, intent: RelayerTxIntent): void {
  const to = intent.to.toLowerCase();
  const allowed = new Set([config.escrowAddress.toLowerCase(), config.usdcAddress.toLowerCase()]);
  if (!allowed.has(to)) throw new Error('Target address is not allowlisted for local worker.');
  if (intent.expectedContractAddress && intent.expectedContractAddress.toLowerCase() !== to) {
    throw new Error('expectedContractAddress mismatch.');
  }
}

function verifyExpectedEvents(row: WorkerIntentRow, logs: readonly { address: Address; data: Hex; topics: readonly Hex[] | Hex[] }[]): { ok: boolean; observed: unknown[]; reason?: string } {
  const expected = Array.isArray(row.expected_events_json) ? (row.expected_events_json as Array<{ name: string; requiredArgs?: Record<string, string> }>) : [];
  const decoded: Array<{ name: string; args: Record<string, unknown> }> = [];
  for (const log of logs) {
    try {
      const ev = decodeEventLog({ abi: KNOWN_EVENT_ABIS as any, data: log.data, topics: log.topics as any });
      const args: Record<string, unknown> = {};
      const rawArgs = (ev as any).args;
      if (rawArgs && typeof rawArgs === 'object') {
        for (const [k, v] of Object.entries(rawArgs)) {
          if (/^\d+$/.test(k)) continue;
          args[k] = typeof v === 'bigint' ? v.toString() : typeof v === 'string' ? v : typeof v === 'number' ? String(v) : v;
        }
      }
      decoded.push({ name: String((ev as any).eventName), args });
    } catch {
      // ignore unknown logs
    }
  }
  if (expected.length === 0) return { ok: true, observed: decoded };
  for (const exp of expected) {
    const match = decoded.find((d) => {
      if (d.name !== exp.name) return false;
      for (const [k, v] of Object.entries(exp.requiredArgs ?? {})) {
        const got = d.args[k];
        if (got === undefined) return false;
        if (String(got).toLowerCase() !== String(v).toLowerCase()) return false;
      }
      return true;
    });
    if (!match) return { ok: false, observed: decoded, reason: `Expected event not found: ${exp.name}` };
  }
  return { ok: true, observed: decoded };
}

async function finalizeLedgerAfterConfirmation(row: WorkerIntentRow, store: WorkerStore): Promise<void> {
  if (row.kind === 'usdc_transfer' && (row as any).related_withdrawal_id && row.tx_hash) {
    if (!store.rpcFinalizeWithdrawal) throw new Error('Worker store cannot finalize withdrawal ledger');
    await store.rpcFinalizeWithdrawal((row as any).related_withdrawal_id, row.tx_hash);
  }
}

async function rollbackLedgerOnTerminalFailure(row: WorkerIntentRow, reason: string, store: WorkerStore): Promise<void> {
  if (row.kind === 'usdc_transfer' && (row as any).related_withdrawal_id && row.status !== 'confirmed') {
    if (!store.rpcReleaseWithdrawal) throw new Error('Worker store cannot release withdrawal reservation');
    await store.rpcReleaseWithdrawal((row as any).related_withdrawal_id, reason);
  }
}

export async function processClaimedIntent(row: WorkerIntentRow, deps: RunnerDeps): Promise<ProcessResult> {
  const { config, store, signer } = deps;
  assertRuntimeGuards(config, deps.env);
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const log = (msg: string, extra?: Record<string, unknown>) =>
    console.log(JSON.stringify({ level: 'info', workerId: config.workerId, intentId: row.id, idempotencyKey: row.idempotency_key, ...extra, msg }));

  // Idempotent resume: if already confirmed/failed/cancelled, never resubmit.
  if (row.status === 'confirmed') return { intentId: row.id, outcome: 'confirmed', txHash: row.tx_hash, reason: 'ALREADY_CONFIRMED' };
  if (row.status === 'failed' || row.status === 'cancelled' || row.status === 'blocked') {
    return { intentId: row.id, outcome: row.status as ProcessResult['outcome'], txHash: row.tx_hash, reason: 'ALREADY_TERMINAL' };
  }

  let claimed = row;
  if (row.status !== 'submitted' && !(row.tx_hash)) {
    claimed = await store.markProcessing(row.id, config.workerId, config.leaseSeconds);
    await store.insertEvent(row.id, { eventType: 'claimed', oldStatus: row.status, newStatus: 'processing', messageSafe: 'Worker claimed intent', metadataJson: { workerId: config.workerId } });
  } else {
    // Resume path for submitted intents / existing tx hash (e.g. interrupted after submit).
    if (row.claimed_by !== config.workerId) {
      // best-effort ownership mark for observability; do not increment attempts on pure resume
      claimed = { ...row, status: 'processing', claimed_by: config.workerId } as any;
    }
  }

  const intent = normalizeIntent(claimed);
  const policy = validateRelayerTxIntent(intent, {
    expectedChainId: config.chainId,
    usdcAddress: config.usdcAddress,
    escrowAddress: config.escrowAddress,
    allowLocalWorker: true,
  });
  if (!policy.allowed) {
    await store.markBlocked(row.id, config.workerId, policy.code ?? 'POLICY_REJECTED', policy.reason ?? 'blocked');
    await store.insertEvent(row.id, { eventType: 'policy_blocked', oldStatus: 'processing', newStatus: 'blocked', messageSafe: policy.reason ?? 'blocked', metadataJson: { code: policy.code } });
    return { intentId: row.id, outcome: 'blocked', reason: policy.code };
  }
  try {
    ensureSafeToAddress(config, intent);
  } catch (e) {
    const msg = redactWorkerError(e);
    await store.markBlocked(row.id, config.workerId, 'TARGET_NOT_ALLOWED', msg);
    return { intentId: row.id, outcome: 'blocked', reason: msg };
  }

  let signerResolved;
  try {
    signerResolved = signer.resolveForIntent(intent.signerRef as any);
  } catch (e) {
    const msg = redactWorkerError(e);
    await store.markTerminalFailure(row.id, config.workerId, { code: 'SIGNER_UNAVAILABLE', message: msg });
    await store.insertEvent(row.id, { eventType: 'failed', oldStatus: 'processing', newStatus: 'failed', messageSafe: msg, metadataJson: { code: 'SIGNER_UNAVAILABLE' } });
    return { intentId: row.id, outcome: 'failed', reason: msg };
  }
  if (intent.signerRef.kind === 'user_participant' && intent.signerRef.expectedAddress) {
    if (signerResolved.address.toLowerCase() !== intent.signerRef.expectedAddress.toLowerCase()) {
      await store.markTerminalFailure(row.id, config.workerId, { code: 'SIGNER_MISMATCH', message: 'Signer address mismatch' });
      return { intentId: row.id, outcome: 'failed', reason: 'SIGNER_MISMATCH' };
    }
  }

  const publicClient = deps.publicClient ?? createPublicClient({ transport: http(config.rpcUrl) });
  const chainId = await publicClient.getChainId();
  if (chainId !== config.chainId) {
    await store.markTerminalFailure(row.id, config.workerId, { code: 'WRONG_CHAIN', message: `Connected chain ${chainId} != expected ${config.chainId}` });
    return { intentId: row.id, outcome: 'failed', reason: 'WRONG_CHAIN' };
  }

  let txHash = ((claimed.tx_hash as Hex | null) ?? (row.tx_hash as Hex | null)) ?? null;
  if (txHash) {
    log('resuming existing tx hash', { txHash });
    await store.insertEvent(row.id, { eventType: 'resumed', oldStatus: row.status, newStatus: 'processing', txHash, messageSafe: 'Resuming existing tx hash (no resubmit)' });
  } else {
    let planned;
    try {
      planned = planIntentTx(intent);
    } catch (e) {
      const msg = redactWorkerError(e);
      await store.markTerminalFailure(row.id, config.workerId, { code: 'INVALID_INTENT_ARGS', message: msg });
      return { intentId: row.id, outcome: 'failed', reason: msg };
    }
    try {
      const account = privateKeyToAccount(signerResolved.privateKey);
      const walletClient = createWalletClient({ account, transport: http(config.rpcUrl) });
      // Preflight simulation (no broadcast). Catches obvious reverts/policy mismatches.
      await publicClient.call({ account: account.address, to: planned.to, data: planned.data, value: planned.value });
      const nonce = await publicClient.getTransactionCount({ address: account.address, blockTag: 'pending' });
      const gas = await publicClient.estimateGas({ account: account.address, to: planned.to, data: planned.data, value: planned.value });
      txHash = await walletClient.sendTransaction({ chain: null, to: planned.to, data: planned.data, value: planned.value, nonce, gas: (gas * 120n) / 100n });
      await store.markSubmitted(row.id, config.workerId, {
        txHash,
        signerAddress: signerResolved.address,
        submissionFingerprint: `${config.chainId}:${signerResolved.address.toLowerCase()}:${nonce}`,
      });
      await store.insertEvent(row.id, { eventType: 'submitted', oldStatus: 'processing', newStatus: 'submitted', txHash, messageSafe: 'Transaction submitted', metadataJson: { nonce: Number(nonce) } });
      log('submitted tx', { txHash, nonce: Number(nonce) });
    } catch (e) {
      const msg = redactWorkerError(e);
      const retryable = isRetryableMessage(msg);
      if (retryable && (claimed.attempt_count ?? 1) < (claimed.max_attempts ?? 5)) {
        const nextRetryAt = new Date(Date.now() + Math.min(60_000, 5_000 * (claimed.attempt_count ?? 1))).toISOString();
        await store.markRetryableFailure(row.id, config.workerId, { code: 'SUBMISSION_RETRYABLE', message: msg, nextRetryAt });
        await store.insertEvent(row.id, { eventType: 'retry_scheduled', oldStatus: 'processing', newStatus: 'retryable_failed', messageSafe: msg, metadataJson: { nextRetryAt } });
        return { intentId: row.id, outcome: 'retryable_failed', reason: msg, txHash };
      }
      await store.markTerminalFailure(row.id, config.workerId, { code: 'SUBMISSION_FAILED', message: msg, txHash });
      await store.insertEvent(row.id, { eventType: 'failed', oldStatus: 'processing', newStatus: 'failed', txHash, messageSafe: msg });
      await rollbackLedgerOnTerminalFailure({ ...claimed, tx_hash: txHash }, msg, store).catch(() => undefined);
      return { intentId: row.id, outcome: 'failed', reason: msg, txHash };
    }
  }

  const nowFn = deps.now ?? (() => Date.now());
  const started = nowFn();
  const receiptTimeoutMs = deps.receiptTimeoutMs ?? 30_000;
  const receiptPollMs = deps.receiptPollMs ?? 1_000;
  let receipt: any = null;
  while (nowFn() - started < receiptTimeoutMs) {
    try {
      receipt = await publicClient.getTransactionReceipt({ hash: txHash as Hex });
      if (receipt) break;
    } catch {
      // pending / not found
    }
    await sleep(receiptPollMs);
  }
  if (!receipt) {
    await store.markRetryableFailure(row.id, config.workerId, { code: 'RECEIPT_PENDING', message: 'Receipt not yet available', nextRetryAt: new Date(Date.now() + 10_000).toISOString(), txHash });
    await store.insertEvent(row.id, { eventType: 'retry_scheduled', oldStatus: 'submitted', newStatus: 'retryable_failed', txHash, messageSafe: 'Receipt pending; will retry' });
    return { intentId: row.id, outcome: 'retryable_failed', reason: 'RECEIPT_PENDING', txHash };
  }
  if (receipt.status !== 'success') {
    await store.markTerminalFailure(row.id, config.workerId, { code: 'TX_REVERTED', message: 'Transaction reverted on-chain', txHash });
    await store.insertEvent(row.id, { eventType: 'failed', oldStatus: 'submitted', newStatus: 'failed', txHash, messageSafe: 'Transaction reverted' });
    await rollbackLedgerOnTerminalFailure({ ...claimed, tx_hash: txHash, status: 'failed' }, 'Transaction reverted', store).catch(() => undefined);
    return { intentId: row.id, outcome: 'failed', reason: 'TX_REVERTED', txHash };
  }

  const currentBlock = await publicClient.getBlockNumber({ cacheTime: 0 });
  const confirmations = Math.max(0, Number(currentBlock - receipt.blockNumber + 1n));
  const observedEvents = verifyExpectedEvents(claimed, receipt.logs as any);
  await store.markReceiptObserved(row.id, config.workerId, {
    txHash,
    receiptStatus: observedEvents.ok ? 'success' : 'reverted',
    blockNumber: receipt.blockNumber,
    observedConfirmations: confirmations,
    observedEventsJson: observedEvents.observed,
  });
  await store.insertEvent(row.id, { eventType: 'receipt_observed', oldStatus: 'submitted', newStatus: 'submitted', txHash, messageSafe: `Receipt observed (${confirmations} confirmations)`, metadataJson: { confirmations } });
  if (!observedEvents.ok) {
    await store.markTerminalFailure(row.id, config.workerId, { code: 'EVENT_MISMATCH', message: observedEvents.reason || 'Expected event missing', txHash });
    await store.insertEvent(row.id, { eventType: 'failed', oldStatus: 'submitted', newStatus: 'failed', txHash, messageSafe: observedEvents.reason || 'Expected event missing' });
    await rollbackLedgerOnTerminalFailure({ ...claimed, tx_hash: txHash, status: 'failed' }, observedEvents.reason || 'Event mismatch', store).catch(() => undefined);
    return { intentId: row.id, outcome: 'failed', reason: 'EVENT_MISMATCH', txHash };
  }
  if (confirmations < config.confirmationsRequired) {
    await store.markRetryableFailure(row.id, config.workerId, { code: 'CONFIRMATIONS_PENDING', message: `Confirmations ${confirmations}/${config.confirmationsRequired}`, nextRetryAt: new Date(Date.now() + 5_000).toISOString(), txHash });
    return { intentId: row.id, outcome: 'retryable_failed', reason: 'CONFIRMATIONS_PENDING', txHash };
  }

  await finalizeLedgerAfterConfirmation({ ...claimed, tx_hash: txHash, status: 'submitted' }, store);
  await store.markConfirmed(row.id, config.workerId, { txHash, blockNumber: receipt.blockNumber, observedConfirmations: confirmations, observedEventsJson: observedEvents.observed });
  await store.insertEvent(row.id, { eventType: 'confirmed', oldStatus: 'submitted', newStatus: 'confirmed', txHash, messageSafe: 'Intent confirmed and finalized' });
  log('confirmed', { txHash, confirmations });
  return { intentId: row.id, outcome: 'confirmed', txHash };
}

export async function runWorkerOnce(deps: RunnerDeps): Promise<ProcessResult[]> {
  assertRuntimeGuards(deps.config, deps.env);
  const claimed = await deps.store.claimBatch(deps.config.workerId, deps.config.maxBatch, deps.config.leaseSeconds);
  const results: ProcessResult[] = [];
  for (const row of claimed) results.push(await processClaimedIntent(row, deps));
  return results;
}

export async function runWorkerLoop(deps: RunnerDeps, signal?: { stop: boolean }): Promise<void> {
  assertRuntimeGuards(deps.config, deps.env);
  const sleep = deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  console.log(JSON.stringify({ level: 'info', msg: 'signing worker started', workerId: deps.config.workerId, chainId: deps.config.chainId, rpcHost: new URL(deps.config.rpcUrl).hostname }));
  while (!signal?.stop) {
    try {
      const results = await runWorkerOnce(deps);
      if (results.length === 0) await sleep(deps.config.pollIntervalMs);
    } catch (e) {
      console.error(JSON.stringify({ level: 'error', msg: 'worker loop error', error: redactWorkerError(e) }));
      await sleep(Math.min(10_000, deps.config.pollIntervalMs));
    }
  }
}

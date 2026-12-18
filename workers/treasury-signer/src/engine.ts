import {
  createPublicClient,
  createWalletClient,
  http,
  isAddress,
  keccak256,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  BASE_SEPOLIA_CHAIN_ID,
  planUsdcTransfer,
  resolveCap,
  safeError,
  validateTreasuryTransferIntent,
  validateWithdrawalMatch,
  verifyTransferLogs,
} from './policy';
import { PostgrestStore } from './store';
import type { IntentRow, RunSummary, TreasuryEnv, TreasuryRuntime, TreasuryStore } from './types';

type FetchImpl = typeof fetch;

export interface EngineDeps {
  store?: TreasuryStore;
  fetchImpl?: FetchImpl;
  publicClient?: PublicClient;
  walletClient?: WalletClient;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  receiptTimeoutMs?: number;
  receiptPollMs?: number;
}

export interface TreasuryEngine {
  runtime: TreasuryRuntime;
  store: TreasuryStore;
  publicClient: PublicClient;
  walletClient: WalletClient;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  receiptTimeoutMs: number;
  receiptPollMs: number;
}

function required(env: TreasuryEnv, name: keyof TreasuryEnv): string {
  const value = (env[name] ?? '').trim();
  if (!value) throw new Error(`Missing required configuration: ${name}`);
  return value;
}

function intEnv(env: TreasuryEnv, name: keyof TreasuryEnv, fallback: number, min: number, max: number): number {
  const raw = (env[name] ?? '').trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Invalid ${name}.`);
  return n;
}

function assertHttpsUrl(raw: string, name: string): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${name} must be a valid URL.`);
  }
  if (url.protocol !== 'https:') throw new Error(`${name} must use https.`);
  if (['localhost', '127.0.0.1', '::1'].includes(url.hostname.toLowerCase())) {
    throw new Error(`${name} must not point at localhost in hosted mode.`);
  }
}

export function createTreasuryRuntime(env: TreasuryEnv): TreasuryRuntime {
  if ((env.TREASURY_WORKER_ENABLED ?? '').trim() !== 'true') {
    throw new Error('TREASURY_WORKER_ENABLED must be "true" to construct the hosted runtime.');
  }
  const supabaseUrl = required(env, 'SUPABASE_URL');
  const rpcUrl = required(env, 'BASE_SEPOLIA_RPC_URL');
  assertHttpsUrl(supabaseUrl, 'SUPABASE_URL');
  assertHttpsUrl(rpcUrl, 'BASE_SEPOLIA_RPC_URL');

  const privateKeyRaw = required(env, 'TREASURY_PRIVATE_KEY');
  if (!/^0x[0-9a-fA-F]{64}$/.test(privateKeyRaw)) throw new Error('TREASURY_PRIVATE_KEY is malformed.');
  const privateKey = privateKeyRaw as Hex;

  const configuredAddress = required(env, 'TREASURY_ADDRESS');
  if (!isAddress(configuredAddress) || /^0x0{40}$/i.test(configuredAddress)) {
    throw new Error('TREASURY_ADDRESS is invalid.');
  }
  const derived = privateKeyToAccount(privateKey).address;
  if (derived.toLowerCase() !== configuredAddress.toLowerCase()) {
    throw new Error('TREASURY_PRIVATE_KEY does not match TREASURY_ADDRESS.');
  }

  const workerId = (env.TREASURY_WORKER_ID ?? 'treasury-signer-v1').trim();
  if (workerId.length < 3 || workerId.length > 128) throw new Error('Invalid TREASURY_WORKER_ID.');

  return {
    supabaseUrl,
    serviceRoleKey: required(env, 'SUPABASE_SERVICE_ROLE_KEY'),
    rpcUrl,
    privateKey,
    treasuryAddress: configuredAddress as Address,
    capBaseUnits: resolveCap(env.MAX_SINGLE_WITHDRAWAL_BASE_UNITS),
    confirmationsRequired: intEnv(env, 'REQUIRED_CONFIRMATIONS', 12, 12, 100),
    workerId,
    leaseSeconds: intEnv(env, 'LEASE_SECONDS', 60, 15, 600),
    maxBatch: intEnv(env, 'MAX_BATCH', 5, 1, 20),
  };
}

export async function createEngine(runtime: TreasuryRuntime, deps: EngineDeps = {}): Promise<TreasuryEngine> {
  const account = privateKeyToAccount(runtime.privateKey);
  if (account.address.toLowerCase() !== runtime.treasuryAddress.toLowerCase()) {
    throw new Error('Treasury key/address mismatch.');
  }
  const store = deps.store ?? new PostgrestStore(runtime.supabaseUrl, runtime.serviceRoleKey, deps.fetchImpl ?? fetch);
  const publicClient = deps.publicClient ?? createPublicClient({ transport: http(runtime.rpcUrl) });
  const walletClient = deps.walletClient ?? createWalletClient({ account, transport: http(runtime.rpcUrl) });
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const chainId = await publicClient.getChainId();
  if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
    throw new Error(`RPC chain ${chainId} is not Base Sepolia (${BASE_SEPOLIA_CHAIN_ID}).`);
  }

  return {
    runtime,
    store,
    publicClient,
    walletClient,
    sleep,
    now: deps.now ?? (() => Date.now()),
    receiptTimeoutMs: deps.receiptTimeoutMs ?? 45_000,
    receiptPollMs: deps.receiptPollMs ?? 2_000,
  };
}

function isRetryable(msg: string): boolean {
  const m = msg.toLowerCase();
  return ['timeout', 'timed out', 'network', 'fetch failed', 'econn', '429', '503', 'nonce too low', 'temporarily', 'rate limit']
    .some((needle) => m.includes(needle));
}

export async function processTreasuryIntent(
  row: IntentRow,
  engine: TreasuryEngine
): Promise<RunSummary> {
  const { runtime, store } = engine;

  if (row.status === 'confirmed') {
    return { intentId: row.id, outcome: 'confirmed', txHash: row.tx_hash ?? null, reason: 'ALREADY_CONFIRMED' };
  }
  if (['failed', 'cancelled', 'blocked'].includes(row.status)) {
    return { intentId: row.id, outcome: row.status as RunSummary['outcome'], txHash: row.tx_hash ?? null, reason: 'ALREADY_TERMINAL' };
  }

  const resumingExistingTx = Boolean(row.tx_hash) || row.status === 'submitted';
  let claimed = row;
  if (row.status === 'submitted' && !row.tx_hash) {
    await store.markBlocked(row.id, 'MISSING_HASH', 'Submitted transfer requires manual reconciliation.');
    return { intentId: row.id, outcome: 'blocked', reason: 'MISSING_HASH' };
  }
  if (!resumingExistingTx) {
    claimed = await store.markProcessing(row.id, runtime.workerId, runtime.leaseSeconds);
    await store.insertEvent(row.id, {
      eventType: 'claimed',
      oldStatus: row.status,
      newStatus: 'processing',
      messageSafe: 'Hosted treasury worker claimed intent',
    });
  }

  {
    const decision = validateTreasuryTransferIntent(claimed, { capBaseUnits: runtime.capBaseUnits });
    if (!decision.allowed) {
      await store.markBlocked(row.id, decision.code, decision.reason);
      await store.insertEvent(row.id, {
        eventType: 'policy_blocked',
        oldStatus: 'processing',
        newStatus: 'blocked',
        messageSafe: decision.reason,
        metadataJson: { code: decision.code },
      });
      return { intentId: row.id, outcome: 'blocked', reason: decision.code };
    }
    const withdrawalId = String(claimed.related_withdrawal_id);
    let withdrawal;
    try {
      withdrawal = await store.getWithdrawal(withdrawalId);
    } catch (err) {
      await store.markRetryableFailure(row.id, {
        code: 'WITHDRAWAL_LOOKUP_FAILED',
        message: safeError(err),
        nextRetryAt: new Date(Date.now() + 30_000).toISOString(),
      });
      return { intentId: row.id, outcome: 'retryable_failed', reason: 'WITHDRAWAL_LOOKUP_FAILED' };
    }
    if (withdrawal && (withdrawal.user_id !== claimed.requested_by_user_id ||
        (withdrawal.tx_hash ?? null) !== (claimed.tx_hash ?? null) ||
        (claimed.signer_address && claimed.signer_address.toLowerCase() !== runtime.treasuryAddress.toLowerCase()))) {
      await store.markBlocked(row.id, 'WITHDRAWAL_BINDING_CHANGED', 'Withdrawal requires reconciliation.');
      return { intentId: row.id, outcome: 'blocked', reason: 'WITHDRAWAL_BINDING_CHANGED' };
    }
    const match = validateWithdrawalMatch(claimed, withdrawal);
    if (!match.allowed) {
      await store.markBlocked(row.id, match.code, match.reason);
      await store.insertEvent(row.id, {
        eventType: 'policy_blocked',
        oldStatus: 'processing',
        newStatus: 'blocked',
        messageSafe: match.reason,
        metadataJson: { code: match.code },
      });
      return { intentId: row.id, outcome: 'blocked', reason: match.code };
    }
  }

  let txHash = ((claimed.tx_hash as Hex | null) ?? (row.tx_hash as Hex | null)) ?? null;
  if (!txHash) {
    let plan;
    try {
      plan = planUsdcTransfer(claimed);
    } catch (err) {
      const message = safeError(err);
      await store.markTerminalFailure(row.id, { code: 'INVALID_INTENT_ARGS', message });
      await store.insertEvent(row.id, {
        eventType: 'failed',
        oldStatus: 'processing',
        newStatus: 'failed',
        messageSafe: message,
      });
      return { intentId: row.id, outcome: 'failed', reason: message };
    }
    let bindingStarted = false;
    try {
      const account = privateKeyToAccount(runtime.privateKey);
      await engine.publicClient.call({ account: account.address, to: plan.to, data: plan.data, value: plan.value });
      const nonce = await engine.publicClient.getTransactionCount({
        address: account.address,
        blockTag: 'pending',
      });
      const gas = await engine.publicClient.estimateGas({
        account: account.address,
        to: plan.to,
        data: plan.data,
        value: plan.value,
      });
      const gasPrice = await engine.publicClient.getGasPrice();
      const serializedTransaction = await account.signTransaction({
        chainId: BASE_SEPOLIA_CHAIN_ID,
        type: 'legacy', gasPrice,
        to: plan.to,
        data: plan.data,
        value: plan.value,
        nonce,
        gas: (gas * 120n) / 100n,
      });
      const expectedHash = keccak256(serializedTransaction);
      bindingStarted = true;
      await store.bindTransfer(row.id, {
        txHash: expectedHash, workerId: runtime.workerId, recipient: plan.recipient, amount: plan.amountBaseUnits,
        signerAddress: account.address,
        submissionFingerprint: `${BASE_SEPOLIA_CHAIN_ID}:${account.address.toLowerCase()}:${nonce}`,
      });
      txHash = expectedHash;
      const returnedHash = await engine.walletClient.sendRawTransaction({ serializedTransaction });
      if (returnedHash.toLowerCase() !== expectedHash) throw new Error('Unexpected broadcast hash.');
      await store.insertEvent(row.id, {
        eventType: 'submitted',
        oldStatus: 'processing',
        newStatus: 'submitted',
        txHash,
        messageSafe: 'Transaction submitted to Base Sepolia',
      });
    } catch (err) {
      if (bindingStarted) {
        // On an unknown bind result leave the lease intact. Recovery reloads the
        // database hash. Never persist a guessed hash or log signed bytes.
        if (txHash) await store.markRetryableFailure(row.id, {
          code: 'BROADCAST_UNCERTAIN', message: 'Awaiting receipt for bound transaction.', txHash,
        });
        return { intentId: row.id, outcome: 'retryable_failed', reason: txHash ? 'BROADCAST_UNCERTAIN' : 'BIND_UNCERTAIN', txHash };
      }
      const message = safeError(err);
      const retryable = isRetryable(message);
      if (retryable && (claimed.attempt_count ?? 1) < (claimed.max_attempts ?? 5)) {
        await store.markRetryableFailure(row.id, {
          code: 'SUBMISSION_RETRYABLE',
          message,
          nextRetryAt: new Date(Date.now() + 10_000).toISOString(),
        });
        await store.insertEvent(row.id, {
          eventType: 'retry_scheduled',
          oldStatus: 'processing',
          newStatus: 'retryable_failed',
          messageSafe: message,
        });
        return { intentId: row.id, outcome: 'retryable_failed', reason: message };
      }
      await store.markTerminalFailure(row.id, { code: 'SUBMISSION_FAILED', message });
      await store.insertEvent(row.id, {
        eventType: 'failed',
        oldStatus: 'processing',
        newStatus: 'failed',
        messageSafe: message,
      });
      return { intentId: row.id, outcome: 'failed', reason: message };
    }
  } else {
    await store.insertEvent(row.id, {
      eventType: 'resumed',
      oldStatus: row.status,
      newStatus: 'processing',
      txHash,
      messageSafe: 'Resuming existing tx hash (no resubmit)',
    });
  }

  const started = engine.now();
  let receipt: any = null;
  while (engine.now() - started < engine.receiptTimeoutMs) {
    try {
      receipt = await engine.publicClient.getTransactionReceipt({ hash: txHash as Hex });
      if (receipt) break;
    } catch {
      // not yet mined
    }
    await engine.sleep(engine.receiptPollMs);
  }
  if (!receipt) {
    await store.markRetryableFailure(row.id, {
      code: 'RECEIPT_PENDING',
      message: 'Receipt not yet available',
      nextRetryAt: new Date(Date.now() + 10_000).toISOString(),
      txHash,
    });
    return { intentId: row.id, outcome: 'retryable_failed', reason: 'RECEIPT_PENDING', txHash };
  }

  const currentBlock = await engine.publicClient.getBlockNumber({ cacheTime: 0 });
  const confirmations = Math.max(0, Number(currentBlock - receipt.blockNumber + 1n));
  const required = Math.max(12, runtime.confirmationsRequired, Number(claimed.confirmations_required ?? 12));
  if (!['success', 'reverted'].includes(receipt.status) || receipt.transactionHash?.toLowerCase() !== txHash.toLowerCase()) {
    await store.markBlocked(row.id, 'INVALID_RECEIPT', 'Receipt requires manual reconciliation.');
    return { intentId: row.id, outcome: 'blocked', reason: 'INVALID_RECEIPT', txHash };
  }
  await store.markReceiptObserved(row.id, { txHash, receiptStatus: receipt.status,
    blockNumber: receipt.blockNumber, observedConfirmations: confirmations });
  if (confirmations < required) {
    await store.markRetryableFailure(row.id, {
      code: 'CONFIRMATIONS_PENDING', message: `Confirmations ${confirmations}/${required}`,
      nextRetryAt: new Date(Date.now() + 5_000).toISOString(), txHash,
    });
    return { intentId: row.id, outcome: 'retryable_failed', reason: 'CONFIRMATIONS_PENDING', txHash };
  }
  if (receipt.status === 'reverted') {
    await store.markTerminalFailure(row.id, {
      code: 'TX_REVERTED',
      message: 'Transaction reverted on-chain',
      txHash,
    });
    await store.insertEvent(row.id, {
      eventType: 'failed',
      oldStatus: 'submitted',
      newStatus: 'failed',
      txHash,
      messageSafe: 'Transaction reverted',
    });
    if (claimed.related_withdrawal_id) {
      await store.releaseWithdrawal(String(claimed.related_withdrawal_id), 'Transaction reverted');
    }
    return { intentId: row.id, outcome: 'failed', reason: 'TX_REVERTED', txHash };
  }

  let plan;
  try {
    plan = planUsdcTransfer(claimed);
  } catch (err) {
    const message = safeError(err);
    await store.markTerminalFailure(row.id, { code: 'INVALID_INTENT_ARGS', message, txHash });
    return { intentId: row.id, outcome: 'failed', reason: message, txHash };
  }
  const account = privateKeyToAccount(runtime.privateKey);
  const eventCheck = verifyTransferLogs(receipt.logs as any, {
    from: account.address,
    recipient: plan.recipient,
    amountBaseUnits: plan.amountBaseUnits,
  });
  if (!eventCheck.ok) {
    await store.markTerminalFailure(row.id, {
      code: 'EVENT_MISMATCH',
      message: eventCheck.reason ?? 'Expected transfer event missing',
      txHash,
    });
    await store.insertEvent(row.id, {
      eventType: 'failed',
      oldStatus: 'submitted',
      newStatus: 'failed',
      txHash,
      messageSafe: eventCheck.reason ?? 'Expected transfer event missing',
    });
    return { intentId: row.id, outcome: 'failed', reason: 'EVENT_MISMATCH', txHash };
  }

  try {
    await store.finalizeWithdrawal(String(claimed.related_withdrawal_id), txHash);
  } catch (err) {
    await store.markRetryableFailure(row.id, {
      code: 'LEDGER_FINALIZE_FAILED',
      message: safeError(err),
      nextRetryAt: new Date(Date.now() + 10_000).toISOString(),
      txHash,
    });
    return { intentId: row.id, outcome: 'retryable_failed', reason: 'LEDGER_FINALIZE_FAILED', txHash };
  }
  await store.markConfirmed(row.id, {
    txHash,
    blockNumber: receipt.blockNumber,
    observedConfirmations: confirmations,
  });
  await store.insertEvent(row.id, {
    eventType: 'confirmed',
    oldStatus: 'submitted',
    newStatus: 'confirmed',
    txHash,
    messageSafe: `Transfer confirmed with ${confirmations} confirmation(s)`,
    metadataJson: { confirmations, amountBaseUnits: plan.amountBaseUnits.toString() },
  });
  return { intentId: row.id, outcome: 'confirmed', txHash };
}

export async function runTreasuryBatch(
  runtime: TreasuryRuntime,
  deps: EngineDeps = {}
): Promise<RunSummary[]> {
  const engine = await createEngine(runtime, deps);
  const claimed = await engine.store.claimBatch(runtime.workerId, runtime.maxBatch, runtime.leaseSeconds);
  const results: RunSummary[] = [];
  for (const row of claimed) {
    try {
      results.push(await processTreasuryIntent(row, engine));
    } catch (err) {
      results.push({ intentId: row.id, outcome: 'retryable_failed', reason: safeError(err) });
    }
  }
  return results;
}

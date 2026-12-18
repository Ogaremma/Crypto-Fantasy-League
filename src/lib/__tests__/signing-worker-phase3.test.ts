/** @jest-environment node */

import { loadWorkerConfig } from '@backend/signing/worker/config';
import { LocalDevSignerAdapter } from '@backend/signing/worker/local-dev-signer';
import { planIntentTx } from '@backend/signing/worker/tx-planner';
import { processClaimedIntent } from '@backend/signing/worker/runner';
import type { WorkerIntentRow, WorkerStore } from '@backend/signing/worker/intent-store-worker';

const ESCROW = '0x1111111111111111111111111111111111111111' as const;
const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e' as const;
const USER = '11111111-1111-4111-8111-111111111111';
const DEST = '0x2222222222222222222222222222222222222222' as const;

function baseEnv(overrides: Record<string, string> = {}) {
  return {
    NODE_ENV: 'test',
    APP_ENV: 'local',
    SIGNING_WORKER_ALLOW_LOCAL: 'true',
    SIGNING_WORKER_RPC_URL: 'http://127.0.0.1:8545',
    SUPABASE_URL: 'http://127.0.0.1:54321',
    SUPABASE_SERVICE_ROLE_KEY: 'local-service-role-key',
    SIGNING_WORKER_CHAIN_ID: '31337',
    SIGNING_WORKER_ESCROW_ADDRESS: ESCROW,
    SIGNING_WORKER_USDC_ADDRESS: USDC,
    SIGNING_WORKER_ID: 'worker-test',
    SIGNING_WORKER_CONFIRMATIONS: '1',
    // Local deterministic test-only keys (not real funds)
    SIGNING_WORKER_TREASURY_PRIVATE_KEY: '0x' + '11'.repeat(32),
    SIGNING_WORKER_ESCROW_ADMIN_PRIVATE_KEY: '0x' + '22'.repeat(32),
    ...overrides,
  };
}

function makeIntentRow(overrides: Partial<WorkerIntentRow> = {}): WorkerIntentRow {
  return {
    id: 'intent-1',
    idempotency_key: 'idem-0001',
    kind: 'usdc_transfer',
    status: 'pending',
    chain_id: 31337,
    signer_ref_kind: 'platform_treasury',
    signer_role: null,
    signer_user_id: null,
    signer_wallet_account_id: null,
    signer_address: null,
    requested_by_user_id: USER,
    requested_by_role: 'admin',
    to_address: USDC,
    token_address: USDC,
    expected_contract_address: USDC,
    function_name: 'transfer',
    args_json: [DEST, '1000000'],
    value_wei: '0',
    amount_base_units: '1000000',
    payload_hash: '0x' + '00'.repeat(32),
    tx_hash: null,
    receipt_status: null,
    last_error_code: null,
    last_error_safe: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
    attempt_count: 0,
    max_attempts: 5,
    expected_events_json: [],
    metadata_json: {},
    ...overrides,
  };
}

class InMemoryStore implements WorkerStore {
  rows: WorkerIntentRow[] = [];
  events: any[] = [];
  finalized: any[] = [];
  released: any[] = [];
  constructor(rows: WorkerIntentRow[]) { this.rows = rows.map(r => ({ ...r })); }
  async claimBatch(workerId: string, limit: number, leaseSeconds: number) {
    const now = Date.now();
    const claimed: WorkerIntentRow[] = [];
    for (const row of this.rows) {
      if (claimed.length >= limit) break;
      const eligible = (row.status === 'pending' || row.status === 'retryable_failed') && (!row.next_retry_at || new Date(row.next_retry_at).getTime() <= now) && (row.attempt_count ?? 0) < (row.max_attempts ?? 5);
      const expiredLease = (row.status === 'claimed' || row.status === 'processing') && row.lease_expires_at && new Date(row.lease_expires_at).getTime() < now;
      if (eligible || expiredLease) {
        row.status = 'claimed';
        row.claimed_by = workerId;
        row.claimed_at = new Date().toISOString();
        row.lease_expires_at = new Date(now + leaseSeconds * 1000).toISOString();
        claimed.push({ ...row });
      }
    }
    return claimed;
  }
  async markProcessing(intentId: string, workerId: string, leaseSeconds: number) {
    const row = this.rows.find(r => r.id === intentId)!;
    if (row.claimed_by !== workerId) throw new Error('Intent not claim-owned by worker');
    row.status = 'processing';
    row.attempt_count = (row.attempt_count ?? 0) + 1;
    row.last_attempt_at = new Date().toISOString();
    row.lease_expires_at = new Date(Date.now() + leaseSeconds * 1000).toISOString();
    return { ...row };
  }
  async markBlocked(intentId: string, _w: string, code: string, message: string) { Object.assign(this.rows.find(r=>r.id===intentId)!, { status:'blocked', last_error_code:code, last_error_safe:message }); }
  async markSubmitted(intentId: string, _w: string, patch: any) { Object.assign(this.rows.find(r=>r.id===intentId)!, { status:'submitted', tx_hash:patch.txHash, signer_address:patch.signerAddress, submission_fingerprint:patch.submissionFingerprint, submitted_at:new Date().toISOString() }); }
  async markReceiptObserved(intentId: string, _w: string, patch: any) { Object.assign(this.rows.find(r=>r.id===intentId)!, { tx_hash:patch.txHash, receipt_status:patch.receiptStatus, block_number: patch.blockNumber!==undefined?Number(patch.blockNumber):null, observed_confirmations:patch.observedConfirmations, observed_events_json:patch.observedEventsJson }); }
  async markConfirmed(intentId: string, _w: string, patch: any) { Object.assign(this.rows.find(r=>r.id===intentId)!, { status:'confirmed', tx_hash:patch.txHash, receipt_status:'success', block_number: patch.blockNumber!==undefined?Number(patch.blockNumber):null, observed_confirmations:patch.observedConfirmations, observed_events_json:patch.observedEventsJson, confirmed_at:new Date().toISOString() }); }
  async markRetryableFailure(intentId: string, _w: string, patch: any) { Object.assign(this.rows.find(r=>r.id===intentId)!, { status:'retryable_failed', last_error_code:patch.code, last_error_safe:patch.message, next_retry_at:patch.nextRetryAt, tx_hash:patch.txHash ?? this.rows.find(r=>r.id===intentId)!.tx_hash }); }
  async markTerminalFailure(intentId: string, _w: string, patch: any) { Object.assign(this.rows.find(r=>r.id===intentId)!, { status:'failed', last_error_code:patch.code, last_error_safe:patch.message, failed_at:new Date().toISOString(), tx_hash:patch.txHash ?? this.rows.find(r=>r.id===intentId)!.tx_hash }); }
  async insertEvent(intentId: string, event: any) { this.events.push({ intentId, ...event }); }
  async getById(intentId: string) { return this.rows.find(r=>r.id===intentId) ?? null; }
  async rpcFinalizeWithdrawal(withdrawalId: string, txHash: string) { this.finalized.push({ withdrawalId, txHash }); }
  async rpcReleaseWithdrawal(withdrawalId: string, reason: string) { this.released.push({ withdrawalId, reason }); }
}

describe('Phase 3 signing worker (local-only)', () => {
  test('config refuses production/staging and non-local RPC/Supabase', () => {
    expect(() => loadWorkerConfig(baseEnv({ NODE_ENV: 'production' }) as any)).toThrow(/production/);
    expect(() => loadWorkerConfig(baseEnv({ VERCEL: '1' }) as any)).toThrow(/Vercel/);
    expect(() => loadWorkerConfig(baseEnv({ APP_ENV: 'staging' }) as any)).toThrow(/staging/);
    expect(() => loadWorkerConfig(baseEnv({ SIGNING_WORKER_ALLOW_LOCAL: 'false' }) as any)).toThrow(/SIGNING_WORKER_ALLOW_LOCAL/);
    expect(() => loadWorkerConfig(baseEnv({ SIGNING_WORKER_RPC_URL: 'https://sepolia.base.org' }) as any)).toThrow();
    expect(() => loadWorkerConfig(baseEnv({ SIGNING_WORKER_RPC_URL: 'https://mainnet.base.org' }) as any)).toThrow();
    expect(() => loadWorkerConfig(baseEnv({ SUPABASE_URL: 'https://project.supabase.co' }) as any)).toThrow(/local-only/);
  });

  test('config refuses Base mainnet/public Base Sepolia RPC and accepts local Anvil with Base Sepolia chain id', () => {
    expect(() => loadWorkerConfig(baseEnv({ SIGNING_WORKER_CHAIN_ID: '84532', SIGNING_WORKER_RPC_URL: 'https://sepolia.base.org' }) as any)).toThrow();
    expect(() => loadWorkerConfig(baseEnv({ SIGNING_WORKER_CHAIN_ID: '8453' }) as any)).toThrow(/Base Mainnet/);
    const sepoliaLocal = loadWorkerConfig(baseEnv({ SIGNING_WORKER_CHAIN_ID: '84532' }) as any);
    expect(sepoliaLocal.chainId).toBe(84532);
    const cfg = loadWorkerConfig(baseEnv({ SIGNING_WORKER_CHAIN_ID: '31337' }) as any);
    expect(cfg.chainId).toBe(31337);
    expect(cfg.rpcUrl).toContain('127.0.0.1');
  });

  test('local signer adapter resolves configured keys and refuses mismatched participant key', () => {
    const { privateKeyToAccount, generatePrivateKey } = require('viem/accounts');
    const pk = generatePrivateKey();
    const addr = privateKeyToAccount(pk).address;
    const signer = new LocalDevSignerAdapter({
      SIGNING_WORKER_TREASURY_PRIVATE_KEY: '0x' + '11'.repeat(32),
      SIGNING_WORKER_ESCROW_ADMIN_PRIVATE_KEY: '0x' + '22'.repeat(32),
      SIGNING_WORKER_PARTICIPANT_KEYS_JSON: JSON.stringify({ [addr.toLowerCase()]: pk }),
    } as any);
  
    expect(signer.getTreasuryAccount().address).toMatch(/^0x[a-fA-F0-9]{40}$/);
    expect(signer.getEscrowAdminAccount().address).toMatch(/^0x[a-fA-F0-9]{40}$/);
    const p = signer.getParticipantAccount(addr);
    expect(p.address.toLowerCase()).toBe(addr.toLowerCase());
    expect(() => signer.getParticipantAccount('0x3333333333333333333333333333333333333333')).toThrow();
    // mismatched key/address map must be refused
    expect(() => new LocalDevSignerAdapter({
      SIGNING_WORKER_PARTICIPANT_KEYS_JSON: JSON.stringify({ [DEST.toLowerCase()]: pk }),
    } as any).getParticipantAccount(DEST)).toThrow(/does not match/);
  });

  test('tx planner builds USDC transfer and refuses unsupported function', () => {
    const planned = planIntentTx({
      idempotencyKey: 'x',
      kind: 'usdc_transfer',
      chainId: 84532,
      signerRef: { kind: 'platform_treasury' },
      to: USDC,
      tokenAddress: USDC,
      expectedContractAddress: USDC,
      functionName: 'transfer',
      args: [DEST, '1000000'],
      amountBaseUnits: 1000000n,
      requestedBy: { role: 'admin', userId: USER },
    } as any);
    expect(planned.to.toLowerCase()).toBe(USDC.toLowerCase());
    expect(planned.data.startsWith('0xa9059cbb')).toBe(true);

    expect(() => planIntentTx({
      idempotencyKey: 'x', kind: 'escrow_create_competition', chainId: 84532,
      signerRef: { kind: 'platform_escrow_admin', role: 'COMPETITION_ADMIN_ROLE' },
      to: ESCROW, expectedContractAddress: ESCROW, functionName: 'notAllowed', args: [], requestedBy: { role: 'admin', userId: USER },
    } as any)).toThrow();
  });


  test('duplicate intent submission is idempotent when tx hash already exists (no re-broadcast)', async () => {
    const env = baseEnv() as any;
    const config = loadWorkerConfig(env);
    const signer = new LocalDevSignerAdapter(env);
    const row = makeIntentRow({ status: 'claimed', claimed_by: config.workerId, tx_hash: '0x' + 'aa'.repeat(32), attempt_count: 0 });
    const store = new InMemoryStore([row]);
    const publicClient = {
      getChainId: async () => 31337,
      getTransactionReceipt: async () => ({ status: 'success', blockNumber: 10n, logs: [] }),
      getBlockNumber: async () => 12n,
      call: async () => '0x',
      getTransactionCount: async () => 0,
      estimateGas: async () => 21000n,
    } as any;
    const res = await processClaimedIntent(row, { config, store, signer, publicClient, env });
    expect(res.outcome).toBe('confirmed');
    expect(store.finalized).toHaveLength(0);
    expect(store.events.find(e => e.eventType === 'submitted')).toBeUndefined();
  });

  test('invalid intent is blocked and not submitted', async () => {
    const env = baseEnv() as any;
    const config = loadWorkerConfig(env);
    const signer = new LocalDevSignerAdapter(env);
    const row = makeIntentRow({ chain_id: 8453, claimed_by: config.workerId });
    const store = new InMemoryStore([row]);
    const publicClient = { getChainId: async () => 31337 } as any;
    const res = await processClaimedIntent(row, { config, store, signer, publicClient, env });
    expect(res.outcome).toBe('blocked');
    expect(store.rows[0].status).toBe('blocked');
  });

  test('concurrent worker claim simulation only claims once', async () => {
    const store = new InMemoryStore([makeIntentRow({ id: 'i1' })]);
    const a = await store.claimBatch('worker-a', 10, 60);
    const b = await store.claimBatch('worker-b', 10, 60);
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(0);
  });

  test('retryable submission failure schedules retry without ledger finalization', async () => {
    const env = baseEnv() as any;
    const config = loadWorkerConfig(env);
    const signer = new LocalDevSignerAdapter(env);
    const row = makeIntentRow({ id: 'w1', kind: 'usdc_transfer', related_withdrawal_id: 'wd-1' as any, claimed_by: config.workerId });
    const store = new InMemoryStore([row]);
    const publicClient = {
      getChainId: async () => 31337,
      call: async () => { throw new Error('network timeout'); },
      getTransactionCount: async () => 0,
      estimateGas: async () => 21000n,
    } as any;
    const res = await processClaimedIntent(row, { config, store, signer, publicClient, env });
    expect(res.outcome).toBe('retryable_failed');
    expect(store.rows[0].status).toBe('retryable_failed');
    expect(store.finalized).toHaveLength(0);
  });

  test('reverted tx marks terminal failure and releases withdrawal reservation', async () => {
    const env = baseEnv() as any;
    const config = loadWorkerConfig(env);
    const signer = new LocalDevSignerAdapter(env);
    const row = makeIntentRow({ id: 'w2', status: 'claimed', claimed_by: config.workerId, tx_hash: '0x' + 'bb'.repeat(32), related_withdrawal_id: 'wd-2' as any, attempt_count: 0 });
    const store = new InMemoryStore([row]);
    const publicClient = {
      getChainId: async () => 31337,
      getTransactionReceipt: async () => ({ status: 'reverted', blockNumber: 10n, logs: [] }),
      getBlockNumber: async () => 12n,
    } as any;
    const res = await processClaimedIntent(row, { config, store, signer, publicClient, env });
    expect(res.outcome).toBe('failed');
    expect(store.rows[0].last_error_code).toBe('TX_REVERTED');
    expect(store.released).toEqual([{ withdrawalId: 'wd-2', reason: 'Transaction reverted' }]);
    expect(store.finalized).toHaveLength(0);
  });

  test('confirmed withdrawal intent finalizes ledger via RPC hook exactly once for that confirmation path', async () => {
    const env = baseEnv() as any;
    const config = loadWorkerConfig(env);
    const signer = new LocalDevSignerAdapter(env);
    const row2 = makeIntentRow({ id: 'w3b', kind: 'usdc_transfer', related_withdrawal_id: 'wd-3' as any, status: 'claimed', claimed_by: config.workerId, tx_hash: '0x' + 'cc'.repeat(32), attempt_count: 0, to_address: USDC, token_address: USDC, expected_contract_address: USDC });
    const store2 = new InMemoryStore([row2]);
    const publicClient = {
      getChainId: async () => 31337,
      getTransactionReceipt: async () => ({ status: 'success', blockNumber: 5n, logs: [] }),
      getBlockNumber: async () => 6n,
    } as any;
    const res = await processClaimedIntent(row2, { config, store: store2, signer, publicClient, env });
    expect(res.outcome).toBe('confirmed');
    expect(store2.finalized).toEqual([{ withdrawalId: 'wd-3', txHash: '0x' + 'cc'.repeat(32) }]);
  });

  test('expired worker lease is reclaimable and then processed (recovery)', async () => {
    const store = new InMemoryStore([makeIntentRow({
      id: 'lease-1',
      status: 'processing',
      claimed_by: 'dead-worker',
      claimed_at: new Date(Date.now() - 120_000).toISOString(),
      lease_expires_at: new Date(Date.now() - 60_000).toISOString(),
      attempt_count: 1,
    })]);
    const claimed = await store.claimBatch('worker-live', 10, 60);
    expect(claimed).toHaveLength(1);
    expect(claimed[0].claimed_by).toBe('worker-live');
    expect(claimed[0].status).toBe('claimed');
  });

  test('interrupted submitted job with existing tx hash resumes without resubmission', async () => {
    const env = baseEnv() as any;
    const config = loadWorkerConfig(env);
    const signer = new LocalDevSignerAdapter(env);
    const row = makeIntentRow({
      id: 'resume-1',
      status: 'submitted',
      claimed_by: 'old-worker',
      tx_hash: '0x' + 'dd'.repeat(32),
      attempt_count: 1,
      to_address: USDC,
      token_address: USDC,
      expected_contract_address: USDC,
    });
    const store = new InMemoryStore([row]);
    let sendCalls = 0;
    const publicClient = {
      getChainId: async () => 31337,
      getTransactionReceipt: async () => ({ status: 'success', blockNumber: 7n, logs: [] }),
      getBlockNumber: async () => 8n,
      call: async () => { sendCalls++; return '0x'; },
      getTransactionCount: async () => 0,
      estimateGas: async () => 21000n,
    } as any;
    const res = await processClaimedIntent(row, { config, store, signer, publicClient, env });
    expect(res.outcome).toBe('confirmed');
    expect(res.txHash).toBe('0x' + 'dd'.repeat(32));
    expect(sendCalls).toBe(0); // no simulation/send path
    expect(store.events.some(e => e.eventType === 'resumed')).toBe(true);
    expect(store.events.some(e => e.eventType === 'submitted')).toBe(false);
  });

  test('retryable RPC/receipt lookup failure keeps intent retryable (no false confirmation)', async () => {
    const env = baseEnv() as any;
    const config = loadWorkerConfig(env);
    const signer = new LocalDevSignerAdapter(env);
    const row = makeIntentRow({ id: 'rpc-1', status: 'claimed', claimed_by: config.workerId, tx_hash: '0x' + 'ee'.repeat(32), attempt_count: 1 });
    const store = new InMemoryStore([row]);
    const publicClient = {
      getChainId: async () => 31337,
      getTransactionReceipt: async () => { throw new Error('fetch failed: ECONNRESET'); },
      getBlockNumber: async () => 0n,
    } as any;
    const res = await processClaimedIntent(row, { config, store, signer, publicClient, env, sleep: async () => {}, receiptTimeoutMs: 1, receiptPollMs: 0 });
    expect(res.outcome).toBe('retryable_failed');
    expect(res.reason).toBe('RECEIPT_PENDING');
    expect(store.rows[0].status).toBe('retryable_failed');
    expect(store.finalized).toHaveLength(0);
  });

  test('reverted on-chain tx is terminal and never confirmed/finalized', async () => {
    const env = baseEnv() as any;
    const config = loadWorkerConfig(env);
    const signer = new LocalDevSignerAdapter(env);
    const row = makeIntentRow({ id: 'rev-1', status: 'claimed', claimed_by: config.workerId, tx_hash: '0x' + 'ff'.repeat(32), attempt_count: 1, related_withdrawal_id: 'wd-rev' as any });
    const store = new InMemoryStore([row]);
    const publicClient = {
      getChainId: async () => 31337,
      getTransactionReceipt: async () => ({ status: 'reverted', blockNumber: 9n, logs: [] }),
      getBlockNumber: async () => 10n,
    } as any;
    const res = await processClaimedIntent(row, { config, store, signer, publicClient, env });
    expect(res.outcome).toBe('failed');
    expect(store.rows[0].status).toBe('failed');
    expect(store.rows[0].last_error_code).toBe('TX_REVERTED');
    expect(store.finalized).toHaveLength(0);
    expect(store.released).toEqual([{ withdrawalId: 'wd-rev', reason: 'Transaction reverted' }]);
  });
});

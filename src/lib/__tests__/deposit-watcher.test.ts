/**
 * @jest-environment node
 */

jest.mock('server-only', () => ({}));

import {
  computeWatcherBlockWindows,
  runBaseSepoliaDepositWatcherCycle,
  type DepositWatcherLogger,
  type DepositWatcherRpcClient,
} from '@backend/custodial-usdc/watcher';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS } from '@/lib/custodial-usdc';
import { keccak256, padHex, toHex, type Hex } from 'viem';

const RECIPIENT_ADDR = '0x4C44f248C35dCF7f8fFceec215429Be46B6a4F4F' as const;
const SENDER_ADDR = '0xC76fc317d0EEC6e9AF8f6e9231517Fa8E42d3C1c' as const;
const RECIPIENT_USER_ID = '77bb6ce7-d595-4e73-ad58-9c4503a781bb';
const SAMPLE_TX_HASH = '0x51db1cf99077485af7d8a8a471849e5b3d74013ca4c7436e078953463f928efe' as const;

const blockHash = keccak256(toHex('fixture-block'));
function receipt(blockNumber: bigint, amount = 1_000_000n): Awaited<ReturnType<DepositWatcherRpcClient['getTransactionReceipt']>> {
  return { blockHash, blockNumber, transactionHash: SAMPLE_TX_HASH, status: 'success',
    logs: [SENDER_ADDR, '0x1b4b825394fd6c09fbaf5d9282fca86bd9fbc923'].map((from, logIndex) => ({
      logIndex, address: BASE_SEPOLIA_USDC_ADDRESS, data: toHex(amount, { size: 32 }),
      topics: [keccak256(toHex('Transfer(address,address,uint256)')), padHex(from as Hex), padHex(RECIPIENT_ADDR)],
    })) };
}

interface InMemoryLedgerState {
  lastProcessedBlock: number | null;
  depositAddresses: Array<{ user_id: string; deposit_address: string }>;
  creditedByKey: Map<string, { journalId: string; amount: number }>;
  totalLiabilities: number;
  creditCalls: number;
  cursorUpserts: number[];
}

function createInMemorySupabase(state: InMemoryLedgerState) {
  return {
    from(table: string) {
      if (table === 'usdc_chain_cursors') {
        return {
          select() {
            return {
              eq() {
                return {
                  eq() {
                    return {
                      async maybeSingle() {
                        return {
                          data:
                            state.lastProcessedBlock !== null
                              ? { last_processed_block: state.lastProcessedBlock }
                              : null,
                          error: null,
                        };
                      },
                    };
                  },
                };
              },
            };
          },
          async upsert(row: { last_processed_block: number }) {
            state.lastProcessedBlock = row.last_processed_block;
            state.cursorUpserts.push(row.last_processed_block);
            return { error: null };
          },
        };
      }
      if (table === 'usdc_deposit_addresses') {
        return {
          select() {
            return {
              async eq() {
                return { data: state.depositAddresses, count: state.depositAddresses.length, error: null };
              },
            };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    async rpc(fnName: string, args: Record<string, any>) {
      if (fnName === 'reconcile_usdc_treasury') {
        const onChain = Number(args.p_onchain_treasury_base_units);
        const delta = onChain - state.totalLiabilities;
        return {
          data: [
            {
              total_liabilities: state.totalLiabilities,
              onchain_treasury: onChain,
              delta_base_units: delta,
              is_solvent: onChain >= state.totalLiabilities,
            },
          ],
          error: null,
        };
      }
      if (fnName === 'credit_verified_usdc_deposit') {
        state.creditCalls++;
        const key = `${args.p_chain_id}:${String(args.p_tx_hash).toLowerCase()}:${args.p_log_index}`;
        const existing = state.creditedByKey.get(key);
        if (existing) {
          // Idempotent replay: return existing journal without double-crediting
          return { data: existing.journalId, error: null };
        }
        const journalId = `journal-${state.creditedByKey.size + 1}`;
        state.creditedByKey.set(key, { journalId, amount: Number(args.p_amount_base_units) });
        state.totalLiabilities += Number(args.p_amount_base_units);
        return { data: journalId, error: null };
      }
      throw new Error(`Unexpected RPC: ${fnName}`);
    },
  } as any;
}

function createSilentLogger(): { logger: DepositWatcherLogger; entries: Array<{ level: string; message: string; meta?: Record<string, unknown> }> } {
  const entries: Array<{ level: string; message: string; meta?: Record<string, unknown> }> = [];
  return {
    entries,
    logger: {
      info(message, meta) {
        entries.push({ level: 'info', message, meta });
      },
      warn(message, meta) {
        entries.push({ level: 'warn', message, meta });
      },
      error(message, meta) {
        entries.push({ level: 'error', message, meta });
      },
    },
  };
}

describe('Automatic Base Sepolia Deposit Watcher', () => {
  it('enforces >= 12 confirmations and caps windows per run in computeWatcherBlockWindows', () => {
    const plan = computeWatcherBlockWindows({
      lastProcessedBlock: 1000n,
      latestBlock: 1011n,
      minConfirmations: 1, // must be clamped up to 12
      maxBlockRange: 200n,
    });
    // safeBlock = 1011 - 11 = 1000, so fromBlock 1001 > safeBlock 1000 => 0 windows
    expect(plan.safeBlock).toBe(1000n);
    expect(plan.windows).toEqual([]);
    expect(plan.hasMoreWindows).toBe(false);

    const capped = computeWatcherBlockWindows({
      lastProcessedBlock: 1000n,
      latestBlock: 2000n,
      minConfirmations: 12,
      maxBlockRange: 200n,
      maxWindows: 2,
    });
    expect(capped.safeBlock).toBe(1989n);
    expect(capped.windows).toEqual([
      { fromBlock: 1001n, toBlock: 1200n },
      { fromBlock: 1201n, toBlock: 1400n },
    ]);
    expect(capped.hasMoreWindows).toBe(true);
  });

  it('prevents double-crediting on duplicate execution and overlapping replay', async () => {
    const state: InMemoryLedgerState = {
      lastProcessedBlock: 1000,
      depositAddresses: [{ user_id: RECIPIENT_USER_ID, deposit_address: RECIPIENT_ADDR }],
      creditedByKey: new Map(),
      totalLiabilities: 0,
      creditCalls: 0,
      cursorUpserts: [],
    };
    const { logger } = createSilentLogger();

    const depositLog = {
      blockHash,
      transactionHash: SAMPLE_TX_HASH,
      logIndex: 0,
      blockNumber: 1050n,
      args: { from: SENDER_ADDR, to: RECIPIENT_ADDR, value: 1_000_000n },
    };

    const client: DepositWatcherRpcClient = {
      getChainId: jest.fn(async () => BASE_SEPOLIA_CHAIN_ID),
      getBlockNumber: jest.fn(async () => 1100n),
      readContract: jest.fn(async ({ functionName }) => (functionName === 'decimals' ? 6 : 1_000_000n)),
      getLogs: jest.fn(async () => [depositLog, {
        ...depositLog, logIndex: 1,
        args: { ...depositLog.args, from: '0x1b4b825394fd6c09fbaf5d9282fca86bd9fbc923' as const },
      }]),
      getTransactionReceipt: jest.fn(async () => receipt(1050n)),
    };

    const service = createInMemorySupabase(state);

    const dry = await runBaseSepoliaDepositWatcherCycle({ dryRun: true, deps: { client, service, logger } });
    expect(dry).toMatchObject({ creditedDeposits: 0, cursorAdvancedTo: null, matchedLogs: 2 });
    expect(state.creditCalls).toBe(0);
    for (const changed of [receipt(1050n, 1_000_001n), receipt(1051n), { ...receipt(1050n), logs: [] }]) {
      await expect(runBaseSepoliaDepositWatcherCycle({ deps: { logger, service,
        client: { ...client, getTransactionReceipt: async () => changed } } })).rejects.toThrow(/mismatch/);
    }
    expect(state.cursorUpserts).toEqual([]);
    expect(state.creditCalls).toBe(0);
    // Run 1: credits 1 USDC and advances cursor to safeBlock (1089)
    const run1 = await runBaseSepoliaDepositWatcherCycle({
      maxBlockRange: 200n,
      deps: { client, service, logger },
    });
    expect(run1.status).toBe('ok');
    expect(run1.solvent).toBe(true);
    expect(run1.creditedDeposits).toBe(1);
    expect(run1.skippedLogs).toBe(1);
    expect(state.creditCalls).toBe(1);
    expect(run1.cursorAdvancedTo).toBe(1089n);
    expect(state.totalLiabilities).toBe(1_000_000);
    expect(state.creditedByKey.size).toBe(1);

    // Run 2 (duplicate scheduled tick at same block): scans 0 windows, credits 0
    const run2 = await runBaseSepoliaDepositWatcherCycle({
      maxBlockRange: 200n,
      deps: { client, service, logger },
    });
    expect(run2.status).toBe('ok');
    expect(run2.windowsScanned).toBe(0);
    expect(run2.creditedDeposits).toBe(0);
    expect(state.totalLiabilities).toBe(1_000_000);

    // Run 3 (simulated concurrent overlap before cursor update): DB idempotency prevents double credit
    state.lastProcessedBlock = 1000;
    const run3 = await runBaseSepoliaDepositWatcherCycle({
      maxBlockRange: 200n,
      deps: { client, service, logger },
    });
    expect(run3.status).toBe('ok');
    expect(run3.solvent).toBe(true);
    expect(state.creditedByKey.size).toBe(1);
    expect(state.totalLiabilities).toBe(1_000_000);
  });

  it('halts before scanning or crediting when preflight solvency check fails', async () => {
    const state: InMemoryLedgerState = {
      lastProcessedBlock: 1000,
      depositAddresses: [{ user_id: RECIPIENT_USER_ID, deposit_address: RECIPIENT_ADDR }],
      creditedByKey: new Map(),
      totalLiabilities: 5_000_000, // 5 USDC liabilities > 1 USDC on-chain => insolvent
      creditCalls: 0,
      cursorUpserts: [],
    };
    const { logger, entries } = createSilentLogger();

    const getLogs = jest.fn(async () => []);
    const client: DepositWatcherRpcClient = {
      getChainId: jest.fn(async () => BASE_SEPOLIA_CHAIN_ID),
      getBlockNumber: jest.fn(async () => 1100n),
      readContract: jest.fn(async ({ functionName }) => (functionName === 'decimals' ? 6 : 1_000_000n)),
      getLogs,
      getTransactionReceipt: jest.fn(async () => receipt(1050n)),
    };

    const summary = await runBaseSepoliaDepositWatcherCycle({
      maxBlockRange: 200n,
      deps: { client, service: createInMemorySupabase(state), logger },
    });

    expect(summary.status).toBe('insolvent_preflight');
    expect(summary.solvent).toBe(false);
    expect(summary.windowsScanned).toBe(0);
    expect(summary.creditedDeposits).toBe(0);
    expect(summary.cursorAdvancedTo).toBeNull();
    expect(getLogs).not.toHaveBeenCalled();
    expect(state.creditCalls).toBe(0);
    expect(state.cursorUpserts).toEqual([]);
    expect(entries.some((e) => e.message === '[DepositWatcher][ALERT][INSOLVENT_PREFLIGHT]')).toBe(true);
  });

  it('does not advance cursor on RPC failure and recovers cleanly on the next run', async () => {
    const state: InMemoryLedgerState = {
      lastProcessedBlock: 1000,
      depositAddresses: [{ user_id: RECIPIENT_USER_ID, deposit_address: RECIPIENT_ADDR }],
      creditedByKey: new Map(),
      totalLiabilities: 0,
      creditCalls: 0,
      cursorUpserts: [],
    };
    const { logger, entries } = createSilentLogger();

    const depositInWindow2 = {
      blockHash,
      transactionHash: SAMPLE_TX_HASH,
      logIndex: 0,
      blockNumber: 1350n,
      args: { from: SENDER_ADDR, to: RECIPIENT_ADDR, value: 1_000_000n },
    };

    let failWindow2 = true;
    const scannedWindows: Array<{ from: bigint; to: bigint }> = [];

    const client: DepositWatcherRpcClient = {
      getChainId: jest.fn(async () => BASE_SEPOLIA_CHAIN_ID),
      getBlockNumber: jest.fn(async () => 1411n), // safeBlock = 1400 => 2 windows: 1001-1200, 1201-1400
      readContract: jest.fn(async ({ functionName }) => (functionName === 'decimals' ? 6 : 1_000_000n)),
      getLogs: jest.fn(async ({ fromBlock, toBlock }) => {
        scannedWindows.push({ from: fromBlock, to: toBlock });
        if (fromBlock === 1201n && failWindow2) {
          throw new Error('429 Too Many Requests');
        }
        return fromBlock === 1201n ? [depositInWindow2] : [];
      }),
      getTransactionReceipt: jest.fn(async () => receipt(1350n)),
    };

    const service = createInMemorySupabase(state);

    // Run 1: Window 1 (1001-1200) succeeds & advances cursor to 1200; Window 2 fails RPC
    await expect(
      runBaseSepoliaDepositWatcherCycle({
        maxBlockRange: 200n,
        deps: { client, service, logger },
      })
    ).rejects.toThrow('RPC getLogs failed for blocks 1201-1400: 429 Too Many Requests');

    expect(state.lastProcessedBlock).toBe(1200);
    expect(state.totalLiabilities).toBe(0);
    expect(entries.some((e) => e.message === '[DepositWatcher][ERROR][RPC_GET_LOGS]')).toBe(true);

    // Run 2: RPC recovers; watcher resumes from 1201-1400, credits 1 USDC, advances cursor to 1400
    failWindow2 = false;
    const recovered = await runBaseSepoliaDepositWatcherCycle({
      maxBlockRange: 200n,
      deps: { client, service, logger },
    });

    expect(recovered.status).toBe('ok');
    expect(recovered.solvent).toBe(true);
    expect(recovered.windowsScanned).toBe(1);
    expect(recovered.creditedDeposits).toBe(1);
    expect(recovered.cursorAdvancedTo).toBe(1400n);
    expect(state.lastProcessedBlock).toBe(1400);
    expect(state.totalLiabilities).toBe(1_000_000);
    expect(scannedWindows).toEqual([
      { from: 1001n, to: 1200n },
      { from: 1201n, to: 1400n },
      { from: 1201n, to: 1400n },
    ]);
  });

  it('does not advance cursor when getTransactionReceipt fails', async () => {
    const state: InMemoryLedgerState = {
      lastProcessedBlock: 1000,
      depositAddresses: [{ user_id: RECIPIENT_USER_ID, deposit_address: RECIPIENT_ADDR }],
      creditedByKey: new Map(),
      totalLiabilities: 0,
      creditCalls: 0,
      cursorUpserts: [],
    };
    const { logger, entries } = createSilentLogger();

    const client: DepositWatcherRpcClient = {
      getChainId: jest.fn(async () => BASE_SEPOLIA_CHAIN_ID),
      getBlockNumber: jest.fn(async () => 1100n),
      readContract: jest.fn(async ({ functionName }) => (functionName === 'decimals' ? 6 : 1_000_000n)),
      getLogs: jest.fn(async () => [
        {
          transactionHash: SAMPLE_TX_HASH,
          logIndex: 0,
          blockNumber: 1050n, blockHash,
          args: { from: SENDER_ADDR, to: RECIPIENT_ADDR, value: 1_000_000n },
        },
      ]),
      getTransactionReceipt: jest.fn(async () => {
        throw new Error('RPC timeout');
      }),
    };

    await expect(
      runBaseSepoliaDepositWatcherCycle({
        maxBlockRange: 200n,
        deps: { client, service: createInMemorySupabase(state), logger },
      })
    ).rejects.toThrow(`RPC getTransactionReceipt failed for ${SAMPLE_TX_HASH}: RPC timeout`);

    expect(state.lastProcessedBlock).toBe(1000);
    expect(state.cursorUpserts).toEqual([]);
    expect(entries.some((e) => e.message === '[DepositWatcher][ERROR][RPC_GET_RECEIPT]')).toBe(true);
  });

  it('reports post-run insolvency clearly when post-scan reconciliation fails', async () => {
    const state: InMemoryLedgerState = {
      lastProcessedBlock: 1000,
      depositAddresses: [{ user_id: RECIPIENT_USER_ID, deposit_address: RECIPIENT_ADDR }],
      creditedByKey: new Map(),
      totalLiabilities: 0,
      creditCalls: 0,
      cursorUpserts: [],
    };
    const { logger, entries } = createSilentLogger();

    let balanceCall = 0;
    const client: DepositWatcherRpcClient = {
      getChainId: jest.fn(async () => BASE_SEPOLIA_CHAIN_ID),
      getBlockNumber: jest.fn(async () => 1100n),
      readContract: jest.fn(async ({ functionName }) => {
        if (functionName === 'decimals') return 6;
        // Preflight sees 1 USDC on-chain (solvent against 0 liabilities); post-run sees 500_000 (< 1_000_000 liabilities)
        balanceCall++;
        return balanceCall === 1 ? 1_000_000n : 500_000n;
      }),
      getLogs: jest.fn(async () => [
        {
          transactionHash: SAMPLE_TX_HASH,
          logIndex: 0,
          blockNumber: 1050n, blockHash,
          args: { from: SENDER_ADDR, to: RECIPIENT_ADDR, value: 1_000_000n },
        },
      ]),
      getTransactionReceipt: jest.fn(async () => receipt(1050n)),
    };

    const summary = await runBaseSepoliaDepositWatcherCycle({
      maxBlockRange: 200n,
      deps: { client, service: createInMemorySupabase(state), logger },
    });

    expect(summary.status).toBe('insolvent_postrun');
    expect(summary.solvent).toBe(false);
    expect(summary.preflightReconciliation.isSolvent).toBe(true);
    expect(summary.postRunReconciliation?.isSolvent).toBe(false);
    expect(summary.postRunReconciliation?.deltaBaseUnits).toBe(-500_000n);
    expect(entries.some((e) => e.message === '[DepositWatcher][ALERT][INSOLVENT_POSTRUN]')).toBe(true);
  });
});

describe('POST /api/internal/deposit-watcher authorization & safety guards', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.dontMock('@backend/custodial-usdc/watcher');
    jest.resetModules();
  });

  it('rejects unauthorized requests (missing secret, wrong secret, unset server secret) and never leaks keys', async () => {
    process.env.DEPOSIT_WATCHER_SECRET = 'super-secret-watcher-token';
    process.env.DEPOSIT_WATCHER_ENABLED = 'true';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'never-expose-service-role-key';

    const { POST } = await import('@/app/api/internal/deposit-watcher/route');

    // Missing header
    const resMissing = await POST(new Request('http://localhost:3001/api/internal/deposit-watcher', { method: 'POST' }));
    expect(resMissing.status).toBe(401);
    const bodyMissing = await resMissing.text();
    expect(bodyMissing).not.toContain('never-expose-service-role-key');
    expect(bodyMissing).not.toContain('super-secret-watcher-token');

    // Wrong secret
    const resWrong = await POST(
      new Request('http://localhost:3001/api/internal/deposit-watcher', {
        method: 'POST',
        headers: { 'x-deposit-watcher-secret': 'wrong-secret' },
      })
    );
    expect(resWrong.status).toBe(401);

    // Server secret unset -> fail closed
    delete process.env.DEPOSIT_WATCHER_SECRET;
    const resUnset = await POST(
      new Request('http://localhost:3001/api/internal/deposit-watcher', {
        method: 'POST',
        headers: { 'x-deposit-watcher-secret': 'super-secret-watcher-token' },
      })
    );
    expect(resUnset.status).toBe(401);
  });

  it('fails closed with 503 when authorized but DEPOSIT_WATCHER_ENABLED is not true', async () => {
    process.env.DEPOSIT_WATCHER_SECRET = 'super-secret-watcher-token';
    process.env.DEPOSIT_WATCHER_ENABLED = 'false';

    const { POST } = await import('@/app/api/internal/deposit-watcher/route');
    const res = await POST(
      new Request('http://localhost:3001/api/internal/deposit-watcher', {
        method: 'POST',
        headers: { 'x-deposit-watcher-secret': 'super-secret-watcher-token' },
      })
    );
    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.ok).toBe(false);
    expect(json.error).toMatch(/disabled/i);
  });

  it('returns 503 on insolvent preflight and 200 on solvent cycle when authorized and enabled', async () => {
    process.env.DEPOSIT_WATCHER_SECRET = 'super-secret-watcher-token';
    process.env.DEPOSIT_WATCHER_ENABLED = 'true';

    const mockRun = jest.fn();
    jest.doMock('@backend/custodial-usdc/watcher', () => {
      const actual = jest.requireActual('@backend/custodial-usdc/watcher');
      return {
        ...actual,
        runBaseSepoliaDepositWatcherCycle: mockRun,
      };
    });

    const { POST } = await import('@/app/api/internal/deposit-watcher/route');

    // Insolvent preflight -> 503
    mockRun.mockResolvedValueOnce({
      status: 'insolvent_preflight',
      solvent: false,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      tokenAddress: BASE_SEPOLIA_USDC_ADDRESS,
      latestBlock: 2000n,
      safeBlock: 1989n,
      minConfirmations: 12,
      windowsPlanned: 1,
      windowsScanned: 0,
      hasMoreWindows: false,
      watchedAddresses: 14,
      matchedLogs: 0,
      creditedDeposits: 0,
      skippedLogs: 0,
      cursorAdvancedTo: null,
      dryRun: false,
      preflightReconciliation: {
        onChainTreasuryBaseUnits: 500_000n,
        totalLiabilitiesBaseUnits: 1_000_000n,
        deltaBaseUnits: -500_000n,
        isSolvent: false,
        checkedAddressCount: 14,
      },
      postRunReconciliation: null,
    });

    const malformed = await POST(new Request('http://localhost:3001/api/internal/deposit-watcher', {
      method: 'POST', headers: { 'x-deposit-watcher-secret': 'super-secret-watcher-token' },
      body: JSON.stringify({ dryRun: 'true' }),
    }));
    expect(malformed.status).toBe(400);
    expect(mockRun).not.toHaveBeenCalled();
    const resInsolvent = await POST(
      new Request('http://localhost:3001/api/internal/deposit-watcher', {
        method: 'POST',
        headers: { 'x-deposit-watcher-secret': 'super-secret-watcher-token' },
        body: JSON.stringify({ dryRun: false }),
      })
    );
    expect(resInsolvent.status).toBe(503);
    const jsonInsolvent = await resInsolvent.json();
    expect(jsonInsolvent.ok).toBe(false);
    expect(jsonInsolvent.status).toBe('insolvent_preflight');

    // Solvent cycle -> 200
    mockRun.mockResolvedValueOnce({
      status: 'ok',
      solvent: true,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      tokenAddress: BASE_SEPOLIA_USDC_ADDRESS,
      latestBlock: 2000n,
      safeBlock: 1989n,
      minConfirmations: 12,
      windowsPlanned: 1,
      windowsScanned: 1,
      hasMoreWindows: false,
      watchedAddresses: 14,
      matchedLogs: 1,
      creditedDeposits: 1,
      skippedLogs: 0,
      cursorAdvancedTo: 1989n,
      dryRun: false,
      preflightReconciliation: {
        onChainTreasuryBaseUnits: 1_800_000n,
        totalLiabilitiesBaseUnits: 1_000_000n,
        deltaBaseUnits: 800_000n,
        isSolvent: true,
        checkedAddressCount: 14,
      },
      postRunReconciliation: {
        onChainTreasuryBaseUnits: 1_800_000n,
        totalLiabilitiesBaseUnits: 1_000_000n,
        deltaBaseUnits: 800_000n,
        isSolvent: true,
        checkedAddressCount: 14,
      },
    });

    const resOk = await POST(
      new Request('http://localhost:3001/api/internal/deposit-watcher', {
        method: 'POST',
        headers: {
          authorization: 'Bearer super-secret-watcher-token',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ dryRun: false }),
      })
    );
    expect(resOk.status).toBe(200);
    const jsonOk = await resOk.json();
    expect(jsonOk.ok).toBe(true);
    expect(jsonOk.creditedDeposits).toBe(1);
    expect(jsonOk.cursorAdvancedTo).toBe('1989');
  });

  it('rejects malformed authorization headers and redacts secrets from 500 error responses and logs', async () => {
    process.env.DEPOSIT_WATCHER_SECRET = 'super-secret-watcher-token-123';
    process.env.DEPOSIT_WATCHER_ENABLED = 'true';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_never_leak_this_key_999';

    const mockRun = jest.fn().mockRejectedValueOnce(
      new Error(
        'RPC failed at https://base-sepolia.g.alchemy.com/v2/secret-api-key with sb_secret_never_leak_this_key_999 and super-secret-watcher-token-123'
      )
    );
    jest.doMock('@backend/custodial-usdc/watcher', () => {
      const actual = jest.requireActual('@backend/custodial-usdc/watcher');
      return { ...actual, runBaseSepoliaDepositWatcherCycle: mockRun };
    });

    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { POST } = await import('@/app/api/internal/deposit-watcher/route');

      const malformedHeaders: Array<Record<string, string>> = [
        { authorization: 'Basic dXNlcjpwYXNz' },
        { authorization: 'Bearer    ' },
        { 'x-deposit-watcher-secret': '   ' },
      ];
      for (const headers of malformedHeaders) {
        const res = await POST(
          new Request('http://localhost:3001/api/internal/deposit-watcher', {
            method: 'POST',
            headers,
          })
        );
        expect(res.status).toBe(401);
      }

      const resErr = await POST(
        new Request('http://localhost:3001/api/internal/deposit-watcher', {
          method: 'POST',
          headers: { 'x-deposit-watcher-secret': 'super-secret-watcher-token-123' },
          body: JSON.stringify({ dryRun: true }),
        })
      );
      expect(resErr.status).toBe(500);
      const errText = await resErr.text();
      expect(errText).not.toContain('secret-api-key');
      expect(errText).not.toContain('sb_secret_never_leak_this_key_999');
      expect(errText).not.toContain('super-secret-watcher-token-123');

      const loggedText = errSpy.mock.calls.map((c) => c.join(' ')).join('\n');
      expect(loggedText).not.toContain('secret-api-key');
      expect(loggedText).not.toContain('sb_secret_never_leak_this_key_999');
      expect(loggedText).not.toContain('super-secret-watcher-token-123');
    } finally {
      errSpy.mockRestore();
    }
  });
});

describe('Cloudflare Worker -> Next.js /api/internal/deposit-watcher integration', () => {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;

  afterEach(() => {
    process.env = { ...originalEnv };
    global.fetch = originalFetch;
    jest.dontMock('@backend/custodial-usdc/watcher');
    jest.resetModules();
  });

  it('handles /health, rejects unauthorized /run, and dispatches scheduled & /run requests to the protected endpoint', async () => {
    const sharedSecret = 'worker-integration-secret-xyz';
    process.env.DEPOSIT_WATCHER_SECRET = sharedSecret;
    process.env.DEPOSIT_WATCHER_ENABLED = 'true';

    const mockRun = jest.fn().mockResolvedValue({
      status: 'ok',
      solvent: true,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      tokenAddress: BASE_SEPOLIA_USDC_ADDRESS,
      latestBlock: 69832808n,
      safeBlock: 69832797n,
      minConfirmations: 12,
      windowsPlanned: 1,
      windowsScanned: 1,
      hasMoreWindows: false,
      watchedAddresses: 14,
      matchedLogs: 0,
      creditedDeposits: 0,
      skippedLogs: 0,
      cursorAdvancedTo: 69832797n,
      dryRun: false,
      preflightReconciliation: {
        onChainTreasuryBaseUnits: 1_800_000n,
        totalLiabilitiesBaseUnits: 1_000_000n,
        deltaBaseUnits: 800_000n,
        isSolvent: true,
        checkedAddressCount: 14,
      },
      postRunReconciliation: {
        onChainTreasuryBaseUnits: 1_800_000n,
        totalLiabilitiesBaseUnits: 1_000_000n,
        deltaBaseUnits: 800_000n,
        isSolvent: true,
        checkedAddressCount: 14,
      },
    });

    jest.doMock('@backend/custodial-usdc/watcher', () => {
      const actual = jest.requireActual('@backend/custodial-usdc/watcher');
      return { ...actual, runBaseSepoliaDepositWatcherCycle: mockRun };
    });

    const { POST } = await import('@/app/api/internal/deposit-watcher/route');
    const workerModule = await import('../../../workers/deposit-watcher/src/index');
    const worker = workerModule.default;

    // Bridge Cloudflare Worker fetch() directly to the real Next.js POST route handler
    global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      return POST(new Request(url, init));
    }) as typeof fetch;

    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    try {
      const env = {
        APP_BASE_URL: 'http://localhost:3001',
        DEPOSIT_WATCHER_SECRET: sharedSecret,
      };

      // 1. /health
      const healthRes = await worker.fetch(new Request('https://worker.local/health'), env);
      expect(healthRes.status).toBe(200);
      expect(await healthRes.text()).toBe('ok');

      // 2. /run unauthorized
      const unauthRes = await worker.fetch(new Request('https://worker.local/run'), env);
      expect(unauthRes.status).toBe(401);

      const wrongSecretRes = await worker.fetch(
        new Request('https://worker.local/run', {
          headers: { 'x-deposit-watcher-secret': 'bad-secret' },
        }),
        env
      );
      expect(wrongSecretRes.status).toBe(401);

      // 2b. Malformed dryRun is rejected as 400 before any dispatch; the 502 case
      // below must isolate an invalid APP_BASE_URL, not a malformed parameter.
      for (const badQuery of ['', '?dryRun=yes', '?dryRun=true&dryRun=false']) {
        const malformed = await worker.fetch(
          new Request(`https://worker.local/run${badQuery}`, {
            headers: { 'x-deposit-watcher-secret': sharedSecret },
          }),
          env
        );
        expect(malformed.status).toBe(400);
      }
      expect(mockRun).not.toHaveBeenCalled();

      // 3. /run authorized -> invokes real Next.js POST handler
      const runRes = await worker.fetch(
        new Request('https://worker.local/run?dryRun=true', {
          headers: { 'x-deposit-watcher-secret': sharedSecret },
        }),
        env
      );
      expect(runRes.status).toBe(200);
      const runBody = await runRes.json();
      expect(runBody.ok).toBe(true);
      expect(runBody.status).toBe(200);
      expect(runBody.body.solvent).toBe(true);
      expect(mockRun).toHaveBeenCalledWith({ dryRun: true });

      // 4. scheduled() handler -> invokes real Next.js POST handler with dryRun=false
      const pending: Promise<unknown>[] = [];
      await worker.scheduled({}, env, {
        waitUntil(p) {
          pending.push(p);
        },
      });
      await Promise.all(pending);
      expect(mockRun).toHaveBeenLastCalledWith({ dryRun: false });

      // 5. Invalid APP_BASE_URL fails cleanly without throwing uncaught exception
      const badUrlRes = await worker.fetch(
        new Request('https://worker.local/run?dryRun=false', {
          headers: { 'x-deposit-watcher-secret': sharedSecret },
        }),
        { APP_BASE_URL: 'not-a-valid-url', DEPOSIT_WATCHER_SECRET: sharedSecret }
      );
      expect(badUrlRes.status).toBe(502);

      // 6. Verify no secret appeared in worker logs
      const allLogs = [
        ...logSpy.mock.calls.map((c) => c.join(' ')),
        ...errSpy.mock.calls.map((c) => c.join(' ')),
      ].join('\n');
      expect(allLogs).not.toContain(sharedSecret);
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
});

const describeLiveStaging = process.env.RUN_LIVE_STAGING_E2E === '1' ? describe : describe.skip;

describeLiveStaging('LIVE Local Staging E2E: Cloudflare Worker -> HTTP Endpoint -> Local Supabase -> Base Sepolia RPC', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.dontMock('@backend/custodial-usdc/watcher');
    jest.resetModules();
  });

  it('executes full Worker -> HTTP -> Next.js Route -> Local Supabase -> Base Sepolia RPC integration safely', async () => {
    const { execSync } = await import('node:child_process');
    const http = await import('node:http');
    const crypto = await import('node:crypto');

    const raw = execSync('npx supabase status -o json', {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const status = JSON.parse(raw.slice(raw.indexOf('{')));
    const localUrl: string = status.API_URL;
    const localAnon: string = status.ANON_KEY || status.PUBLISHABLE_KEY;
    const localService: string = status.SERVICE_ROLE_KEY || status.SECRET_KEY;

    // Hard safety check: refuse anything other than local Supabase
    expect(localUrl).toMatch(/^http:\/\/(127\.0\.0\.1|localhost):/);

    const ephemeralSecret = `e2e-live-${crypto.randomBytes(16).toString('hex')}`;
    process.env.NEXT_PUBLIC_SUPABASE_URL = localUrl;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = localAnon;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = localAnon;
    process.env.SUPABASE_SERVICE_ROLE_KEY = localService;
    process.env.BASE_SEPOLIA_RPC_URL = 'https://sepolia.base.org';
    process.env.NEXT_PUBLIC_RPC_URL = 'https://sepolia.base.org';
    process.env.NEXT_PUBLIC_CHAIN_ID = '84532';
    process.env.NEXT_PUBLIC_ENABLE_MAINNET = 'false';
    process.env.DEPOSIT_WATCHER_MIN_CONFIRMATIONS = '12';
    process.env.DEPOSIT_WATCHER_MAX_BLOCK_RANGE = '200';
    process.env.DEPOSIT_WATCHER_MAX_WINDOWS_PER_RUN = '5';
    process.env.DEPOSIT_WATCHER_SECRET = ephemeralSecret;
    process.env.DEPOSIT_WATCHER_ENABLED = 'false';

    jest.dontMock('@backend/custodial-usdc/watcher');
    jest.resetModules();
    const { POST } = await import('@/app/api/internal/deposit-watcher/route');
    const worker = (await import('../../../workers/deposit-watcher/src/index')).default;

    // Real TCP HTTP server hosting the real Next.js POST handler
    const server = http.createServer(async (req, res) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const rawBody = Buffer.concat(chunks);
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v === 'string') headers.set(k, v);
          else if (Array.isArray(v)) headers.set(k, v.join(', '));
        }
        const fullUrl = `http://127.0.0.1:${(server.address() as any).port}${req.url || '/'}`;
        const webReq = new Request(fullUrl, {
          method: req.method || 'GET',
          headers,
          body: req.method === 'POST' && rawBody.length > 0 ? rawBody : undefined,
        });
        const webRes = await POST(webReq);
        const outText = await webRes.text();
        res.writeHead(webRes.status, { 'content-type': webRes.headers.get('content-type') || 'application/json' });
        res.end(outText);
      } catch (e) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: e instanceof Error ? e.message : String(e) }));
      }
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as any).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const capturedLogs: string[] = [];
    const logSpy = jest.spyOn(console, 'log').mockImplementation((...args) => capturedLogs.push(args.join(' ')));
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation((...args) => capturedLogs.push(args.join(' ')));
    const errSpy = jest.spyOn(console, 'error').mockImplementation((...args) => capturedLogs.push(args.join(' ')));

    try {
      const workerEnv = { APP_BASE_URL: baseUrl, DEPOSIT_WATCHER_SECRET: ephemeralSecret };

      // 1. Disabled when DEPOSIT_WATCHER_ENABLED=false -> 503 via real Worker -> real HTTP
      const disabledRes = await worker.fetch(
        new Request('https://worker.local/run?dryRun=true', {
          headers: { 'x-deposit-watcher-secret': ephemeralSecret },
        }),
        workerEnv
      );
      expect(disabledRes.status).toBe(503);

      // 2. Enable watcher for live local staging test
      process.env.DEPOSIT_WATCHER_ENABLED = 'true';

      // 3. Unauthorized direct HTTP calls -> 401
      const unauthHttp = await fetch(`${baseUrl}/api/internal/deposit-watcher`, { method: 'POST' });
      expect(unauthHttp.status).toBe(401);

      const malformedHttp = await fetch(`${baseUrl}/api/internal/deposit-watcher`, {
        method: 'POST',
        headers: { authorization: 'Basic invalid' },
      });
      expect(malformedHttp.status).toBe(401);

      // 4. Worker /run?dryRun=true -> real TCP -> real local Supabase -> real Base Sepolia RPC
      const dryRunRes = await worker.fetch(
        new Request('https://worker.local/run?dryRun=true', {
          headers: { 'x-deposit-watcher-secret': ephemeralSecret },
        }),
        workerEnv
      );
      expect(dryRunRes.status).toBe(200);
      const dryRunJson = await dryRunRes.json();
      expect(dryRunJson.ok).toBe(true);
      expect(dryRunJson.body.status).toBe('ok');
      expect(dryRunJson.body.solvent).toBe(true);
      expect(dryRunJson.body.chainId).toBe(84532);
      expect(dryRunJson.body.minConfirmations).toBe(12);
      expect(dryRunJson.body.watchedAddresses).toBe(14);
      expect(dryRunJson.body.preflightReconciliation.isSolvent).toBe(true);
      expect(dryRunJson.body.postRunReconciliation.isSolvent).toBe(true);
      expect(dryRunJson.body.preflightReconciliation.totalLiabilitiesBaseUnits).toBe('1000000');

      // 5. Worker scheduled() handler -> real TCP -> real local Supabase -> real Base Sepolia RPC (dryRun=false)
      const pending: Promise<unknown>[] = [];
      await worker.scheduled({}, workerEnv, {
        waitUntil(p) {
          pending.push(p);
        },
      });
      await Promise.all(pending);

      // Verify [DepositWatcherWorker][OK] was logged and creditedDeposits=0 (no duplicate credit)
      const okWorkerLogs = capturedLogs.filter((l) => l.includes('[DepositWatcherWorker][OK]'));
      expect(okWorkerLogs.length).toBeGreaterThanOrEqual(2);
      const scheduledLog = okWorkerLogs[okWorkerLogs.length - 1];
      expect(scheduledLog).toContain('"solvent":true');
      expect(scheduledLog).toContain('"creditedDeposits":0');
      expect(scheduledLog).toContain('"dryRun":false');
      expect(Number(dryRunJson.body.latestBlock)).toBeGreaterThan(69832808);

      // 6. Verify zero secrets or service keys ever appeared in logs
      const allLogs = capturedLogs.join('\n');
      expect(allLogs).not.toContain(ephemeralSecret);
      expect(allLogs).not.toContain(localService);
    } finally {
      logSpy.mockRestore();
      warnSpy.mockRestore();
      errSpy.mockRestore();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 60000);
});

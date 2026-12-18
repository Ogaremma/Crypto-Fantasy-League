/**
 * @jest-environment node
 */

jest.mock('server-only', () => ({}));
jest.mock('wagmi', () => ({
  createConfig: jest.fn((cfg: unknown) => cfg),
  http: jest.fn((url: string) => ({ url })),
}));
jest.mock('wagmi/chains', () => ({
  baseSepolia: { id: 84532, name: 'Base Sepolia' },
}));

import { verifyAndRecordEscrowLifecycleTx } from '@backend/escrow/service';
import { buildAdminSelectedSettlementPlan } from '@backend/escrow/settlement';
import type { VerifiedEscrowTxReceipt } from '@backend/escrow/client';
import { BASE_SEPOLIA_CHAIN_ID } from '@/lib/custodial-usdc';

const ESCROW_ADDR = '0x1b4B825394FD6C09fbaf5d9282Fca86bD9fBC923' as const;
const WINNER = '0x1111111111111111111111111111111111111111' as const;
const OTHER_WINNER = '0x2222222222222222222222222222222222222222' as const;
const ADMIN_WALLET = '0xC76fc317d0EEC6e9AF8f6e9231517Fa8E42d3C1c' as const;
const TX_HASH = ('0x' + 'b'.repeat(64)) as `0x${string}`;
const COMP_ID = '11111111-2222-4333-8444-555555555555';
const CLAIM_USER = '33333333-4444-4555-8666-777777777777';
const WALLET_USER = '44444444-5555-4666-8777-888888888888';
const ACTOR_USER = '55555555-6666-4777-8888-999999999999';

type Row = Record<string, unknown>;

function builder(result: { data?: unknown; error?: { message: string } | null }): any {
  const self: any = {};
  self.select = () => self;
  self.eq = () => self;
  self.ilike = () => self;
  self.in = () => self;
  self.order = () => self;
  self.limit = () => self;
  self.update = () => self;
  self.upsert = async () => ({ error: null });
  self.maybeSingle = async () => result;
  self.then = (resolve: (_fulfilled: unknown) => unknown) => Promise.resolve({ ...result, count: Array.isArray(result.data) ? result.data.length : null }).then(resolve);
  return self;
}

function receipt(events: VerifiedEscrowTxReceipt['events']): VerifiedEscrowTxReceipt {
  return {
    status: 'confirmed',
    chainId: BASE_SEPOLIA_CHAIN_ID,
    contractAddress: ESCROW_ADDR,
    txHash: TX_HASH,
    blockNumber: 90000000n,
    confirmations: 15,
    events,
  };
}

function prizeEvent(winner: string, amount: bigint, logIndex = 3) {
  return { eventName: 'PrizeClaimed', args: { competitionId: 5n, winner, amount }, logIndex } as any;
}

function makePrizeService(opts: {
  claim?: Row;
  walletUser?: string | null;
  creditError?: { message: string } | null;
  creditData?: unknown;
}) {
  const calls: Array<{ fn: string; args: Row }> = [];
  const claim = opts.claim ?? {
    id: 'claim-1',
    user_id: CLAIM_USER,
    amount_base_units: '10000000',
    status: 'claimable',
    credit_status: 'not_credited',
    claim_tx_hash: null,
  };
  const service = {
    rpc: jest.fn(async (fn: string, args: Row) => {
      calls.push({ fn, args });
      if (fn === 'verify_and_credit_competition_prize') {
        if (opts.creditError) return { data: null, error: opts.creditError };
        return { data: opts.creditData ?? { status: 'credited', journalEntryId: 'journal-1' }, error: null };
      }
      return { data: null, error: null };
    }),
    from: jest.fn((table: string) => {
      if (table === 'competitions') {
        return builder({
          data: {
            id: COMP_ID,
            status: 'completed',
            entry_fee: '10000000',
            current_participants: 2,
            escrow_competition_id: '5',
          },
          error: null,
        });
      }
      if (table === 'competition_prize_claims') {
        return builder({ data: claim, error: null });
      }
      if (table === 'wallet_accounts') {
        return builder({ data: opts.walletUser ? { user_id: opts.walletUser, chain_id: 84532, status: 'ready' } : null, error: null });
      }
      return builder({ data: null, error: null });
    }),
  } as any;
  return { service, calls };
}

describe('verified prize claim crediting', () => {
  it('credits the verified winner atomically via the idempotent RPC', async () => {
    const { service, calls } = makePrizeService({
      claim: {
        id: 'claim-1',
        user_id: CLAIM_USER,
        amount_base_units: '10000000',
        status: 'claimable',
        credit_status: 'not_credited',
        claim_tx_hash: null,
      },
      walletUser: CLAIM_USER,
    });

    const res = await verifyAndRecordEscrowLifecycleTx(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: ACTOR_USER, expectedType: 'prize_claim' },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => receipt([prizeEvent(WINNER, 10_000_000n)]),
        serviceClient: service,
      }
    );

    expect(res.ok).toBe(true);
    const credit = calls.find((c) => c.fn === 'verify_and_credit_competition_prize');
    expect(credit).toBeDefined();
    expect(credit!.args.p_user_id).toBe(CLAIM_USER);
    expect(credit!.args.p_claimed_amount_base_units).toBe('10000000');
    expect(credit!.args.p_log_index).toBe(3);
    expect(credit!.args.p_idempotency_key).toBe(
      `escrow_prize_credit:${BASE_SEPOLIA_CHAIN_ID}:${TX_HASH}:3`
    );
    expect(calls.some((c) => c.fn === 'record_competition_prize_credit_failure')).toBe(false);
  });

  it('is replay-safe: already_credited results still succeed without a second credit', async () => {
    const { service, calls } = makePrizeService({
      walletUser: CLAIM_USER,
      creditData: { status: 'already_credited', journalEntryId: 'journal-existing' },
    });

    const res = await verifyAndRecordEscrowLifecycleTx(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: ACTOR_USER, expectedType: 'prize_claim' },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => receipt([prizeEvent(WINNER, 10_000_000n)]),
        serviceClient: service,
      }
    );

    expect(res.ok).toBe(true);
    expect(calls.filter((c) => c.fn === 'verify_and_credit_competition_prize')).toHaveLength(1);
  });

  it('refuses to credit when the verified winner wallet belongs to a different user', async () => {
    const { service, calls } = makePrizeService({
      claim: {
        id: 'claim-1',
        user_id: CLAIM_USER,
        amount_base_units: '10000000',
        status: 'claimable',
        credit_status: 'not_credited',
        claim_tx_hash: null,
      },
      walletUser: WALLET_USER,
    });

    const res = await verifyAndRecordEscrowLifecycleTx(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: ACTOR_USER, expectedType: 'prize_claim' },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => receipt([prizeEvent(WINNER, 10_000_000n)]),
        serviceClient: service,
      }
    );

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/does not belong/i);
    expect(calls.some((c) => c.fn === 'verify_and_credit_competition_prize')).toBe(false);
  });

  it('rejects an unknown recipient with no custodial wallet', async () => {
    const { service, calls } = makePrizeService({ walletUser: null });
    const res = await verifyAndRecordEscrowLifecycleTx(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: ACTOR_USER, expectedType: 'prize_claim' },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => receipt([prizeEvent(WINNER, 10_000_000n)]),
        serviceClient: service,
      }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/refusing to credit an unknown recipient/i);
    expect(calls.some((c) => c.fn === 'verify_and_credit_competition_prize')).toBe(false);
  });

  it('rejects an overpayment that exceeds the allocated prize', async () => {
    const { service, calls } = makePrizeService({ walletUser: CLAIM_USER });
    const res = await verifyAndRecordEscrowLifecycleTx(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: ACTOR_USER, expectedType: 'prize_claim' },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => receipt([prizeEvent(WINNER, 11_000_000n)]),
        serviceClient: service,
      }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/exceeds allocated competition prize/i);
    expect(calls.some((c) => c.fn === 'verify_and_credit_competition_prize')).toBe(false);
  });

  it('records a retryable failure when the ledger credit fails', async () => {
    const { service, calls } = makePrizeService({
      walletUser: CLAIM_USER,
      creditError: { message: 'ledger unavailable' },
    });
    const res = await verifyAndRecordEscrowLifecycleTx(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: ACTOR_USER, expectedType: 'prize_claim' },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => receipt([prizeEvent(WINNER, 10_000_000n)]),
        serviceClient: service,
      }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/custodial USDC credit failed/i);
    const failure = calls.find((c) => c.fn === 'record_competition_prize_credit_failure');
    expect(failure?.args.p_claim_id).toBe('claim-1');
    expect(failure?.args.p_error).toBe('ledger unavailable');
  });

  it('attributes AdminContributionReclaimed to the original contributor, not the verifying actor', async () => {
    const refundCalls: Array<{ fn: string; args: Row }> = [];
    const service = {
      rpc: jest.fn(async (fn: string, args: Row) => {
        refundCalls.push({ fn, args });
        return { data: 'j-refund', error: null };
      }),
      from: jest.fn((table: string) => {
        if (table === 'competitions') {
          return builder({
            data: {
              id: COMP_ID,
              status: 'cancelled',
              entry_fee: '10000000',
              current_participants: 0,
              escrow_competition_id: '5',
            },
            error: null,
          });
        }
        if (table === 'competition_admin_contributions') {
          return {
            select: (columns: string) =>
              builder(
                columns.includes('admin_user_id')
                  ? { data: { admin_user_id: CLAIM_USER }, error: null }
                  : { data: [], error: null }
              ),
            update: () => builder({ data: null, error: null }),
            upsert: async () => ({ error: null }),
          };
        }
        if (table === 'wallet_accounts') {
          return builder({ data: { user_id: WALLET_USER }, error: null });
        }
        return builder({ data: [], error: null });
      }),
    } as any;

    const res = await verifyAndRecordEscrowLifecycleTx(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: ACTOR_USER, expectedType: 'refund' },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () =>
          receipt([
            {
              eventName: 'AdminContributionReclaimed',
              args: { competitionId: 5n, administrator: ADMIN_WALLET, amount: 20_000_000n },
              logIndex: 1,
            } as any,
          ]),
        serviceClient: service,
      }
    );

    expect(res.ok).toBe(true);
    const refund = refundCalls.find((c) => c.fn === 'refund_usdc_admin_prize_contribution');
    expect(refund?.args.p_admin_user_id).toBe(CLAIM_USER);
    expect(refund?.args.p_admin_user_id).not.toBe(ACTOR_USER);
  });
});

describe('admin-selected settlement plan', () => {
  const baseInput = {
    competitionId: COMP_ID,
    scoringVersion: 'pct_change_v1',
    approvalBatchId: 'batch-1',
    totalParticipantCount: 4,
    participantGrossBaseUnits: 40_000_000n,
    adminContributions: [],
    selected: [
      { userId: 'u1', walletAddress: WINNER, amountBaseUnits: 22_000_000n },
      { userId: 'u2', walletAddress: OTHER_WINNER, amountBaseUnits: 16_000_000n },
    ],
  };

  it('preserves explicit amounts down to one base unit after the combined fee', () => {
    const plan = buildAdminSelectedSettlementPlan({
      ...baseInput,
      selected: [{ ...baseInput.selected[0], amountBaseUnits: 32_000_001n },
        { ...baseInput.selected[1], amountBaseUnits: 24_999_999n }],
      adminContributions: [
        {
          amountUsdcBaseUnits: 20_000_000n,
          adminWalletAddress: ADMIN_WALLET,
          txHash: TX_HASH,
          chainId: BASE_SEPOLIA_CHAIN_ID,
          verificationStatus: 'verified_onchain',
        },
      ],
    });
    expect(plan.platformFeeBaseUnits).toBe(3_000_000n);
    expect(plan.totalDistributableBaseUnits).toBe(57_000_000n);
    expect(plan.baseWinnerCap).toBe(2);
    expect(plan.amounts).toEqual([32_000_001n, 24_999_999n]);
    expect(plan.amounts.reduce((sum, a) => sum + a, 0n)).toBe(plan.totalDistributableBaseUnits);
    expect(plan.idempotencyKey).toBe(`escrow_settle:${COMP_ID}:${plan.resultHash}`);
  });

  it('preserves the ten-player example and rejects its 5 USDC shortfall without scaling', () => {
    const entry = 10_000_000n;
    const gross = 10n * entry;
    const payouts = [28_000_000n, 24_000_000n, 20_000_000n, 15_000_000n, 13_000_000n];
    expect(payouts[4] - entry).toBe(3_000_000n);
    expect(payouts.reduce((a, b) => a + b, 0n)).toBe(gross);
    expect(gross - gross * 500n / 10_000n).toBe(95_000_000n);
    expect(() => buildAdminSelectedSettlementPlan({ ...baseInput, totalParticipantCount: 10,
      participantGrossBaseUnits: gross, selected: payouts.map((amountBaseUnits, i) => ({
        userId: `u${i}`, walletAddress: `0x${String(i + 1).repeat(40)}` as const, amountBaseUnits,
      })) })).toThrow(/95000000 USDC base units/);
  });

  it.each([[19_000_000n,19_000_000n],[18_000_000n,20_000_000n],[22_000_000n,15_999_999n]])(
    'rejects equal, reversed or unreconciled amounts %s and %s', (first, second) => {
      expect(() => buildAdminSelectedSettlementPlan({ ...baseInput, selected: [
        { ...baseInput.selected[0], amountBaseUnits: first }, { ...baseInput.selected[1], amountBaseUnits: second },
      ] })).toThrow(/strictly decreasing|exactly match/);
    });

  it('is deterministic and changes when the approval batch changes', () => {
    const a = buildAdminSelectedSettlementPlan(baseInput);
    const b = buildAdminSelectedSettlementPlan(baseInput);
    const c = buildAdminSelectedSettlementPlan({ ...baseInput, approvalBatchId: 'batch-2' });
    expect(a.resultHash).toBe(b.resultHash);
    expect(a.resultHash).not.toBe(c.resultHash);
  });

  it('rejects selections above the top-50% cap, duplicates, or zero participants', () => {
    expect(() =>
      buildAdminSelectedSettlementPlan({
        ...baseInput,
        totalParticipantCount: 2,
      })
    ).toThrow(/top-50% payout cap/i);

    expect(() =>
      buildAdminSelectedSettlementPlan({
        ...baseInput,
        selected: [
          baseInput.selected[0],
          { ...baseInput.selected[1], userId: 'u1' },
        ],
      })
    ).toThrow(/unique users/i);

    expect(() =>
      buildAdminSelectedSettlementPlan({ ...baseInput, totalParticipantCount: 0 })
    ).toThrow(/confirmed participants/i);
  });
});

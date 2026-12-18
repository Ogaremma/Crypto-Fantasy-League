/** @jest-environment node */

import { createAdminChainTxIntent, requeueRetryableAdminTxIntent } from '@backend/signing/control-plane';
import { planIntentTx } from '@backend/signing/worker/tx-planner';

jest.mock('@backend/signing/intent-store', () => {
  const actual = jest.requireActual('@backend/signing/intent-store');
  return {
    ...actual,
    getIntentByIdempotency: jest.fn(async () => null),
    createIntentRecord: jest.fn(async (intent: any, options?: any) => ({
      id: 'intent-1',
      idempotency_key: intent.idempotencyKey,
      kind: intent.kind,
      status: 'pending',
      chain_id: intent.chainId,
      signer_ref_kind: intent.signerRef.kind,
      signer_role: intent.signerRef.role ?? null,
      signer_user_id: intent.signerRef.userId ?? null,
      signer_wallet_account_id: intent.signerRef.walletAccountId ?? null,
      signer_address: intent.signerRef.expectedAddress ?? null,
      requested_by_user_id: intent.requestedBy.userId ?? null,
      requested_by_role: intent.requestedBy.role,
      to_address: intent.to,
      token_address: intent.tokenAddress ?? null,
      expected_contract_address: intent.expectedContractAddress ?? null,
      function_name: intent.functionName ?? null,
      args_json: intent.args ?? [],
      value_wei: intent.valueWei ?? '0',
      amount_base_units: intent.amountBaseUnits?.toString() ?? null,
      confirmations_required: options?.confirmationsRequired ?? 12,
      observed_confirmations: 0,
      payload_hash: '0x' + '11'.repeat(32),
      tx_hash: null,
      receipt_status: null,
      last_error_code: null,
      last_error_safe: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })),
    requeueRetryableIntentRecord: jest.fn(async ({ intentId }: any) => ({
      ok: true,
      intent: {
        id: intentId,
        idempotency_key: 'escrow_cancel_competition:test',
        kind: 'escrow_cancel_competition',
        status: 'pending',
        tx_hash: null,
      },
    })),
  };
});

const {
  getIntentByIdempotency,
  createIntentRecord,
  requeueRetryableIntentRecord,
} = jest.requireMock('@backend/signing/intent-store');

const ACTOR = '11111111-1111-4111-8111-111111111111';
const COMP = '22222222-2222-4222-8222-222222222222';
const INTENT_ID = '33333333-3333-4333-8333-333333333333';
const ESCROW = '0x1111111111111111111111111111111111111111';
const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

function setLocalEnv(overrides: Record<string, string | undefined> = {}) {
  (process.env as any).NODE_ENV = 'test';
  process.env.APP_ENV = 'local';
  delete process.env.VERCEL;
  delete process.env.VERCEL_ENV;
  process.env.SIGNING_CONTROL_PLANE_ALLOW_LOCAL = 'true';
  process.env.SIGNING_WORKER_CHAIN_ID = '31337';
  process.env.SIGNING_WORKER_ESCROW_ADDRESS = ESCROW;
  process.env.SIGNING_WORKER_USDC_ADDRESS = USDC;
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}

describe('Phase 4 admin control-plane tx intent creation (local-only)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    setLocalEnv();
  });

  test('creates local Anvil settlement intent with deterministic idempotency, forwards local policyContext, and encodes cleanly', async () => {
    const input = {
      kind: 'escrow_settle_competition' as const,
      requestedBy: { userId: ACTOR, role: 'super_admin' as const },
      competitionId: COMP,
      escrowCompetitionId: '7',
      winners: ['0x2222222222222222222222222222222222222222'],
      winnerAmountsBaseUnits: ['950000'],
      cutoffTieCount: 0,
      resultHash: '0x' + 'ab'.repeat(32),
    };
    const a = await createAdminChainTxIntent(input);
    const b = await createAdminChainTxIntent(input);
    expect(a.ok).toBe(true);
    expect(a.created).toBe(true);
    expect(b.ok).toBe(true);
    expect(createIntentRecord).toHaveBeenCalledTimes(2);
    const [intent, opts] = (createIntentRecord as jest.Mock).mock.calls[0];
    expect(intent.chainId).toBe(31337);
    expect(intent.to.toLowerCase()).toBe(ESCROW.toLowerCase());
    expect(intent.functionName).toBe('settleCompetition');
    expect(intent.args[0]).toBe('7');
    expect(intent.idempotencyKey).toBe((createIntentRecord as jest.Mock).mock.calls[1][0].idempotencyKey);
    expect(opts).toMatchObject({
      confirmationsRequired: 12,
      policyContext: {
        expectedChainId: 31337,
        allowedChainIds: [31337],
        allowLocalWorker: true,
      },
    });
    const planned = planIntentTx(intent);
    expect(planned.to.toLowerCase()).toBe(ESCROW.toLowerCase());
    expect(planned.data).toMatch(/^0x[a-f0-9]+$/i);
    expect(planned.value).toBe(0n);
  });

  test('all 5 supported admin intent kinds (including fixed & flexible create) pass policy and planIntentTx', async () => {
    const cases = [
      {
        kind: 'escrow_create_competition' as const,
        requestedBy: { userId: ACTOR, role: 'admin' as const },
        competitionId: COMP,
        competitionName: 'Weekly Fixed',
        frequency: 1,
        entryFeeBaseUnits: '1000000',
        maxParticipants: 100,
        registrationOpensAt: '2026-12-12T10:00:00.000Z',
        registrationClosesAt: '2026-12-12T11:00:00.000Z',
        competitionStartsAt: '2026-12-12T12:00:00.000Z',
        competitionEndsAt: '2026-12-19T12:00:00.000Z',
      },
      {
        kind: 'escrow_create_competition' as const,
        requestedBy: { userId: ACTOR, role: 'admin' as const },
        competitionId: COMP,
        competitionName: 'Weekly Flexible',
        frequency: 1,
        minEntryStakeBaseUnits: '1000000',
        maxEntryStakeBaseUnits: '5000000',
        maxParticipants: 100,
        registrationOpensAt: '2026-12-12T10:00:00.000Z',
        registrationClosesAt: '2026-12-12T11:00:00.000Z',
        competitionStartsAt: '2026-12-12T12:00:00.000Z',
        competitionEndsAt: '2026-12-19T12:00:00.000Z',
      },
      {
        kind: 'escrow_fund_prize_pool' as const,
        requestedBy: { userId: ACTOR, role: 'admin' as const },
        competitionId: COMP,
        escrowCompetitionId: '3',
        amountBaseUnits: '5000000',
      },
      {
        kind: 'escrow_cancel_competition' as const,
        requestedBy: { userId: ACTOR, role: 'admin' as const },
        competitionId: COMP,
        escrowCompetitionId: '3',
      },
      {
        kind: 'escrow_claim_platform_fee' as const,
        requestedBy: { userId: ACTOR, role: 'admin' as const },
        competitionId: COMP,
        escrowCompetitionId: '3',
      },
    ];

    for (const input of cases) {
      (createIntentRecord as jest.Mock).mockClear();
      const res = await createAdminChainTxIntent(input);
      expect(res.ok).toBe(true);
      expect(res.created).toBe(true);
      const intent = (createIntentRecord as jest.Mock).mock.calls[0][0];
      const planned = planIntentTx(intent);
      expect(planned.to.toLowerCase()).toBe(ESCROW.toLowerCase());
      expect(planned.data.startsWith('0x')).toBe(true);
      expect(planned.data.length).toBeGreaterThan(10);
    }
  });

  test('rejects real-network chain config (Base Sepolia/Mainnet) and production/staging/Vercel fail-closed', async () => {
    for (const envPatch of [
      { SIGNING_WORKER_CHAIN_ID: '84532' },
      { SIGNING_WORKER_CHAIN_ID: '8453' },
      { NODE_ENV: 'production' },
      { APP_ENV: 'staging' },
      { VERCEL: '1' },
    ]) {
      setLocalEnv(envPatch);
      const res = await createAdminChainTxIntent({
        kind: 'escrow_cancel_competition',
        requestedBy: { userId: ACTOR, role: 'admin' },
        competitionId: COMP,
        escrowCompetitionId: '1',
      } as any);
      expect(res.ok).toBe(false);
      expect(createIntentRecord).not.toHaveBeenCalled();
    }
  });

  test('rejects missing local control-plane opt-in', async () => {
    setLocalEnv({ SIGNING_CONTROL_PLANE_ALLOW_LOCAL: 'false' });
    const res = await createAdminChainTxIntent({
      kind: 'escrow_claim_platform_fee',
      requestedBy: { userId: ACTOR, role: 'admin' },
      competitionId: COMP,
      escrowCompetitionId: '1',
    } as any);
    expect(res.ok).toBe(false);
    expect(String(res.error)).toMatch(/SIGNING_CONTROL_PLANE_ALLOW_LOCAL/);
  });

  test('rejects invalid funding amounts, invalid schedules, and invalid settlement plans', async () => {
    const badFund = await createAdminChainTxIntent({
      kind: 'escrow_fund_prize_pool',
      requestedBy: { userId: ACTOR, role: 'admin' },
      competitionId: COMP,
      escrowCompetitionId: '2',
      amountBaseUnits: '0',
    } as any);
    expect(badFund.ok).toBe(false);

    const badSettle = await createAdminChainTxIntent({
      kind: 'escrow_settle_competition',
      requestedBy: { userId: ACTOR, role: 'super_admin' },
      competitionId: COMP,
      escrowCompetitionId: '2',
      winners: ['0x2222222222222222222222222222222222222222'],
      winnerAmountsBaseUnits: ['0'],
      cutoffTieCount: 0,
      resultHash: '0x' + '00'.repeat(32),
    } as any);
    expect(badSettle.ok).toBe(false);

    const badSchedule = await createAdminChainTxIntent({
      kind: 'escrow_create_competition',
      requestedBy: { userId: ACTOR, role: 'admin' },
      competitionId: COMP,
      competitionName: 'Bad Schedule',
      frequency: 1,
      entryFeeBaseUnits: '0',
      maxParticipants: 10,
      registrationOpensAt: '2026-12-19T12:00:00.000Z',
      registrationClosesAt: '2026-12-12T11:00:00.000Z',
      competitionStartsAt: '2026-12-12T12:00:00.000Z',
      competitionEndsAt: '2026-12-19T12:00:00.000Z',
    });
    expect(badSchedule.ok).toBe(false);
  });

  test('duplicate intent is reused when existing row found (idempotent)', async () => {
    (getIntentByIdempotency as jest.Mock).mockResolvedValueOnce({ id: 'existing', idempotency_key: 'k', status: 'pending' });
    const res = await createAdminChainTxIntent({
      kind: 'escrow_cancel_competition',
      requestedBy: { userId: ACTOR, role: 'admin' },
      competitionId: COMP,
      escrowCompetitionId: '9',
    } as any);
    expect(res.ok).toBe(true);
    expect(res.created).toBe(false);
    expect(res.intent?.id).toBe('existing');
    expect(createIntentRecord).not.toHaveBeenCalled();
  });

  test('enforces role boundaries: rejects user/moderator and rejects regular admin for settlement', async () => {
    const userRes = await createAdminChainTxIntent({
      kind: 'escrow_cancel_competition',
      requestedBy: { userId: ACTOR, role: 'user' as any },
      competitionId: COMP,
      escrowCompetitionId: '9',
    } as any);
    expect(userRes.ok).toBe(false);

    const modRes = await createAdminChainTxIntent({
      kind: 'escrow_cancel_competition',
      requestedBy: { userId: ACTOR, role: 'moderator' as any },
      competitionId: COMP,
      escrowCompetitionId: '9',
    } as any);
    expect(modRes.ok).toBe(false);

    const adminSettle = await createAdminChainTxIntent({
      kind: 'escrow_settle_competition',
      requestedBy: { userId: ACTOR, role: 'admin' },
      competitionId: COMP,
      escrowCompetitionId: '7',
      winners: ['0x2222222222222222222222222222222222222222'],
      winnerAmountsBaseUnits: ['950000'],
      cutoffTieCount: 0,
      resultHash: '0x' + 'ab'.repeat(32),
    });
    expect(adminSettle.ok).toBe(false);
    expect(adminSettle.code).toBe('UNAUTHORIZED_ROLE');
    expect(createIntentRecord).not.toHaveBeenCalled();
  });

  test('rejects user-signed/refund kinds as non-admin control-plane operations', async () => {
    for (const kind of ['escrow_refund_entry', 'escrow_claim_prize', 'escrow_enter_competition', 'erc20_approve', 'usdc_transfer'] as const) {
      const res = await createAdminChainTxIntent({
        kind,
        requestedBy: { userId: ACTOR, role: 'admin' },
        competitionId: COMP,
        escrowCompetitionId: '9',
      } as any);
      expect(res.ok).toBe(false);
      expect(String(res.error)).toMatch(/not an admin control-plane operation|user/i);
      expect(createIntentRecord).not.toHaveBeenCalled();
    }
  });

  test('requeueRetryableAdminTxIntent enforces local-only guard, role, UUID, and delegates safely', async () => {
    const okRes = await requeueRetryableAdminTxIntent({
      intentId: INTENT_ID,
      requestedBy: { userId: ACTOR, role: 'admin' },
    });
    expect(okRes.ok).toBe(true);
    expect(okRes.intent?.status).toBe('pending');
    expect(requeueRetryableIntentRecord).toHaveBeenCalledWith({
      intentId: INTENT_ID,
      actorUserId: ACTOR,
      actorRole: 'admin',
    });

    (requeueRetryableIntentRecord as jest.Mock).mockResolvedValueOnce({
      ok: false,
      code: 'TX_HASH_PRESENT',
      error: 'Cannot requeue an intent that already has a transaction hash',
    });
    const hashedRes = await requeueRetryableAdminTxIntent({
      intentId: INTENT_ID,
      requestedBy: { userId: ACTOR, role: 'admin' },
    });
    expect(hashedRes.ok).toBe(false);
    expect(hashedRes.code).toBe('TX_HASH_PRESENT');

    setLocalEnv({ SIGNING_WORKER_CHAIN_ID: '84532' });
    const badChain = await requeueRetryableAdminTxIntent({
      intentId: INTENT_ID,
      requestedBy: { userId: ACTOR, role: 'admin' },
    });
    expect(badChain.ok).toBe(false);

    setLocalEnv();
    const badRole = await requeueRetryableAdminTxIntent({
      intentId: INTENT_ID,
      requestedBy: { userId: ACTOR, role: 'user' as any },
    });
    expect(badRole.ok).toBe(false);
    expect(badRole.code).toBe('UNAUTHORIZED_ROLE');
  });
});

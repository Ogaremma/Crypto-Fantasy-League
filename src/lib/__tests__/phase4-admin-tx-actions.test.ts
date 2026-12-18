/** @jest-environment node */

const redirectMock = jest.fn((url: string) => {
  const err = new Error(`NEXT_REDIRECT:${url}`);
  (err as any).redirectUrl = url;
  throw err;
});
const revalidatePathMock = jest.fn();

jest.mock('next/navigation', () => ({
  redirect: (url: string) => redirectMock(url),
}));
jest.mock('next/cache', () => ({
  revalidatePath: (p: string) => revalidatePathMock(p),
}));

const requireAdminProfileMock = jest.fn();
jest.mock('@backend/auth/guards', () => ({
  requireAdminProfile: () => requireAdminProfileMock(),
}));

const getSupabaseServiceClientMock = jest.fn();
jest.mock('@backend/supabase/server', () => ({
  getSupabaseServiceClient: () => getSupabaseServiceClientMock(),
}));

const createAdminChainTxIntentMock = jest.fn();
const requeueRetryableAdminTxIntentMock = jest.fn();
jest.mock('@backend/signing/control-plane', () => ({
  createAdminChainTxIntent: (...args: any[]) => createAdminChainTxIntentMock(...args),
  requeueRetryableAdminTxIntent: (...args: any[]) => requeueRetryableAdminTxIntentMock(...args),
}));

const prepareEscrowSettlementMock = jest.fn();
jest.mock('@backend/escrow/service', () => ({
  prepareEscrowSettlementForCompetition: (...args: any[]) => prepareEscrowSettlementMock(...args),
}));

import {
  createCancelCompetitionIntentAction,
  createClaimPlatformFeeIntentAction,
  createEscrowCompetitionIntentAction,
  createFundPrizePoolIntentAction,
  createSettleCompetitionIntentAction,
  requeueRetryableTxIntentAction,
} from '@backend/admin/tx-intent-actions';

const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
const COMP_ID = '22222222-2222-4222-8222-222222222222';
const INTENT_ID = '33333333-3333-4333-8333-333333333333';

function fd(entries: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(entries)) f.set(k, v);
  return f;
}

async function expectRedirect(fn: () => Promise<void>): Promise<string> {
  try {
    await fn();
    throw new Error('Expected redirect');
  } catch (e: any) {
    if (typeof e?.redirectUrl === 'string') return e.redirectUrl;
    throw e;
  }
}

function mockService(tableMap: Record<string, any>) {
  getSupabaseServiceClientMock.mockReturnValue({
    from: (table: string) => {
      if (table === 'admin_audit_logs') {
        return { insert: jest.fn(async () => ({ error: null })) };
      }
      const cfg = tableMap[table] ?? {};
      const chain: any = {
        select: jest.fn(() => chain),
        eq: jest.fn(() => chain),
        maybeSingle: jest.fn(async () => ({ data: cfg.maybeSingle ?? null, error: cfg.error ?? null })),
        then: (resolve: any) => resolve({ count: cfg.count ?? 0, data: cfg.data ?? null, error: cfg.error ?? null }),
      };
      return chain;
    },
  });
}

describe('Phase 4 admin server actions (auth, role, settlement approval, cancel, fee, requeue)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('blocks moderator on financial tx-intent actions', async () => {
    requireAdminProfileMock.mockResolvedValue({ profile: { id: ACTOR_ID, role: 'moderator' } });
    const url = await expectRedirect(() =>
      createFundPrizePoolIntentAction(fd({ competitionId: COMP_ID, amountBaseUnits: '1000000' }))
    );
    expect(url).toContain('tone=error');
    expect(createAdminChainTxIntentMock).not.toHaveBeenCalled();
  });

  test('settlement intent requires super_admin (blocks regular admin)', async () => {
    requireAdminProfileMock.mockResolvedValue({ profile: { id: ACTOR_ID, role: 'admin' } });
    const url = await expectRedirect(() =>
      createSettleCompetitionIntentAction(fd({ competitionId: COMP_ID }))
    );
    expect(decodeURIComponent(url)).toMatch(/Super admin privileges are required/i);
    expect(createAdminChainTxIntentMock).not.toHaveBeenCalled();
  });

  test('settlement intent blocks admin_selected competition without approved winners', async () => {
    requireAdminProfileMock.mockResolvedValue({ profile: { id: ACTOR_ID, role: 'super_admin' } });
    mockService({
      competitions: {
        maybeSingle: {
          id: COMP_ID,
          escrow_competition_id: 5,
          status: 'completed',
          winner_selection_mode: 'admin_selected',
        },
      },
      competition_winner_approvals: { count: 0 },
    });
    const url = await expectRedirect(() =>
      createSettleCompetitionIntentAction(fd({ competitionId: COMP_ID }))
    );
    expect(decodeURIComponent(url)).toMatch(/winners must be approved/i);
    expect(prepareEscrowSettlementMock).not.toHaveBeenCalled();
    expect(createAdminChainTxIntentMock).not.toHaveBeenCalled();
  });

  test('settlement intent succeeds for super_admin with approved winners and deterministic plan', async () => {
    requireAdminProfileMock.mockResolvedValue({ profile: { id: ACTOR_ID, role: 'super_admin' } });
    mockService({
      competitions: {
        maybeSingle: {
          id: COMP_ID,
          escrow_competition_id: 5,
          status: 'completed',
          winner_selection_mode: 'admin_selected',
        },
      },
      competition_winner_approvals: { count: 1 },
    });
    prepareEscrowSettlementMock.mockResolvedValue({
      ok: true,
      escrowCompetitionId: 5n,
      plan: {
        winners: ['0x2222222222222222222222222222222222222222'],
        amounts: [950000n],
        cutoffTieCount: 0,
        resultHash: '0x' + 'cd'.repeat(32),
        totalDistributableBaseUnits: 950000n,
      },
    });
    createAdminChainTxIntentMock.mockResolvedValue({
      ok: true,
      created: true,
      intent: { id: INTENT_ID, status: 'pending', idempotency_key: 'escrow_settle_competition:5' },
    });

    const url = await expectRedirect(() =>
      createSettleCompetitionIntentAction(fd({ competitionId: COMP_ID }))
    );
    expect(url).toContain('/admin/tx-intents');
    expect(url).toContain('tone=success');
    expect(createAdminChainTxIntentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'escrow_settle_competition',
        escrowCompetitionId: '5',
        resultHash: '0x' + 'cd'.repeat(32),
      })
    );
  });

  test('cancel intent requires CANCEL confirmation and rejects already settled competitions', async () => {
    requireAdminProfileMock.mockResolvedValue({ profile: { id: ACTOR_ID, role: 'admin' } });
    const badConfirm = await expectRedirect(() =>
      createCancelCompetitionIntentAction(fd({ competitionId: COMP_ID, confirmation: 'no' }))
    );
    expect(decodeURIComponent(badConfirm)).toMatch(/Type CANCEL/i);

    mockService({
      competitions: {
        maybeSingle: { id: COMP_ID, escrow_competition_id: 4, status: 'settled', is_settled: true },
      },
    });
    const settledUrl = await expectRedirect(() =>
      createCancelCompetitionIntentAction(fd({ competitionId: COMP_ID, confirmation: 'CANCEL' }))
    );
    expect(decodeURIComponent(settledUrl)).toMatch(/Settled competitions cannot be cancelled/i);
    expect(createAdminChainTxIntentMock).not.toHaveBeenCalled();
  });

  test('fee-claim intent rejects unsettled competitions', async () => {
    requireAdminProfileMock.mockResolvedValue({ profile: { id: ACTOR_ID, role: 'admin' } });
    mockService({
      competitions: { maybeSingle: { id: COMP_ID, escrow_competition_id: 4, status: 'completed' } },
    });
    const url = await expectRedirect(() =>
      createClaimPlatformFeeIntentAction(fd({ competitionId: COMP_ID }))
    );
    expect(decodeURIComponent(url)).toMatch(/after verified settlement/i);
    expect(createAdminChainTxIntentMock).not.toHaveBeenCalled();
  });

  test('requeueRetryableTxIntentAction enforces financial admin role, UUID, and safe control-plane delegation', async () => {
    requireAdminProfileMock.mockResolvedValue({ profile: { id: ACTOR_ID, role: 'moderator' } });
    const modUrl = await expectRedirect(() =>
      requeueRetryableTxIntentAction(fd({ intentId: INTENT_ID }))
    );
    expect(modUrl).toContain('tone=error');
    expect(requeueRetryableAdminTxIntentMock).not.toHaveBeenCalled();

    requireAdminProfileMock.mockResolvedValue({ profile: { id: ACTOR_ID, role: 'admin' } });
    requeueRetryableAdminTxIntentMock.mockResolvedValue({
      ok: true,
      intent: { id: INTENT_ID, idempotency_key: 'k', status: 'pending' },
    });
    const okUrl = await expectRedirect(() =>
      requeueRetryableTxIntentAction(fd({ intentId: INTENT_ID }))
    );
    expect(okUrl).toContain('/admin/tx-intents');
    expect(okUrl).toContain('tone=success');
    expect(requeueRetryableAdminTxIntentMock).toHaveBeenCalledWith({
      intentId: INTENT_ID,
      requestedBy: { userId: ACTOR_ID, role: 'admin' },
    });
  });

  test('createEscrowCompetitionIntentAction converts decimal min/max stake (NUMERIC(12,6)) to base units', async () => {
    requireAdminProfileMock.mockResolvedValue({ profile: { id: ACTOR_ID, role: 'admin' } });
    mockService({
      competitions: {
        maybeSingle: {
          id: COMP_ID,
          name: 'Flexible Cup',
          frequency: 'weekly',
          entry_fee: '1500000',
          min_entry_stake: '1.500000',
          max_entry_stake: '5.000000',
          max_participants: 64,
          registration_opens_at: '2026-12-12T10:00:00.000Z',
          registration_closes_at: '2026-12-12T11:00:00.000Z',
          competition_starts_at: '2026-12-12T12:00:00.000Z',
          competition_ends_at: '2026-12-19T12:00:00.000Z',
          escrow_competition_id: null,
        },
      },
    });
    createAdminChainTxIntentMock.mockResolvedValue({
      ok: true,
      created: true,
      intent: { id: INTENT_ID, status: 'pending', idempotency_key: 'escrow_create_competition:flex' },
    });
    const url = await expectRedirect(() =>
      createEscrowCompetitionIntentAction(fd({ competitionId: COMP_ID }))
    );
    expect(url).toContain('/admin/tx-intents');
    expect(url).toContain('tone=success');
    expect(createAdminChainTxIntentMock).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'escrow_create_competition',
        entryFeeBaseUnits: '1500000',
        minEntryStakeBaseUnits: '1500000',
        maxEntryStakeBaseUnits: '5000000',
      })
    );
  });
});

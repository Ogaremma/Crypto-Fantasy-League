/** @jest-environment node */

jest.mock('@backend/supabase/server', () => ({
  getSupabaseServiceClient: jest.fn(),
}));

const ESCROW = '0x9999999999999999999999999999999999999999';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

function loadModules() {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  process.env.NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS = ESCROW;
  process.env.COMPETITION_ESCROW_ADDRESS = ESCROW;
  process.env.NEXT_PUBLIC_CHAIN_ID = '84532';
  process.env.NEXT_PUBLIC_USDC_ADDRESS = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
  process.env.NEXT_PUBLIC_DEMO_MODE = 'false';
  process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';

  let mod: any;
  jest.isolateModules(() => {
      const adapter = require('@backend/signing/adapter');
      const store = require('@backend/signing/intent-store');
      const policy = require('@backend/signing/policy');
    mod = { ...adapter, ...store, ...policy };
  });
  return mod;
}

function baseIntent(overrides: any = {}) {
  return {
    idempotencyKey: 'intent:usdc-transfer:1',
    kind: 'usdc_transfer',
    chainId: 84532,
    signerRef: { kind: 'platform_treasury' },
    to: '0x1111111111111111111111111111111111111111',
    tokenAddress: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    expectedContractAddress: '0x1111111111111111111111111111111111111111',
    functionName: 'transfer',
    args: ['0x1111111111111111111111111111111111111111', '1000000'],
    amountBaseUnits: 1000000n,
    requestedBy: { userId: USER, role: 'admin' },
    ...overrides,
  };
}

function mockServiceWithStore() {
  const { getSupabaseServiceClient } = require('@backend/supabase/server');
  const store = new Map<string, any>();
  const from = jest.fn((table: string) => {
    if (table === 'chain_tx_intents') {
      return {
        select: () => ({
          eq: (_k: string, v: string) => ({
            maybeSingle: async () => ({ data: store.get(v) ?? null, error: null }),
          }),
        }),
        insert: (row: any) => ({
          select: () => ({
            single: async () => {
              if (store.has(row.idempotency_key)) {
                return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
              }
              const created = {
                id: `id-${store.size + 1}`,
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                tx_hash: null,
                receipt_status: null,
                last_error_code: null,
                last_error_safe: null,
                ...row,
              };
              store.set(row.idempotency_key, created);
              return { data: created, error: null };
            },
          }),
        }),
      };
    }
    if (table === 'chain_tx_intent_events') return { insert: async () => ({ error: null }) };
    throw new Error(`unexpected table ${table}`);
  });
  (getSupabaseServiceClient as jest.Mock).mockReturnValue({ from });
  return { store, from };
}

describe('Phase 2 signing relayer scaffolding (fail-closed)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('fail-closed signing: refuses signing/broadcasting even for valid intents', async () => {
    mockServiceWithStore();
    const { FailClosedRelayerSigner, getIsolatedRelayerSigner } = loadModules();
    const signer = new FailClosedRelayerSigner();
    const health = await signer.healthCheck();
    expect(health.ready).toBe(false);
    expect(health.mode).toBe('fail_closed');
    expect(health.chainId).toBe(84532);

    const res = await signer.submitTx(baseIntent());
    expect(res.accepted).toBe(false);
    expect(res.broadcasted).toBe(false);
    expect(res.status).toBe('not_configured');
    expect(res.txHash).toBeNull();
    expect(res.errorCode).toBe('SIGNING_DISABLED');
    expect(getIsolatedRelayerSigner().mode).toBe('fail_closed');
  });

  it('invalid chain and contract rejection', () => {
    const { validateRelayerTxIntent } = loadModules();
    expect(validateRelayerTxIntent(baseIntent({ chainId: 8453 })).code).toBe('INVALID_CHAIN');
    const wrongContract = {
      idempotencyKey: 'intent:escrow:settle:1',
      kind: 'escrow_settle_competition',
      chainId: 84532,
      signerRef: { kind: 'platform_escrow_admin', role: 'SETTLER_ROLE' },
      to: '0x1111111111111111111111111111111111111111',
      expectedContractAddress: '0x1111111111111111111111111111111111111111',
      functionName: 'settleCompetition',
      args: [],
      requestedBy: { userId: USER, role: 'super_admin' },
    };
    expect(validateRelayerTxIntent(wrongContract).code).toBe('INVALID_CONTRACT');
    expect(validateRelayerTxIntent({ ...wrongContract, to: ESCROW, expectedContractAddress: ESCROW }).allowed).toBe(true);
  });

  it('invalid token rejection', () => {
    const { validateRelayerTxIntent } = loadModules();
    expect(validateRelayerTxIntent(baseIntent({ tokenAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' })).code).toBe('INVALID_TOKEN');
    expect(validateRelayerTxIntent(baseIntent({ to: '0x0000000000000000000000000000000000000000' })).code).toBe('INVALID_TO_ADDRESS');
  });

  it('spending limit enforcement', () => {
    const { validateRelayerTxIntent } = loadModules();
    expect(validateRelayerTxIntent(baseIntent({ amountBaseUnits: 2000000000n })).code).toBe('SPENDING_LIMIT_EXCEEDED');
  });

  it('unauthorized signer requests are rejected', () => {
    const { validateRelayerTxIntent } = loadModules();
    expect(validateRelayerTxIntent(baseIntent({ requestedBy: { userId: USER, role: 'user' } })).code).toBe('UNAUTHORIZED_ROLE');
    expect(
      validateRelayerTxIntent({
        idempotencyKey: 'intent:entry:1',
        kind: 'escrow_enter_competition',
        chainId: 84532,
        signerRef: { kind: 'user_participant', userId: OTHER, expectedAddress: '0x1111111111111111111111111111111111111111' },
        to: ESCROW,
        expectedContractAddress: ESCROW,
        functionName: 'enterCompetitionWithStake',
        args: [1n, 2n, 1000000n],
        amountBaseUnits: 1000000n,
        requestedBy: { userId: USER, role: 'user' },
      }).code
    ).toBe('SIGNER_MISMATCH');
    expect(
      validateRelayerTxIntent({
        idempotencyKey: 'intent:settle:bad',
        kind: 'escrow_settle_competition',
        chainId: 84532,
        signerRef: { kind: 'platform_escrow_admin', role: 'COMPETITION_ADMIN_ROLE' },
        to: ESCROW,
        expectedContractAddress: ESCROW,
        functionName: 'settleCompetition',
        args: [],
        requestedBy: { userId: USER, role: 'admin' },
      }).code
    ).toBe('UNAUTHORIZED_ROLE');
  });

  it('duplicate intent prevention and idempotency (same key returns same record; race returns existing)', async () => {
    const { store } = mockServiceWithStore();
    const { createIntentRecord } = loadModules();
    const intent = {
      idempotencyKey: 'intent:escrow:create:comp-1',
      kind: 'escrow_create_competition',
      chainId: 84532,
      signerRef: { kind: 'platform_escrow_admin', role: 'COMPETITION_ADMIN_ROLE' },
      to: ESCROW,
      expectedContractAddress: ESCROW,
      functionName: 'createCompetition',
      args: ['Weekly', 0, 0n, 100n],
      requestedBy: { userId: USER, role: 'admin' },
    };

    const first = await createIntentRecord(intent);
    const second = await createIntentRecord(intent);
    expect(first.id).toBe(second.id);
    expect(second.idempotency_key).toBe('intent:escrow:create:comp-1');
    expect(store.size).toBe(1);
    expect(first.status).toBe('pending');

    // race: insert sees unique violation, read returns existing
      const { getSupabaseServiceClient } = require('@backend/supabase/server');
    (getSupabaseServiceClient as jest.Mock).mockReturnValue({
      from: (table: string) => {
        if (table === 'chain_tx_intents') {
          return {
            select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: first, error: null }) }) }),
            insert: () => ({ select: () => ({ single: async () => ({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }) }) }),
          };
        }
        return { insert: async () => ({ error: null }) };
      },
    });
    const raced = await createIntentRecord(intent);
    expect(raced.id).toBe(first.id);
  });

  it('secret redaction removes private-key/seed-like material and hashes are deterministic', () => {
    const { computeIntentPayloadHash, redactSensitive } = loadModules();
    const a = baseIntent();
    const b = baseIntent({ metadata: { note: 'different metadata => different hash' } });
    const c = baseIntent({ amountBaseUnits: 2000000n });
    expect(computeIntentPayloadHash(a)).toBe(computeIntentPayloadHash(a));
    expect(computeIntentPayloadHash(a)).not.toBe(computeIntentPayloadHash(c));
    expect(computeIntentPayloadHash(a)).not.toBe(computeIntentPayloadHash(b));

    const redacted = redactSensitive('failed using private key 0x' + '11'.repeat(32) + ' seed phrase hunter2');
    expect(redacted).not.toContain('11'.repeat(32));
    expect(String(redacted).toLowerCase()).not.toContain('seed phrase');
    expect(String(redacted)).toContain('[REDACTED');
  });

  it('returns null status when no intent exists / not configured', async () => {
      const { getSupabaseServiceClient } = require('@backend/supabase/server');
    (getSupabaseServiceClient as jest.Mock).mockReturnValue({
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }),
    });
    const { FailClosedRelayerSigner, getIntentByIdempotency } = loadModules();
    const signer = new FailClosedRelayerSigner();
    await expect(getIntentByIdempotency('missing')).resolves.toBeNull();
    await expect(signer.getTxStatus('missing')).resolves.toBeNull();
  });
});

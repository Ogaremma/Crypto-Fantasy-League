/** @jest-environment node */

import crypto from 'node:crypto';

jest.mock('server-only', () => ({}));

const getSupabaseServiceClientMock = jest.fn();
const getSupabaseServerClientMock = jest.fn();
const getCurrentUserMock = jest.fn();
const isSupabaseConfiguredMock = jest.fn(() => true);
const assertTestnetOnlyMock = jest.fn();

jest.mock('@backend/supabase/server', () => ({
  getSupabaseServiceClient: () => getSupabaseServiceClientMock(),
  getSupabaseServerClient: () => getSupabaseServerClientMock(),
}));

jest.mock('@backend/auth/guards', () => ({
  getCurrentUser: () => getCurrentUserMock(),
}));

jest.mock('../config', () => ({
  isSupabaseConfigured: () => isSupabaseConfiguredMock(),
  isPrivyConfigured: () => false,
  assertTestnetOnly: (...args: unknown[]) => assertTestnetOnlyMock(...args),
}));

import { provisionInAppWalletForUser } from '@backend/wallet/service';
import { getWalletProviderState } from '@backend/wallet/provider';
import { loadCustodialUsdcWalletForCurrentUser, verifyAndCreditBaseSepoliaDeposit } from '@backend/custodial-usdc/service';

function makeP256KeyPair() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    privateHex: Buffer.from(ecdh.getPrivateKey()).toString('hex'),
    publicHex: Buffer.from(ecdh.getPublicKey(undefined, 'compressed')).toString('hex'),
  };
}

type WalletRow = Record<string, any>;
type DepositRow = { user_id: string; chain_id: number; deposit_address: string; key_provider: string; derivation_ref: string | null };

function createFakeService(opts?: {
  initialWallet?: WalletRow | null;
  initialDeposit?: DepositRow | null;
  assignRpcOverride?: (_args: any) => { data: any; error: any };
  claimRpcOverride?: (_args: any) => { data: any; error: any };
}) {
  let wallet: WalletRow | null = opts?.initialWallet ? { ...opts.initialWallet } : null;
  let deposit: DepositRow | null = opts?.initialDeposit ? { ...opts.initialDeposit } : null;
  const rpcCalls: Array<{ fn: string; args: any }> = [];

  const service = {
    from: (table: string) => {
      if (table === 'wallet_accounts') {
        return {
          select: () => ({
            eq: (_col: string, val: string) => ({
              maybeSingle: async () => ({
                data: wallet && wallet.user_id === val ? { ...wallet } : null,
                error: null,
              }),
            }),
          }),
          upsert: async (payload: WalletRow, options?: { ignoreDuplicates?: boolean }) => {
            if (!wallet) {
              wallet = { id: 'wallet-row-1', ...payload };
            } else if (!options?.ignoreDuplicates) {
              wallet = { ...wallet, ...payload };
            }
            return { data: wallet ? { ...wallet } : null, error: null };
          },
          update: (patch: WalletRow) => ({
            eq: async (_col: string, val: string) => {
              if (wallet && wallet.user_id === val) {
                wallet = { ...wallet, ...patch };
              }
              return { data: null, error: null };
            },
          }),
        };
      }
      if (table === 'usdc_deposit_addresses') {
        const makeQuery = () => {
          const filters: Record<string, any> = {};
          const chain: any = {
            eq: (col: string, val: any) => {
              filters[col] = val;
              return chain;
            },
            maybeSingle: async () => {
              const hit = deposit && deposit.user_id === filters.user_id && deposit.chain_id === filters.chain_id;
              return { data: hit ? { ...deposit } : null, error: null };
            },
            single: async () => {
              const hit = deposit && deposit.user_id === filters.user_id && deposit.chain_id === filters.chain_id;
              if (!hit) return { data: null, error: { code: 'PGRST116', message: 'Row not found' } };
              return { data: { ...deposit }, error: null };
            },
          };
          return chain;
        };
        return { select: makeQuery };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
    rpc: async (fn: string, args: any) => {
      rpcCalls.push({ fn, args });
      if (fn === 'claim_turnkey_wallet_provisioning') {
        if (opts?.claimRpcOverride) return opts.claimRpcOverride(args);
        if (wallet?.provisioning_lease_id) return { data: { outcome: 'in_progress' }, error: null };
        if (deposit && deposit.user_id === args.p_user_id) return { data: { outcome: 'reconcile', reason: 'existing_deposit_address' }, error: null };
        wallet = {
          ...(wallet ?? { id: 'wallet-row-1', user_id: args.p_user_id }),
          provider: 'turnkey',
          chain_id: 84532,
          status: 'pending',
          provisioning_state: 'pending',
          provisioning_lease_id: 'lease-1',
        };
        return { data: { outcome: 'claimed', leaseId: 'lease-1' }, error: null };
      }
      if (fn === 'assign_user_deposit_address') {
        if (opts?.assignRpcOverride) return opts.assignRpcOverride(args);
        if (deposit && deposit.user_id === args.p_user_id) {
          return { data: deposit.deposit_address, error: null };
        }
        deposit = {
          user_id: args.p_user_id,
          chain_id: 84532,
          deposit_address: args.p_deposit_address,
          key_provider: args.p_key_provider,
          derivation_ref: args.p_derivation_ref ?? null,
        };
        wallet = {
          ...(wallet ?? { id: 'wallet-row-1', user_id: args.p_user_id }),
          provider: args.p_key_provider,
          provider_wallet_id: wallet?.provider_wallet_id ?? args.p_derivation_ref,
          address: wallet?.address ?? args.p_deposit_address,
          chain_id: 84532,
          status: 'ready',
          last_error: null,
        };
        return { data: args.p_deposit_address, error: null };
      }
      throw new Error(`Unexpected rpc: ${fn}`);
    },
  };

  return {
    service,
    getWallet: () => wallet,
    getDeposit: () => deposit,
    rpcCalls,
  };
}

describe('Turnkey wallet provisioning service and deposit binding', () => {
  const savedEnv = { ...process.env };
  const originalFetch = globalThis.fetch;
  const userId = '11111111-2222-4333-8444-555555555555';
  const mintedAddress = '0x64089395c7c17A33F95f82Ed868Ba0210058E145';

  beforeEach(() => {
    const key = makeP256KeyPair();
    process.env.IN_APP_WALLET_PROVIDER = 'turnkey';
    process.env.TURNKEY_ORGANIZATION_ID = 'org-parent-1';
    process.env.TURNKEY_API_PUBLIC_KEY = key.publicHex;
    process.env.TURNKEY_API_PRIVATE_KEY = key.privateHex;
    process.env.TURNKEY_PROVISIONING_ENABLED = 'true';
    isSupabaseConfiguredMock.mockReturnValue(true);
    jest.clearAllMocks();
  });

  afterEach(() => {
    for (const k of Object.keys(process.env)) {
      if (!(k in savedEnv)) delete process.env[k];
    }
    Object.assign(process.env, savedEnv);
    globalThis.fetch = originalFetch;
  });

  function mockTurnkeySuccess() {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        activity: {
          id: 'act-1',
          status: 'ACTIVITY_STATUS_COMPLETED',
          result: {
            createSubOrganizationResultV9: {
              subOrganizationId: 'suborg-1',
              wallet: { walletId: 'tk-wallet-1', addresses: [mintedAddress] },
            },
          },
        },
      }),
    });
    globalThis.fetch = fetchMock as any;
    return fetchMock;
  }

  test('reports signingEnabled=false for turnkey even when credentials are present', () => {
    const state = getWalletProviderState();
    expect(state.provider).toBe('turnkey');
    expect(state.configured).toBe(true);
    expect(state.signingEnabled).toBe(false);
    expect(state.swapsSupported).toBe(false);
  });

  test('stays fail-closed when TURNKEY_PROVISIONING_ENABLED is not true', async () => {
    process.env.TURNKEY_PROVISIONING_ENABLED = 'false';
    const fake = createFakeService();
    getSupabaseServiceClientMock.mockReturnValue({
      ...fake.service,
      from: (table: string) => {
        const base = fake.service.from(table) as any;
        if (table === 'wallet_accounts') {
          return {
            ...base,
            upsert: (payload: WalletRow, options?: any) => ({
              select: () => ({
                maybeSingle: async () => base.upsert(payload, options),
              }),
            }),
          };
        }
        return base;
      },
    });
    const fetchMock = mockTurnkeySuccess();

    const res = await provisionInAppWalletForUser(userId);
    expect(res.ok).toBe(false);
    expect(res.status).toBe('integration_pending');
    expect(res.address).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('binds usdc_deposit_addresses on Turnkey creation and succeeds on reuse without calling Turnkey again', async () => {
    const fake = createFakeService();
    getSupabaseServiceClientMock.mockReturnValue(fake.service);
    const fetchMock = mockTurnkeySuccess();

    const first = await provisionInAppWalletForUser(userId);
    expect(first.ok).toBe(true);
    expect(first.status).toBe('ready');
    expect(first.address).toBe(mintedAddress);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fake.rpcCalls).toEqual([
      {
        fn: 'claim_turnkey_wallet_provisioning',
        args: { p_user_id: userId, p_lease_seconds: 60 },
      },
      {
        fn: 'assign_user_deposit_address',
        args: {
          p_user_id: userId,
          p_deposit_address: mintedAddress,
          p_key_provider: 'turnkey',
          p_derivation_ref: 'tk-wallet-1',
        },
      },
    ]);
    expect(fake.getDeposit()).toEqual({
      user_id: userId,
      chain_id: 84532,
      deposit_address: mintedAddress,
      key_provider: 'turnkey',
      derivation_ref: 'tk-wallet-1',
    });
    expect(fake.getWallet()?.signing_enabled).toBe(false);
    expect(fake.getWallet()?.provider_sub_org_id).toBe('suborg-1');
    expect(fake.getWallet()?.provisioning_state).toBe('provisioned');

    // Second call (e.g. /wallet reload) must pass checkBinding and reuse without invoking Turnkey.
    const second = await provisionInAppWalletForUser(userId);
    expect(second.ok).toBe(true);
    expect(second.status).toBe('ready');
    expect(second.address).toBe(mintedAddress);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('blocks duplicate Turnkey sub-org when a pending or failed row already has provider refs', async () => {
    const fetchMock = mockTurnkeySuccess();
    for (const status of ['pending', 'failed'] as const) {
      const fake = createFakeService({
        initialWallet: {
          id: 'w-1',
          user_id: userId,
          provider: 'turnkey',
          provider_sub_org_id: 'suborg-existing',
          provider_wallet_id: null,
          provider_user_id: null,
          address: null,
          chain_id: 84532,
          status,
        },
      });
      getSupabaseServiceClientMock.mockReturnValue(fake.service);

      const res = await provisionInAppWalletForUser(userId);
      expect(res.ok).toBe(false);
      expect(res.status).toBe('integration_pending');
      expect(res.address).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('blocks Turnkey call when usdc_deposit_addresses already has a bound address', async () => {
    const fake = createFakeService({
      initialDeposit: {
        user_id: userId,
        chain_id: 84532,
        deposit_address: '0x2222222222222222222222222222222222222222',
        key_provider: 'hd_xpub_ledger',
        derivation_ref: "m/44'/60'/0'/0/0",
      },
    });
    getSupabaseServiceClientMock.mockReturnValue(fake.service);
    const fetchMock = mockTurnkeySuccess();

    const res = await provisionInAppWalletForUser(userId);
    expect(res.ok).toBe(false);
    expect(res.status).toBe('error');
    expect(res.address).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('keeps wallet pending with Turnkey refs when deposit address binding fails or returns mismatched address', async () => {
    const fake = createFakeService({
      assignRpcOverride: () => ({ data: '0x9999999999999999999999999999999999999999', error: null }),
    });
    getSupabaseServiceClientMock.mockReturnValue(fake.service);
    const fetchMock = mockTurnkeySuccess();

    const res = await provisionInAppWalletForUser(userId);
    expect(res.ok).toBe(false);
    expect(res.status).toBe('error');
    expect(res.address).toBeNull();
    expect(fake.getWallet()?.status).toBe('pending');
    expect(fake.getWallet()?.provider_wallet_id).toBe('tk-wallet-1');
    expect(fake.getWallet()?.provider_user_id).toBe('suborg-1');
    expect(fake.getWallet()?.address ?? null).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Retry must not create a second Turnkey sub-org.
    const retry = await provisionInAppWalletForUser(userId);
    expect(retry.ok).toBe(false);
    expect(retry.status).toBe('integration_pending');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('loadCustodialUsdcWalletForCurrentUser does not trigger provisioning for unverified email users', async () => {
    getCurrentUserMock.mockResolvedValue({ id: userId, email_confirmed_at: null });
    getSupabaseServerClientMock.mockResolvedValue({
      rpc: async () => ({
        data: { availableBaseUnits: '0', reservedBaseUnits: '0', withdrawalPendingBaseUnits: '0', depositAddress: null, withdrawals: [], transactions: [] },
        error: null,
      }),
      from: () => ({
        select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: [], error: null }) }) }) }),
      }),
    });
    const fetchMock = mockTurnkeySuccess();

    const snapshot = await loadCustodialUsdcWalletForCurrentUser();
    expect(snapshot.schemaAvailable).toBe(true);
    expect(snapshot.depositAddress).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getSupabaseServiceClientMock).not.toHaveBeenCalled();
  });

  test('verifyAndCreditBaseSepoliaDeposit checks testnet-only guard and rejects malformed tx hash', async () => {
    const res = await verifyAndCreditBaseSepoliaDeposit({
      txHash: '0x1234' as `0x${string}`,
      recipientUserId: userId,
    });
    expect(assertTestnetOnlyMock).toHaveBeenCalledTimes(1);
    expect(res.ok).toBe(false);
    expect(getSupabaseServiceClientMock).not.toHaveBeenCalled();
  });

  test('blocks concurrent Turnkey provisioning when DB lease returns in_progress', async () => {
    const fake = createFakeService({
      claimRpcOverride: () => ({ data: { outcome: 'in_progress' }, error: null }),
    });
    getSupabaseServiceClientMock.mockReturnValue(fake.service);
    const fetchMock = mockTurnkeySuccess();

    const res = await provisionInAppWalletForUser(userId);
    expect(res.ok).toBe(false);
    expect(res.status).toBe('integration_pending');
    expect(res.address).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('recovers a previously failed wallet row with no Turnkey refs and records sanitized diagnostics on error', async () => {
    const fake = createFakeService({
      initialWallet: {
        id: 'w-failed-1',
        user_id: userId,
        provider: 'turnkey',
        provider_sub_org_id: null,
        provider_wallet_id: null,
        provider_user_id: null,
        address: null,
        chain_id: 84532,
        status: 'failed',
        provisioning_state: 'pending',
        last_error: 'turnkey_provisioning_failed',
      },
    });
    getSupabaseServiceClientMock.mockReturnValue(fake.service);

    // First attempt: Turnkey API returns HTTP 403 with error message -> persisted sanitized in last_error, lease cleared.
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 403,
      text: async () => JSON.stringify({ code: 7, message: 'permission denied for organization' }),
    }) as any;

    const failedAttempt = await provisionInAppWalletForUser(userId);
    expect(failedAttempt.ok).toBe(false);
    expect(failedAttempt.status).toBe('error');
    expect(fake.getWallet()?.status).toBe('failed');
    expect(fake.getWallet()?.last_error).toContain('turnkey_provisioning_failed: http_403: permission denied');
    expect(fake.getWallet()?.provisioning_lease_id).toBeNull();
    expect(errSpy).toHaveBeenCalledTimes(1);
    errSpy.mockRestore();

    // Retry attempt: Turnkey succeeds -> failed row recovers to ready, deposit address bound, last_error cleared.
    const fetchMock = mockTurnkeySuccess();
    const recovered = await provisionInAppWalletForUser(userId);
    expect(recovered.ok).toBe(true);
    expect(recovered.status).toBe('ready');
    expect(recovered.address).toBe(mintedAddress);
    expect(fake.getWallet()?.status).toBe('ready');
    expect(fake.getWallet()?.last_error).toBeNull();
    expect(fake.getDeposit()?.deposit_address).toBe(mintedAddress);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('redacts unprefixed 64-hex secrets and PEM blocks from last_error on Turnkey failure', async () => {
    const fake = createFakeService();
    getSupabaseServiceClientMock.mockReturnValue(fake.service);
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const leakedHex = 'ab'.repeat(32);
    const leakedPem = '-----BEGIN PRIVATE KEY-----\nMIGHAgEAMBMG\n-----END PRIVATE KEY-----';
    globalThis.fetch = jest.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ message: `bad stamp ${leakedHex} ${leakedPem}` }),
    }) as any;

    const failedAttempt = await provisionInAppWalletForUser(userId);
    expect(failedAttempt.ok).toBe(false);
    expect(failedAttempt.status).toBe('error');
    const storedErr = String(fake.getWallet()?.last_error ?? '');
    expect(storedErr).not.toContain(leakedHex);
    expect(storedErr).not.toContain('BEGIN PRIVATE KEY');
    expect(storedErr).not.toContain('MIGHAgEAMBMG');
    expect(storedErr).toContain('[REDACTED_HEX]');
    expect(storedErr).toContain('[REDACTED_PEM]');
    errSpy.mockRestore();
  });

  test('accepts quote-wrapped TURNKEY_PROVISIONING_ENABLED env value', async () => {
    process.env.TURNKEY_PROVISIONING_ENABLED = '"true"';
    const fake = createFakeService();
    getSupabaseServiceClientMock.mockReturnValue(fake.service);
    mockTurnkeySuccess();

    const res = await provisionInAppWalletForUser(userId);
    expect(res.ok).toBe(true);
    expect(res.status).toBe('ready');
    expect(res.address).toBe(mintedAddress);
  });
});

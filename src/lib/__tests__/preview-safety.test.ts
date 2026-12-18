/** @jest-environment node */

const getSupabaseServiceClientMock = jest.fn();
jest.mock('@backend/supabase/server', () => ({
  getSupabaseServiceClient: () => getSupabaseServiceClientMock(),
}));

import { isLocalControlPlaneEnabled } from '@backend/signing/control-plane';
import { getAdminChainTxIntents } from '@backend/admin/tx-intents-data';

const ESCROW = '0x1111111111111111111111111111111111111111';
const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

describe('Vercel Preview & missing-schema safety', () => {
  const savedEnv = { ...process.env };

  afterEach(() => {
    for (const k of Object.keys(process.env)) {
      if (!(k in savedEnv)) delete process.env[k];
    }
    Object.assign(process.env, savedEnv);
    jest.clearAllMocks();
  });

  test('isLocalControlPlaneEnabled is ALWAYS false in Vercel Preview, Production, Staging, and Base Sepolia', () => {
    const localBase: NodeJS.ProcessEnv = {
      NODE_ENV: 'development',
      APP_ENV: 'local',
      SIGNING_CONTROL_PLANE_ALLOW_LOCAL: 'true',
      SIGNING_WORKER_CHAIN_ID: '31337',
      SIGNING_WORKER_ESCROW_ADDRESS: ESCROW,
      SIGNING_WORKER_USDC_ADDRESS: USDC,
    };

    expect(isLocalControlPlaneEnabled(localBase)).toBe(true);
    expect(isLocalControlPlaneEnabled({ ...localBase, VERCEL: '1', VERCEL_ENV: 'preview' })).toBe(false);
    expect(isLocalControlPlaneEnabled({ ...localBase, VERCEL_ENV: 'preview' })).toBe(false);
    expect(isLocalControlPlaneEnabled({ ...localBase, VERCEL: '1', VERCEL_ENV: 'production' })).toBe(false);
    expect(isLocalControlPlaneEnabled({ ...localBase, NODE_ENV: 'production' })).toBe(false);
    expect(isLocalControlPlaneEnabled({ ...localBase, APP_ENV: 'staging' })).toBe(false);
    expect(isLocalControlPlaneEnabled({ ...localBase, SIGNING_WORKER_CHAIN_ID: '84532' })).toBe(false);
    expect(isLocalControlPlaneEnabled({ ...localBase, SIGNING_WORKER_CHAIN_ID: '8453' })).toBe(false);
    expect(isLocalControlPlaneEnabled({ ...localBase, SIGNING_CONTROL_PLANE_ALLOW_LOCAL: 'false' })).toBe(false);
    expect(isLocalControlPlaneEnabled({})).toBe(false);
  });

  test('getAdminChainTxIntents degrades cleanly when chain_tx_intents table does not exist remotely', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';

    for (const dbError of [
      { code: '42P01', message: 'relation "public.chain_tx_intents" does not exist' },
      { code: 'PGRST205', message: "Could not find the table 'public.chain_tx_intents' in the schema cache" },
    ]) {
      getSupabaseServiceClientMock.mockReturnValueOnce({
        from: () => ({
          select: () => ({
            order: () => ({
              limit: async () => ({ data: null, error: dbError }),
            }),
          }),
        }),
      });

      const res = await getAdminChainTxIntents(50);
      expect(res.schemaAvailable).toBe(false);
      expect(res.intents).toEqual([]);
      expect(res.error).toBeNull();
    }
  });

  test('env parser defensively unquotes quoted dashboard/CLI values', async () => {
    const prev = { ...process.env };
    try {
      process.env.NEXT_PUBLIC_CHAIN_ID = '"84532"';
      process.env.NEXT_PUBLIC_ENABLE_MAINNET = '"false"';
      process.env.NEXT_PUBLIC_ENABLE_TESTNET = '"true"';
      process.env.NEXT_PUBLIC_DEMO_MODE = '"false"';
      process.env.NEXT_PUBLIC_SUPABASE_URL = '"https://example.supabase.co"';
      process.env.NEXT_PUBLIC_RPC_URL = '"https://sepolia.base.org"';
      process.env.NEXT_PUBLIC_BLOCK_EXPLORER_URL = '"https://sepolia.basescan.org"';
      process.env.NEXT_PUBLIC_USDC_ADDRESS = '"0x036CbD53842c5426634e7929541eC2318f3dCF7e"';
      process.env.NEXT_PUBLIC_USDC_DECIMALS = '"6"';
      jest.resetModules();
      const { getEnv } = await import('@/lib/config');
      const e = getEnv();
      expect(e.NEXT_PUBLIC_CHAIN_ID).toBe(84532);
      expect(e.NEXT_PUBLIC_ENABLE_MAINNET).toBe(false);
      expect(e.NEXT_PUBLIC_ENABLE_TESTNET).toBe(true);
      expect(e.NEXT_PUBLIC_DEMO_MODE).toBe(false);
      expect(e.NEXT_PUBLIC_SUPABASE_URL).toBe('https://example.supabase.co');
      expect(e.NEXT_PUBLIC_USDC_DECIMALS).toBe(6);
    } finally {
      process.env = prev;
      jest.resetModules();
    }
  });
});

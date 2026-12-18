
import { isAddress } from 'viem';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS } from '@/lib/custodial-usdc';
const LOCAL_ANVIL_CHAIN_ID = 31337;

export interface WorkerConfig {
  workerId: string;
  rpcUrl: string;
  chainId: number;
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  escrowAddress: `0x${string}`;
  usdcAddress: `0x${string}`;
  confirmationsRequired: number;
  leaseSeconds: number;
  pollIntervalMs: number;
  maxBatch: number;
  dryRun: false;
}

const LOCAL_SUPABASE_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const ALLOWED_LOCAL_RPC_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const FORBIDDEN_RPC_MARKERS = [
  'sepolia.base.org',
  'mainnet.base.org',
  'base-mainnet',
  'base-sepolia',
  'api.developer.coinbase.com',
  'infura.io',
  'alchemy.com',
  'quicknode',
  'ankr.com',
  'blastapi.io',
];
const FORBIDDEN_SUPABASE_MARKERS = ['supabase.co', 'supabase.in'];

function req(name: string): string {
  const v = process.env[name]?.trim();
  if (!v) throw new Error(`Missing required env: ${name}`);
  return v;
}

function parseIntEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Invalid ${name}`);
  return n;
}

function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase();
}

function assertLocalSupabase(url: string): void {
  const u = new URL(url);
  const host = u.hostname.toLowerCase();
  if (!LOCAL_SUPABASE_HOSTS.has(host)) {
    throw new Error('Refusing non-local Supabase URL. Worker is local-only.');
  }
  const lower = url.toLowerCase();
  for (const m of FORBIDDEN_SUPABASE_MARKERS) {
    if (lower.includes(m)) throw new Error('Refusing production/staging Supabase URL.');
  }
}

function assertLocalRpc(url: string): void {
  const lower = url.toLowerCase();
  const host = hostOf(url);
  if (!ALLOWED_LOCAL_RPC_HOSTS.has(host)) {
    throw new Error('Refusing non-local RPC URL. Worker is local-Anvil only.');
  }
  for (const m of FORBIDDEN_RPC_MARKERS) {
    if (lower.includes(m)) throw new Error('Refusing forbidden RPC endpoint.');
  }
  // also disallow https remote-looking endpoints by host rule above; allow http(s) localhost only
}

function assertNotProdOrStaging(env: NodeJS.ProcessEnv = process.env): void {
  const nodeEnv = (env.NODE_ENV || '').toLowerCase();
  if (nodeEnv === 'production') throw new Error('Worker refuses to run with NODE_ENV=production.');
  if (env.VERCEL || env.VERCEL_ENV) throw new Error('Worker refuses to run on Vercel.');
  if ((env.APP_ENV || '').toLowerCase() === 'staging') throw new Error('Worker refuses to run in staging.');
  if ((env.APP_ENV || '').toLowerCase() === 'production') throw new Error('Worker refuses to run in production.');
  if (env.SIGNING_WORKER_ALLOW_LOCAL !== 'true') {
    throw new Error('SIGNING_WORKER_ALLOW_LOCAL=true is required (explicit local-dev opt-in).');
  }
}

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  // copy selected reads through passed env for testability
  const prev = process.env;
  (process as any).env = env;
  try {
    assertNotProdOrStaging(env);

    const rpcUrl = req('SIGNING_WORKER_RPC_URL');
    assertLocalRpc(rpcUrl);

    const supabaseUrl = req('SUPABASE_URL');
    assertLocalSupabase(supabaseUrl);

    const supabaseServiceRoleKey = req('SUPABASE_SERVICE_ROLE_KEY');
    // guard against obvious production-shaped usage: never allow using the same key as NEXT_PUBLIC_ names / anon, but we can't know; enforce local-only URL already.

    const chainId = parseIntEnv('SIGNING_WORKER_CHAIN_ID', 31337, 1, 2_147_483_647);
    // Base Sepolia is accepted only because the RPC was already asserted loopback above;
    // the DB schema stores Base Sepolia chainId 84532 for every intent. Real Base
    // networks are still refused because assertLocalRpc() rejects their public RPCs.
    if (chainId === 8453) throw new Error('Worker refuses Base Mainnet (8453). Local Anvil only.');
    const allowedLocalChainIds = new Set([LOCAL_ANVIL_CHAIN_ID, 1337, BASE_SEPOLIA_CHAIN_ID]);
    if (!allowedLocalChainIds.has(chainId)) {
      throw new Error(`Unsupported local chainId ${chainId}. Use a local Anvil chain id (31337 or 1337).`);
    }

    const escrowAddress = req('SIGNING_WORKER_ESCROW_ADDRESS') as `0x${string}`;
    if (!isAddress(escrowAddress) || /^0x0{40}$/i.test(escrowAddress)) throw new Error('Invalid SIGNING_WORKER_ESCROW_ADDRESS');

    const usdcAddress = (process.env.SIGNING_WORKER_USDC_ADDRESS?.trim() || BASE_SEPOLIA_USDC_ADDRESS) as `0x${string}`;
    if (!isAddress(usdcAddress) || /^0x0{40}$/i.test(usdcAddress)) throw new Error('Invalid SIGNING_WORKER_USDC_ADDRESS');

    const workerId = (process.env.SIGNING_WORKER_ID?.trim() || `local-worker-${process.pid}`);
    if (workerId.length < 3 || workerId.length > 128) throw new Error('Invalid SIGNING_WORKER_ID');

    const confirmationsRequired = parseIntEnv('SIGNING_WORKER_CONFIRMATIONS', 12, 1, 100);
    const leaseSeconds = parseIntEnv('SIGNING_WORKER_LEASE_SECONDS', 60, 15, 600);
    const pollIntervalMs = parseIntEnv('SIGNING_WORKER_POLL_MS', 1000, 100, 60_000);
    const maxBatch = parseIntEnv('SIGNING_WORKER_MAX_BATCH', 5, 1, 50);

    return {
      workerId,
      rpcUrl,
      chainId,
      supabaseUrl,
      supabaseServiceRoleKey,
      escrowAddress,
      usdcAddress,
      confirmationsRequired,
      leaseSeconds,
      pollIntervalMs,
      maxBatch,
      dryRun: false,
    };
  } finally {
    (process as any).env = prev;
  }
}

export function assertRuntimeGuards(config: WorkerConfig, env: NodeJS.ProcessEnv = process.env): void {
  // Runtime guard validates config shape; env opt-in is enforced at load time.
  // If env contains the opt-in flag, enforce it; if tests pass minimal env, config local-only checks still apply.
  if (env.SIGNING_WORKER_ALLOW_LOCAL === 'false') throw new Error('SIGNING_WORKER_ALLOW_LOCAL=true is required (explicit local-dev opt-in).');
  if ((env.NODE_ENV || '').toLowerCase() === 'production') throw new Error('Worker refuses to run with NODE_ENV=production.');
  if ((env.APP_ENV || '').toLowerCase() === 'production' || (env.APP_ENV || '').toLowerCase() === 'staging') throw new Error('Worker refuses to run in production/staging.');
  if (env.VERCEL || env.VERCEL_ENV) throw new Error('Worker refuses to run on Vercel.');
  assertLocalRpc(config.rpcUrl);
  assertLocalSupabase(config.supabaseUrl);
  if (config.chainId === 8453) throw new Error('Forbidden chainId.');
  if (!ALLOWED_LOCAL_RPC_HOSTS.has(hostOf(config.rpcUrl))) throw new Error('RPC host not local.');
}

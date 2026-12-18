import { z } from 'zod';

/**
 * Parse boolean-like environment values safely.
 * `z.coerce.boolean()` treats the string "false" as truthy, which is unsafe
 * for security flags such as mainnet enablement.
 */
const booleanEnv = z.preprocess((value) => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    let normalized = value.trim().toLowerCase();
    if (
      (normalized.startsWith('"') && normalized.endsWith('"')) ||
      (normalized.startsWith("'") && normalized.endsWith("'"))
    ) {
      normalized = normalized.slice(1, -1).trim();
    }
    if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
    if (['false', '0', 'no', 'off', ''].includes(normalized)) return false;
  }
  return value;
}, z.boolean());

function emptyToUndefined(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  // Defensive: some dashboards/CLI flows can persist values wrapped in quotes.
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    const unquoted = trimmed.slice(1, -1).trim();
    return unquoted === '' ? undefined : unquoted;
  }
  return trimmed;
}

const optionalString = z.preprocess(emptyToUndefined, z.string().min(1).optional());
const optionalUrl = z.preprocess(emptyToUndefined, z.string().url().optional());
const optionalPositiveInt = z.preprocess(
  emptyToUndefined,
  z.coerce.number().int().positive().optional()
);
const optionalNonNegativeInt = z.preprocess(
  emptyToUndefined,
  z.coerce.number().int().nonnegative().optional()
);
const optionalEvmAddress = z.preprocess(
  emptyToUndefined,
  z.string().regex(/^0x[a-fA-F0-9]{40}$/).optional()
);

const envSchema = z.object({
  NEXT_PUBLIC_APP_URL: optionalUrl,
  NEXT_PUBLIC_APP_NAME: optionalString,
  NEXT_PUBLIC_SUPABASE_URL: optionalUrl,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: optionalString,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: optionalString,
  SUPABASE_SERVICE_ROLE_KEY: optionalString,
  NEXT_PUBLIC_CHAIN_ID: optionalPositiveInt,
  NEXT_PUBLIC_RPC_URL: optionalUrl,
  // Server-only Base Sepolia RPC URL (keeps Alchemy/Infura API keys off client bundles)
  BASE_SEPOLIA_RPC_URL: optionalUrl,
  NEXT_PUBLIC_BLOCK_EXPLORER_URL: optionalUrl,
  NEXT_PUBLIC_USDC_ADDRESS: optionalEvmAddress,
  NEXT_PUBLIC_USDC_DECIMALS: optionalPositiveInt,
  // Deployed CompetitionEscrow contract address on Base Sepolia (84532 only; never a private key)
  NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS: optionalEvmAddress,
  COMPETITION_ESCROW_ADDRESS: optionalEvmAddress,
  ESCROW_DEPLOYMENT_BLOCK: optionalNonNegativeInt,
  DEPOSIT_WATCHER_ENABLED: booleanEnv.default(false),
  DEPOSIT_WATCHER_MIN_CONFIRMATIONS: z.preprocess(
    emptyToUndefined,
    z.coerce.number().int().min(12).optional()
  ),
  DEPOSIT_WATCHER_MAX_BLOCK_RANGE: optionalPositiveInt,
  DEPOSIT_WATCHER_MAX_WINDOWS_PER_RUN: optionalPositiveInt,
  DEPOSIT_WATCHER_SECRET: optionalString,
  NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID: optionalString,
  COINGECKO_API_KEY: optionalString,
  NEXT_PUBLIC_COINGECKO_API_URL: optionalUrl,
  NEXT_PUBLIC_ENABLE_MAINNET: booleanEnv.default(false),
  NEXT_PUBLIC_ENABLE_TESTNET: booleanEnv.default(true),
  NEXT_PUBLIC_DEMO_MODE: booleanEnv.default(false),
  NEXT_PUBLIC_GOOGLE_OAUTH_ENABLED: booleanEnv.default(false),
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: optionalString,
  // In-App Wallet Architecture (server-only; NEVER store private keys here)
  // Public BIP-32 xpub (m/44'/60'/0'/0) for zero-private-key unique Base Sepolia deposit addresses
  WALLET_HD_XPUB: optionalString,
  IN_APP_WALLET_PROVIDER: optionalString,
  // Privy (optional future provider; server-only values must never be prefixed with NEXT_PUBLIC_)
  NEXT_PUBLIC_PRIVY_APP_ID: optionalString,
  PRIVY_APP_SECRET: optionalString,
  PRIVY_JWT_VERIFICATION_KEY: optionalString,
  PRIVY_WEBHOOK_SECRET: optionalString,
  // Turnstile secret key is server-only, configured in Supabase Dashboard
  TURNSTILE_SECRET_KEY: optionalString,
});

export type Env = z.infer<typeof envSchema>;

/**
 * Client components cannot rely on the zod-parsed `env` object: Next.js only
 * inlines `process.env.NEXT_PUBLIC_*` for statically referenced property
 * accesses, and accessing the whole `process.env` object at runtime yields an
 * empty object in the browser bundle. These literals are the property accesses
 * the bundler can statically substitute, so client-side feature flags and
 * Supabase config keep working after hydration.
 */
const publicEnv = {
  supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
  supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  supabasePublishableKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  googleOAuthEnabled: process.env.NEXT_PUBLIC_GOOGLE_OAUTH_ENABLED,
  turnstileSiteKey: process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY,
  chainId: process.env.NEXT_PUBLIC_CHAIN_ID,
  rpcUrl: process.env.NEXT_PUBLIC_RPC_URL,
  blockExplorerUrl: process.env.NEXT_PUBLIC_BLOCK_EXPLORER_URL,
  usdcAddress: process.env.NEXT_PUBLIC_USDC_ADDRESS,
  usdcDecimals: process.env.NEXT_PUBLIC_USDC_DECIMALS,
  enableMainnet: process.env.NEXT_PUBLIC_ENABLE_MAINNET,
  competitionEscrowAddress: process.env.NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS,
} as const;

function literalBoolean(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  const normalized = value.trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off', ''].includes(normalized)) return false;
  return undefined;
}

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (cachedEnv) return cachedEnv;

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    console.error('Invalid environment variables:', parsed.error.flatten().fieldErrors);
    // During build/prerender, return defaults instead of throwing
    if (process.env.NEXT_PHASE === 'phase-production-build') {
      return getDefaultEnv();
    }
    throw new Error('Invalid environment configuration');
  }

  cachedEnv = parsed.data;
  return cachedEnv;
}

function getDefaultEnv(): Env {
  return {
    NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
    NEXT_PUBLIC_APP_NAME: 'Crypto Fantasy League',
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: undefined,
    SUPABASE_SERVICE_ROLE_KEY: undefined,
    NEXT_PUBLIC_CHAIN_ID: 84532,
    NEXT_PUBLIC_RPC_URL: 'https://sepolia.base.org',
    BASE_SEPOLIA_RPC_URL: undefined,
    NEXT_PUBLIC_BLOCK_EXPLORER_URL: 'https://sepolia.basescan.org',
    NEXT_PUBLIC_USDC_ADDRESS: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    NEXT_PUBLIC_USDC_DECIMALS: 6,
    NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS: undefined,
    COMPETITION_ESCROW_ADDRESS: undefined,
    ESCROW_DEPLOYMENT_BLOCK: undefined,
    DEPOSIT_WATCHER_ENABLED: false,
    DEPOSIT_WATCHER_MIN_CONFIRMATIONS: 12,
    DEPOSIT_WATCHER_MAX_BLOCK_RANGE: undefined,
    DEPOSIT_WATCHER_MAX_WINDOWS_PER_RUN: undefined,
    DEPOSIT_WATCHER_SECRET: undefined,
    NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID: undefined,
    COINGECKO_API_KEY: undefined,
    NEXT_PUBLIC_COINGECKO_API_URL: 'https://api.coingecko.com/api/v3',
    NEXT_PUBLIC_ENABLE_MAINNET: false,
    NEXT_PUBLIC_ENABLE_TESTNET: true,
    NEXT_PUBLIC_DEMO_MODE: true,
    NEXT_PUBLIC_GOOGLE_OAUTH_ENABLED: false,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined,
    WALLET_HD_XPUB: undefined,
    IN_APP_WALLET_PROVIDER: undefined,
    NEXT_PUBLIC_PRIVY_APP_ID: undefined,
    PRIVY_APP_SECRET: undefined,
    PRIVY_JWT_VERIFICATION_KEY: undefined,
    PRIVY_WEBHOOK_SECRET: undefined,
    TURNSTILE_SECRET_KEY: undefined,
  };
}

export const env = getEnv();

export const CHAIN_CONFIG = {
  id: env.NEXT_PUBLIC_CHAIN_ID ?? 84532,
  name: env.NEXT_PUBLIC_ENABLE_MAINNET ? 'Base' : 'Base Sepolia',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [env.NEXT_PUBLIC_RPC_URL ?? 'https://sepolia.base.org'] } },
  blockExplorers: { default: { name: 'BaseScan', url: env.NEXT_PUBLIC_BLOCK_EXPLORER_URL ?? 'https://sepolia.basescan.org' } },
  testnet: !env.NEXT_PUBLIC_ENABLE_MAINNET,
} as const;

export const USDC_CONFIG = {
  address: (env.NEXT_PUBLIC_USDC_ADDRESS ?? '0x036CbD53842c5426634e7929541eC2318f3dCF7e') as `0x${string}`,
  decimals: env.NEXT_PUBLIC_USDC_DECIMALS ?? 6,
  symbol: 'USDC',
  name: 'USD Coin',
} as const;

export const MAINNET_USDC_ADDRESS = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as const;
export const MAINNET_CHAIN_ID = 8453 as const;

export function assertTestnetOnly(operation: string): void {
  if (env.NEXT_PUBLIC_ENABLE_MAINNET) {
    throw new Error(`${operation} is not allowed on mainnet. This is a development build.`);
  }
}

export function isDemoMode(): boolean {
  return env.NEXT_PUBLIC_DEMO_MODE === true;
}

/**
 * Supabase key. Supabase now issues publishable keys; older projects use the
 * anon key. Both are public client credentials, but the service role key is not.
 */
export function getSupabasePublishableKey(): string | undefined {
  return (
    publicEnv.supabasePublishableKey ??
    publicEnv.supabaseAnonKey ??
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  );
}

export function getSupabaseUrl(): string | undefined {
  return publicEnv.supabaseUrl ?? env.NEXT_PUBLIC_SUPABASE_URL;
}

export function isSupabaseConfigured(): boolean {
  const url = getSupabaseUrl();
  const key = getSupabasePublishableKey();
  if (!url || !key) return false;
  if (url.includes('localhost:54321') && key === 'dummy-key-for-build') return false;
  if (key === 'dummy-key-for-build') return false;
  return true;
}

export function isPrivyConfigured(): boolean {
  return Boolean(env.NEXT_PUBLIC_PRIVY_APP_ID && env.PRIVY_APP_SECRET);
}

export function isGoogleOAuthEnabled(): boolean {
  return literalBoolean(publicEnv.googleOAuthEnabled) ?? env.NEXT_PUBLIC_GOOGLE_OAUTH_ENABLED === true;
}

export function isTurnstileConfigured(): boolean {
  return Boolean(publicEnv.turnstileSiteKey ?? env.NEXT_PUBLIC_TURNSTILE_SITE_KEY);
}

export function getTurnstileSecretKey(): string | undefined {
  return env.TURNSTILE_SECRET_KEY;
}

/**
 * Returns the configured CompetitionEscrow contract address on Base Sepolia (84532),
 * or undefined when the contract is not yet deployed/configured.
 * Refuses to resolve if mainnet is enabled or chainId !== 84532.
 */
export function getEscrowContractAddress(): `0x${string}` | undefined {
  assertTestnetOnly('CompetitionEscrow address resolution');
  if (CHAIN_CONFIG.id !== 84532) {
    throw new Error(`CompetitionEscrow is restricted to Base Sepolia (84532); got chainId ${CHAIN_CONFIG.id}.`);
  }
  const serverRaw = (process.env.COMPETITION_ESCROW_ADDRESS || env.COMPETITION_ESCROW_ADDRESS || '').trim();
  const publicRaw = (
    process.env.NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS ||
    publicEnv.competitionEscrowAddress ||
    env.NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS ||
    ''
  ).trim();

  if (serverRaw && publicRaw && serverRaw.toLowerCase() !== publicRaw.toLowerCase()) {
    throw new Error(
      `CompetitionEscrow address mismatch between COMPETITION_ESCROW_ADDRESS (${serverRaw}) and NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS (${publicRaw}).`
    );
  }

  const raw = serverRaw || publicRaw;
  if (!raw || !/^0x[a-fA-F0-9]{40}$/.test(raw)) {
    return undefined;
  }
  if (raw.toLowerCase() === '0x0000000000000000000000000000000000000000') {
    throw new Error('CompetitionEscrow contract address cannot be the zero address.');
  }
  return raw as `0x${string}`;
}

/**
 * Server-side Base Sepolia RPC URL (prefers server-only BASE_SEPOLIA_RPC_URL so provider keys stay off the client).
 */
export function getServerBaseSepoliaRpcUrl(): string {
  return (
    process.env.BASE_SEPOLIA_RPC_URL?.trim() ||
    env.BASE_SEPOLIA_RPC_URL ||
    process.env.NEXT_PUBLIC_RPC_URL?.trim() ||
    env.NEXT_PUBLIC_RPC_URL ||
    'https://sepolia.base.org'
  );
}

/**
 * Minimum block confirmation threshold before crediting deposits or finalizing escrow receipts.
 * Enforces a hard floor of 12 confirmations.
 */
export function getMinDepositConfirmations(): number {
  const configured = Number(process.env.DEPOSIT_WATCHER_MIN_CONFIRMATIONS ?? env.DEPOSIT_WATCHER_MIN_CONFIRMATIONS ?? 12);
  if (!Number.isFinite(configured) || configured < 12) return 12;
  return Math.floor(configured);
}

export function getEscrowDeploymentBlock(): bigint | undefined {
  const raw = process.env.ESCROW_DEPLOYMENT_BLOCK ?? env.ESCROW_DEPLOYMENT_BLOCK;
  if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 0) return undefined;
  return BigInt(parsed);
}

/**
 * Explicit opt-in switch for the automatic deposit watcher endpoint.
 * Defaults to false (fail-closed) so production deposits cannot be enabled accidentally.
 */
export function isDepositWatcherEnabled(): boolean {
  const raw = process.env.DEPOSIT_WATCHER_ENABLED;
  if (raw !== undefined) {
    return literalBoolean(raw) === true;
  }
  return env.DEPOSIT_WATCHER_ENABLED === true;
}

/**
 * Maximum eth_getLogs block span per RPC call.
 * Defaults to 200 to remain compatible with public Base Sepolia RPC limits; capped at 2000.
 */
export function getDepositWatcherMaxBlockRange(): bigint {
  const configured = Number(
    process.env.DEPOSIT_WATCHER_MAX_BLOCK_RANGE ?? env.DEPOSIT_WATCHER_MAX_BLOCK_RANGE ?? 200
  );
  if (!Number.isFinite(configured) || configured < 1) return 200n;
  return BigInt(Math.min(2000, Math.floor(configured)));
}

/**
 * Maximum eth_getLogs windows processed in a single scheduled invocation.
 * Bounds serverless execution time while letting the cursor catch up across ticks.
 */
export function getDepositWatcherMaxWindowsPerRun(): number {
  const configured = Number(
    process.env.DEPOSIT_WATCHER_MAX_WINDOWS_PER_RUN ?? env.DEPOSIT_WATCHER_MAX_WINDOWS_PER_RUN ?? 10
  );
  if (!Number.isFinite(configured) || configured < 1) return 10;
  return Math.min(100, Math.floor(configured));
}
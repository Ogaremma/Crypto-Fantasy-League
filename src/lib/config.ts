import { z } from 'zod';

/**
 * Parse boolean-like environment values safely.
 * `z.coerce.boolean()` treats the string "false" as truthy, which is unsafe
 * for security flags such as mainnet enablement.
 */
const booleanEnv = z.preprocess((value) => {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
    if (['false', '0', 'no', 'off', ''].includes(normalized)) return false;
  }
  return value;
}, z.boolean());

function emptyToUndefined(value: unknown): unknown {
  return typeof value === 'string' && value.trim() === '' ? undefined : value;
}

const optionalString = z.preprocess(emptyToUndefined, z.string().min(1).optional());
const optionalUrl = z.preprocess(emptyToUndefined, z.string().url().optional());
const optionalPositiveInt = z.preprocess(
  emptyToUndefined,
  z.coerce.number().int().positive().optional()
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
  NEXT_PUBLIC_BLOCK_EXPLORER_URL: optionalUrl,
  NEXT_PUBLIC_USDC_ADDRESS: z.preprocess(
    emptyToUndefined,
    z.string().regex(/^0x[a-fA-F0-9]{40}$/).optional()
  ),
  NEXT_PUBLIC_USDC_DECIMALS: optionalPositiveInt,
  NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID: optionalString,
  COINGECKO_API_KEY: optionalString,
  NEXT_PUBLIC_COINGECKO_API_URL: optionalUrl,
  NEXT_PUBLIC_ENABLE_MAINNET: booleanEnv.default(false),
  NEXT_PUBLIC_ENABLE_TESTNET: booleanEnv.default(true),
  NEXT_PUBLIC_DEMO_MODE: booleanEnv.default(false),
  NEXT_PUBLIC_GOOGLE_OAUTH_ENABLED: booleanEnv.default(false),
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: optionalString,
  // Privy (server-only values must never be prefixed with NEXT_PUBLIC_)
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
    NEXT_PUBLIC_BLOCK_EXPLORER_URL: 'https://sepolia.basescan.org',
    NEXT_PUBLIC_USDC_ADDRESS: '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
    NEXT_PUBLIC_USDC_DECIMALS: 6,
    NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID: undefined,
    COINGECKO_API_KEY: undefined,
    NEXT_PUBLIC_COINGECKO_API_URL: 'https://api.coingecko.com/api/v3',
    NEXT_PUBLIC_ENABLE_MAINNET: false,
    NEXT_PUBLIC_ENABLE_TESTNET: true,
    NEXT_PUBLIC_DEMO_MODE: true,
    NEXT_PUBLIC_GOOGLE_OAUTH_ENABLED: false,
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: undefined,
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
import { isPrivyConfigured } from '@/lib/config';

export const WALLET_PROVIDER = 'privy' as const;
export const BASE_MAINNET_CHAIN_ID = 8453 as const;
export const BASE_SEPOLIA_CHAIN_ID = 84532 as const;

export type WalletProviderState = {
  provider: typeof WALLET_PROVIDER;
  configured: boolean;
  missing: string[];
  notes: string[];
};

/**
 * Reports whether a real embedded-wallet provider is configured.
 * It never returns secret values.
 */
export function getWalletProviderState(): WalletProviderState {
  const missing: string[] = [];

  if (!process.env.NEXT_PUBLIC_PRIVY_APP_ID) {
    missing.push('NEXT_PUBLIC_PRIVY_APP_ID');
  }
  if (!process.env.PRIVY_APP_SECRET) {
    missing.push('PRIVY_APP_SECRET');
  }

  return {
    provider: WALLET_PROVIDER,
    configured: isPrivyConfigured(),
    missing,
    notes: [
      'Supabase Auth remains the primary identity provider.',
      'Privy custom JWT auth requires asymmetric Supabase JWT signing keys and a Privy plan with custom auth access.',
      'No wallet address is invented when the provider is not configured.',
    ],
  };
}

export type WalletProvisioningDecision =
  | { action: 'reuse'; reason: 'existing_ready_wallet' }
  | { action: 'retry'; reason: 'existing_pending_wallet' }
  | { action: 'provision'; reason: 'no_wallet_record' }
  | { action: 'blocked'; reason: 'provider_not_configured' }
  | { action: 'conflict'; reason: 'wallet_owned_by_another_user' };

/**
 * Pure decision helper used by the provisioning route/tests. The database also
 * enforces uniqueness on wallet_accounts.user_id, provider_wallet_id and
 * address, so repeated calls cannot create multiple wallets.
 */
export function decideWalletProvisioning(input: {
  providerConfigured: boolean;
  existingWallet?: {
    userId: string;
    address: string | null;
    status: 'not_configured' | 'pending' | 'ready' | 'failed' | 'disabled';
  } | null;
  requestingUserId: string;
}): WalletProvisioningDecision {
  if (!input.providerConfigured) {
    return { action: 'blocked', reason: 'provider_not_configured' };
  }

  if (input.existingWallet) {
    if (input.existingWallet.userId !== input.requestingUserId) {
      return { action: 'conflict', reason: 'wallet_owned_by_another_user' };
    }
    if (input.existingWallet.status === 'ready' && input.existingWallet.address) {
      return { action: 'reuse', reason: 'existing_ready_wallet' };
    }
    return { action: 'retry', reason: 'existing_pending_wallet' };
  }

  return { action: 'provision', reason: 'no_wallet_record' };
}

export function isValidEvmAddress(address: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(address);
}

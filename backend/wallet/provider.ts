import { isPrivyConfigured } from '@/lib/config';
import { assertPublicExtendedKeyOnly } from './xpub';

export type WalletProviderId =
  | 'hd_xpub_ledger'
  | 'turnkey'
  | 'privy'
  | 'cdp_server'
  | 'metamask_embedded';

export const WALLET_PROVIDER = 'hd_xpub_ledger' as const;
export const BASE_MAINNET_CHAIN_ID = 8453 as const;
export const BASE_SEPOLIA_CHAIN_ID = 84532 as const;

export type WalletProviderState = {
  provider: WalletProviderId;
  configured: boolean;
  signingEnabled: boolean;
  chainId: typeof BASE_SEPOLIA_CHAIN_ID;
  externalWalletConnectRequired: false;
  swapsSupported: false;
  missing: string[];
  notes: string[];
};

export function isXpubDepositDerivationConfigured(): boolean {
  const xpub = process.env.WALLET_HD_XPUB?.trim();
  if (!xpub) return false;
  try {
    assertPublicExtendedKeyOnly(xpub);
    return true;
  } catch {
    return false;
  }
}

/**
 * Reports whether an in-app wallet provisioning adapter is configured.
 * Strictly Base Sepolia (84532) during development, never requires external browser wallets,
 * never exposes swaps, and never returns secret values.
 */
function stripQuotes(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function getWalletProviderState(): WalletProviderState {
  const requested = (stripQuotes(process.env.IN_APP_WALLET_PROVIDER) || 'hd_xpub_ledger') as WalletProviderId;

  if (requested === 'hd_xpub_ledger') {
    const configured = isXpubDepositDerivationConfigured();
    return {
      provider: 'hd_xpub_ledger',
      configured,
      // Automated outbound signing remains fail-closed until isolated KMS/HSM/Turnkey/CDP enclave is approved.
      signingEnabled: false,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      externalWalletConnectRequired: false,
      swapsSupported: false,
      missing: configured ? [] : ['WALLET_HD_XPUB'],
      notes: [
        'Supabase Auth remains the sole identity provider; no MetaMask, WalletConnect, or external browser wallet connection is required.',
        'Unique Base Sepolia deposit addresses are derived deterministically from a public BIP-32 xpub (zero private keys in app or database).',
        'Automated withdrawals and external sends remain fail-closed until an isolated KMS/Turnkey/CDP signing service is explicitly approved.',
        'Token swaps are intentionally disabled.',
      ],
    };
  }

  if (requested === 'privy') {
    const missing: string[] = [];
    if (!process.env.NEXT_PUBLIC_PRIVY_APP_ID) missing.push('NEXT_PUBLIC_PRIVY_APP_ID');
    if (!process.env.PRIVY_APP_SECRET) missing.push('PRIVY_APP_SECRET');
    return {
      provider: 'privy',
      configured: isPrivyConfigured(),
      signingEnabled: false,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      externalWalletConnectRequired: false,
      swapsSupported: false,
      missing,
      notes: [
        'Privy custom JWT auth requires asymmetric Supabase JWT signing keys and explicit owner approval before activation.',
        'No wallet address is invented when the provider is not configured.',
      ],
    };
  }

  if (requested === 'turnkey') {
    const missing = ['TURNKEY_ORGANIZATION_ID','TURNKEY_API_PUBLIC_KEY','TURNKEY_API_PRIVATE_KEY'].filter((k)=>!stripQuotes(process.env[k]));
    const configured = missing.length === 0;
    return {
      provider: 'turnkey',
      configured,
      // Keep fail-closed until isolated Turnkey signing & quota enforcement are wired and approved.
      signingEnabled: false,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      externalWalletConnectRequired: false,
      swapsSupported: false,
      missing,
      notes: [
        'Turnkey sign-only mode on Base Sepolia; no Turnkey Transaction Management/broadcast service.',
        'Broadcast uses the app-configured Base Sepolia RPC after local verification.',
        'Enforce hard monthly signature cap before signing.',
      ],
    };
  }

  // CDP Server / MetaMask Embedded adapters remain unconfigured until explicitly approved.
  return {
    provider: requested,
    configured: false,
    signingEnabled: false,
    chainId: BASE_SEPOLIA_CHAIN_ID,
    externalWalletConnectRequired: false,
    swapsSupported: false,
    missing: [`${requested.toUpperCase()}_CREDENTIALS_PENDING_APPROVAL`],
    notes: [
      `Provider "${requested}" is not activated. No paid or external custody provider may be activated without explicit approval.`,
      'Token swaps are intentionally disabled.',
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

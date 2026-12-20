import { getSupabaseServiceClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import {
  BASE_SEPOLIA_CHAIN_ID,
  decideWalletProvisioning,
  getWalletProviderState,
  isValidEvmAddress,
  WALLET_PROVIDER,
} from '@backend/wallet/provider';
import { deriveBaseAddressFromXpub } from '@backend/wallet/xpub';
import { getTurnkeyConfig, TurnkeyApiError, turnkeyCreateSubOrganizationAndWallet } from '@backend/wallet/turnkey';
import { redactSensitive } from '@backend/signing/policy';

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

function formatSafeTurnkeyProvisioningError(err: unknown): string {
  const statusTag = err instanceof TurnkeyApiError ? `http_${err.status}: ` : '';
  const raw = (err instanceof Error ? err.message : 'unknown_error')
    .replace(/-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g, '[REDACTED_PEM]')
    .replace(/\b[a-fA-F0-9]{64,}\b/g, '[REDACTED_HEX]');
  const redacted = (redactSensitive(raw) ?? 'unknown_error')
    .replace(/\s+/g, ' ')
    .trim();
  return `turnkey_provisioning_failed: ${statusTag}${redacted}`.slice(0, 160);
}

const WALLET_SELECT = 'id, user_id, provider, provider_user_id, provider_wallet_id, address, chain_id, status';
const WALLET_LOOKUP_SELECT = `${WALLET_SELECT}, provider_sub_org_id, provider_wallet_account_id, provisioning_state`;

export type EnsuredWallet = {
  id: string;
  user_id: string;
  provider: string;
  provider_user_id?: string | null;
  provider_wallet_id?: string | null;
  provider_wallet_account_id?: string | null;
  provider_sub_org_id?: string | null;
  address: string | null;
  chain_id?: number;
  status: 'not_configured' | 'pending' | 'ready' | 'failed' | 'disabled';
  key_ref?: string | null;
  key_version?: number | null;
  signing_provider?: string | null;
  signing_enabled?: boolean | null;
  public_key?: string | null;
  provisioning_state?: string | null;
};

export type ProvisionInAppWalletResult = {
  ok: boolean;
  status: 'ready' | 'not_configured' | 'integration_pending' | 'error';
  wallet: EnsuredWallet | null;
  address: string | null;
  chainId: typeof BASE_SEPOLIA_CHAIN_ID;
  provider: string;
  message: string;
};

/**
 * Idempotently creates a wallet record for a user on Base Sepolia (84532).
 * Never fabricates an address when no real provider / xpub is configured.
 */
async function readWallet(userId: string): Promise<EnsuredWallet | null> {
  const service = getSupabaseServiceClient();
  const { data, error } = await service
    .from('wallet_accounts')
    .select(WALLET_SELECT)
    .eq('user_id', userId)
    .maybeSingle();
  if (error || !data) return null;
  return data as unknown as EnsuredWallet;
}

export async function ensureWalletRecord(
  userId: string,
  status: EnsuredWallet['status']
): Promise<EnsuredWallet | null> {
  if (!isSupabaseConfigured()) return null;

  try {
    const supabase = getSupabaseServiceClient();
    const providerState = getWalletProviderState();

    const { data: inserted, error: insertError } = await supabase
      .from('wallet_accounts')
      .upsert(
        {
          user_id: userId,
          provider: providerState.provider || WALLET_PROVIDER,
          chain_id: BASE_SEPOLIA_CHAIN_ID,
          status,
        },
        { onConflict: 'user_id', ignoreDuplicates: true }
      )
      .select(WALLET_SELECT)
      .maybeSingle();

    if (!insertError && inserted) return inserted as unknown as EnsuredWallet;
    return await readWallet(userId);
  } catch {
    return null;
  }
}

/**
 * Automatically and idempotently provisions a unique Base Sepolia (84532) in-app wallet
 * bound 1:1 to an authenticated Supabase user ID.
 *
 * - Never requires an external browser wallet connection (MetaMask/WalletConnect/Coinbase).
 * - Never stores private keys in Supabase, Vercel, or application memory.
 * - Uses public BIP-32 xpub derivation when WALLET_HD_XPUB is configured; otherwise records
 *   an honest `not_configured` wallet row without fabricating addresses.
 */
export async function provisionInAppWalletForUser(userId: string): Promise<ProvisionInAppWalletResult> {
  const providerState = getWalletProviderState();

  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      status: 'not_configured',
      wallet: null,
      address: null,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      provider: providerState.provider,
      message: 'Supabase is not configured.',
    };
  }

  try {
    const service = getSupabaseServiceClient();
    const initialLookup = await (service.from('wallet_accounts') as any)
      .select(WALLET_LOOKUP_SELECT)
      .eq('user_id', userId)
      .maybeSingle();
    const fallbackLookup =
      initialLookup.error &&
      /provider_sub_org_id|provider_wallet_account_id|provisioning_state/i.test(initialLookup.error.message ?? '')
        ? await service
            .from('wallet_accounts')
            .select(WALLET_SELECT)
            .eq('user_id', userId)
            .maybeSingle()
        : null;
    const existing = (fallbackLookup ? fallbackLookup.data : initialLookup.data) as EnsuredWallet | null;
    const lookupError = fallbackLookup ? fallbackLookup.error : initialLookup.error;

    if (lookupError || existing?.status === 'disabled' || (existing && existing.chain_id !== BASE_SEPOLIA_CHAIN_ID)) {
      throw new Error('Wallet unavailable');
    }
    if (existing?.address && (existing.provider !== providerState.provider || existing.status !== 'ready')) {
      throw new Error('Existing address requires reconciliation');
    }
    async function checkBinding(wallet: EnsuredWallet | null, expected: string) {
      if (!wallet || wallet.user_id !== userId || wallet.status !== 'ready' || wallet.chain_id !== BASE_SEPOLIA_CHAIN_ID ||
          wallet.provider !== providerState.provider || !isValidEvmAddress(expected) || /^0x0{40}$/i.test(expected) ||
          wallet.address?.toLowerCase() !== expected.toLowerCase()) throw new Error('Wallet binding mismatch');
      const { data, error } = await service.from('usdc_deposit_addresses' as any)
        .select('deposit_address, key_provider').eq('user_id', userId).eq('chain_id', BASE_SEPOLIA_CHAIN_ID)
        .single<{ deposit_address: string; key_provider: string }>();
      if (error || data?.key_provider !== wallet.provider || data.deposit_address.toLowerCase() !== expected.toLowerCase()) {
        throw new Error('Deposit address requires reconciliation');
      }
    }

    const decision = decideWalletProvisioning({
      providerConfigured: providerState.configured,
      requestingUserId: userId,
      existingWallet: existing
        ? {
            userId: existing.user_id,
            address: existing.address,
            status: existing.status,
          }
        : null,
    });

    if (decision.action === 'reuse' && existing?.address) {
      await checkBinding(existing as EnsuredWallet, existing.address);
      return {
        ok: true,
        status: 'ready',
        wallet: existing as EnsuredWallet,
        address: existing.address,
        chainId: BASE_SEPOLIA_CHAIN_ID,
        provider: existing.provider,
        message: 'Existing in-app Base Sepolia wallet ready.',
      };
    }

    if (decision.action === 'blocked') {
      const wallet = await ensureWalletRecord(userId, 'not_configured');
      return {
        ok: false,
        status: 'not_configured',
        wallet,
        address: wallet?.address ?? null,
        chainId: BASE_SEPOLIA_CHAIN_ID,
        provider: providerState.provider,
        message:
          'In-app wallet address derivation is not configured yet (set WALLET_HD_XPUB for zero-key deposit addresses or activate an approved enclave provider).',
      };
    }

    if (decision.action === 'conflict') {
      return {
        ok: false,
        status: 'error',
        wallet: null,
        address: null,
        chainId: BASE_SEPOLIA_CHAIN_ID,
        provider: providerState.provider,
        message: 'Wallet ownership conflict detected.',
      };
    }

    if (providerState.provider === 'turnkey') {
      // Turnkey branch: real API call only when explicitly configured. Never fabricates addresses.
      // Existing ready addresses are reused and never replaced.
      if (existing?.address && isValidEvmAddress(existing.address)) {
        await checkBinding(existing as EnsuredWallet, existing.address);
        return {
          ok: true,
          status: 'ready',
          wallet: existing as EnsuredWallet,
          address: existing.address,
          chainId: BASE_SEPOLIA_CHAIN_ID,
          provider: existing.provider,
          message: 'Existing in-app Base Sepolia wallet ready.',
        };
      }
      const cfg = getTurnkeyConfig();
      const rootPublicKey = stripQuotes(process.env.TURNKEY_ROOT_USER_API_PUBLIC_KEY) || cfg?.apiPublicKey;
      const rootUserName = stripQuotes(process.env.TURNKEY_ROOT_USER_NAME) || 'CFL Wallet Root';
      const rootApiKeyName = stripQuotes(process.env.TURNKEY_ROOT_USER_API_KEY_NAME) || 'CFL Wallet Root Key';
      const provisioningEnabled = stripQuotes(process.env.TURNKEY_PROVISIONING_ENABLED) === 'true';
      if (!provisioningEnabled) {
        const wallet = await ensureWalletRecord(userId, 'pending');
        return { ok: false, status: 'integration_pending', wallet, address: wallet?.address ?? null, chainId: BASE_SEPOLIA_CHAIN_ID, provider: providerState.provider,
          message: 'Turnkey provisioning is implemented but disabled (set TURNKEY_PROVISIONING_ENABLED=true only after approval and migration review).' };
      }
      if (!cfg || !rootPublicKey) {
        const wallet = await ensureWalletRecord(userId, 'not_configured');
        return { ok: false, status: 'not_configured', wallet, address: wallet?.address ?? null, chainId: BASE_SEPOLIA_CHAIN_ID, provider: providerState.provider,
          message: 'Turnkey is selected but required server credentials are not configured.' };
      }
      const hasPartialTurnkeyRefs = Boolean(
        existing?.provider === 'turnkey' &&
        (existing.status === 'pending' || existing.status === 'failed') &&
        (existing.provider_wallet_id ||
          existing.provider_sub_org_id ||
          existing.provider_user_id ||
          existing.provisioning_state === 'provisioned')
      );
      if (hasPartialTurnkeyRefs) {
        // Partial prior provisioning detected; do not create a duplicate sub-org/wallet.
        return { ok: false, status: 'integration_pending', wallet: existing, address: existing?.address ?? null, chainId: BASE_SEPOLIA_CHAIN_ID, provider: providerState.provider,
          message: 'Turnkey wallet provisioning is partially complete and requires reconciliation; no duplicate sub-organization was created.' };
      }

      const { data: existingDeposit, error: existingDepositErr } = await service
        .from('usdc_deposit_addresses' as any)
        .select('deposit_address')
        .eq('user_id', userId)
        .eq('chain_id', BASE_SEPOLIA_CHAIN_ID)
        .maybeSingle<{ deposit_address: string }>();
      if (existingDepositErr || existingDeposit?.deposit_address) {
        return {
          ok: false,
          status: 'error',
          wallet: existing,
          address: null,
          chainId: BASE_SEPOLIA_CHAIN_ID,
          provider: providerState.provider,
          message: existingDeposit?.deposit_address
            ? 'Existing deposit address requires reconciliation; no duplicate Turnkey sub-organization was created.'
            : 'Unable to verify existing deposit address before Turnkey provisioning.',
        };
      }

      // Acquire an atomic DB provisioning lease when migration 20261218000013 is applied
      // so concurrent requests cannot create duplicate Turnkey sub-organizations.
      let usedLeaseRpc = false;
      let claimedLeaseId: string | null = null;
      const claimRes = await (service.rpc as any)('claim_turnkey_wallet_provisioning', {
        p_user_id: userId,
        p_lease_seconds: 60,
      });
      if (!claimRes.error && claimRes.data && typeof claimRes.data === 'object') {
        usedLeaseRpc = true;
        const outcome = String((claimRes.data as { outcome?: string }).outcome || '');
        const rawLeaseId = (claimRes.data as { leaseId?: unknown }).leaseId;
        claimedLeaseId = typeof rawLeaseId === 'string' && rawLeaseId.trim() ? rawLeaseId.trim() : null;
        if (outcome === 'ready') {
          const existingReady = await readWallet(userId);
          if (existingReady?.address) {
            await checkBinding(existingReady, existingReady.address);
            return {
              ok: true,
              status: 'ready',
              wallet: existingReady,
              address: existingReady.address,
              chainId: BASE_SEPOLIA_CHAIN_ID,
              provider: 'turnkey',
              message: 'Existing in-app Base Sepolia wallet ready.',
            };
          }
        }
        if (outcome === 'disabled') {
          throw new Error('Wallet unavailable');
        }
        if (outcome === 'in_progress') {
          return {
            ok: false,
            status: 'integration_pending',
            wallet: await readWallet(userId),
            address: null,
            chainId: BASE_SEPOLIA_CHAIN_ID,
            provider: providerState.provider,
            message: 'Turnkey wallet provisioning is already in progress; retry shortly.',
          };
        }
        if (outcome === 'reconcile') {
          return {
            ok: false,
            status: 'integration_pending',
            wallet: await readWallet(userId),
            address: null,
            chainId: BASE_SEPOLIA_CHAIN_ID,
            provider: providerState.provider,
            message: 'Turnkey wallet provisioning requires reconciliation; no duplicate sub-organization was created.',
          };
        }
        if (outcome !== 'claimed') {
          return {
            ok: false,
            status: 'error',
            wallet: existing,
            address: null,
            chainId: BASE_SEPOLIA_CHAIN_ID,
            provider: providerState.provider,
            message: 'Unable to claim Turnkey wallet provisioning lock.',
          };
        }
      } else if (
        claimRes.error &&
        !/Could not find the function|does not exist|42883/i.test(String(claimRes.error.message || claimRes.error.code || ''))
      ) {
        return {
          ok: false,
          status: 'error',
          wallet: existing,
          address: null,
          chainId: BASE_SEPOLIA_CHAIN_ID,
          provider: providerState.provider,
          message: 'Unable to claim Turnkey wallet provisioning lock.',
        };
      }

      if (!usedLeaseRpc) {
        // Fallback path when migration 20261218000013 is not yet applied.
        const { error: pendingErr } = await (service.from('wallet_accounts') as any).upsert({
          user_id: userId,
          provider: 'turnkey',
          chain_id: BASE_SEPOLIA_CHAIN_ID,
          status: 'pending',
        }, { onConflict: 'user_id' });
        if (pendingErr) {
          return { ok: false, status: 'error', wallet: existing, address: null, chainId: BASE_SEPOLIA_CHAIN_ID, provider: providerState.provider,
            message: 'Unable to persist pending wallet state before Turnkey provisioning.' };
        }
      }

      let provision;
      try {
        provision = await turnkeyCreateSubOrganizationAndWallet({
          cfg,
          userId,
          label: `cfl-${userId.slice(0, 8)}`,
          walletName: `cfl-wallet-${userId.slice(0, 8)}`,
          rootUsers: [{
            userName: rootUserName,
            apiKeys: [{ apiKeyName: rootApiKeyName, publicKey: rootPublicKey, curveType: 'API_KEY_CURVE_P256' }],
          }],
          rootQuorumThreshold: 1,
        });
      } catch (err) {
        const safeError = formatSafeTurnkeyProvisioningError(err);
        console.error('[WalletProvision][Turnkey]', safeError);
        const failPatch: Record<string, unknown> = usedLeaseRpc
          ? {
              status: 'failed',
              provisioning_state: 'failed',
              last_error: safeError,
              provisioning_lease_id: null,
              provisioning_lease_expires_at: null,
            }
          : { status: 'failed', last_error: safeError };
        const updateQuery = (service.from('wallet_accounts') as any).update(failPatch).eq('user_id', userId);
        if (usedLeaseRpc && claimedLeaseId && typeof updateQuery?.eq === 'function') {
          await updateQuery.eq('provisioning_lease_id', claimedLeaseId);
        } else {
          await updateQuery;
        }
        return { ok: false, status: 'error', wallet: await readWallet(userId), address: null, chainId: BASE_SEPOLIA_CHAIN_ID, provider: providerState.provider,
          message: 'Turnkey wallet provisioning failed. No address was assigned.' };
      }

      // Record public Turnkey refs while still pending so retries cannot spawn duplicate sub-orgs if binding fails.
      const pendingRefs: Record<string, unknown> = {
        provider: 'turnkey',
        provider_user_id: provision.subOrganizationId,
        provider_sub_org_id: provision.subOrganizationId,
        provider_wallet_id: provision.walletId,
        provider_root_user_id: provision.rootUserIds?.[0] ?? null,
        chain_id: BASE_SEPOLIA_CHAIN_ID,
        status: 'pending',
        key_version: provision.keyVersion ? Number(provision.keyVersion) : null,
        signing_provider: 'turnkey',
        signing_enabled: false,
      };
      const { error: refErr } = await (service.from('wallet_accounts') as any).update(pendingRefs).eq('user_id', userId);
      if (refErr) {
        await (service.from('wallet_accounts') as any).update({
          provider: 'turnkey', provider_user_id: provision.subOrganizationId, provider_wallet_id: provision.walletId,
          chain_id: BASE_SEPOLIA_CHAIN_ID, status: 'pending',
        }).eq('user_id', userId);
      }

      // Bind the Turnkey address in usdc_deposit_addresses and initialize ledger accounts atomically.
      const { data: assignedAddr, error: assignErr } = await (service.rpc as any)('assign_user_deposit_address', {
        p_user_id: userId,
        p_deposit_address: provision.address,
        p_key_provider: 'turnkey',
        p_derivation_ref: provision.walletId,
      });
      if (assignErr || typeof assignedAddr !== 'string' || assignedAddr.toLowerCase() !== provision.address.toLowerCase()) {
        const bindFailPatch: Record<string, unknown> = usedLeaseRpc
          ? { status: 'pending', last_error: 'turnkey_deposit_binding_failed', provisioning_lease_id: null, provisioning_lease_expires_at: null }
          : { status: 'pending', last_error: 'turnkey_deposit_binding_failed' };
        await (service.from('wallet_accounts') as any).update(bindFailPatch).eq('user_id', userId);
        return {
          ok: false,
          status: 'error',
          wallet: await readWallet(userId),
          address: null,
          chainId: BASE_SEPOLIA_CHAIN_ID,
          provider: providerState.provider,
          message: 'Turnkey wallet was created but deposit address binding failed. Reconciliation required; no duplicate sub-organization was created.',
        };
      }

      // Best-effort extended metadata (columns added by migrations 20261214000012 / 20261218000013).
      try {
        const extended: Record<string, unknown> = {
          provider_wallet_account_id: provision.walletAccountId || null,
          provider_sub_org_id: provision.subOrganizationId,
          provisioning_state: 'provisioned',
          provisioned_at: new Date().toISOString(),
          last_error: null,
        };
        if (usedLeaseRpc) {
          extended.provider_root_user_id = provision.rootUserIds?.[0] ?? null;
          extended.provisioning_lease_id = null;
          extended.provisioning_lease_expires_at = null;
        }
        await (service.from('wallet_accounts') as any).update(extended).eq('user_id', userId);
      } catch {}

      const refreshed = await readWallet(userId);
      await checkBinding(refreshed, assignedAddr);
      return { ok: true, status: 'ready', wallet: refreshed, address: assignedAddr, chainId: BASE_SEPOLIA_CHAIN_ID, provider: 'turnkey',
        message: 'Turnkey in-app wallet provisioned (signing remains fail-closed until approved).' };
    }

    if (providerState.provider !== 'hd_xpub_ledger') {
      await ensureWalletRecord(userId, 'pending');
      return {
        ok: false,
        status: 'integration_pending',
        wallet: (existing as EnsuredWallet | null) ?? null,
        address: null,
        chainId: BASE_SEPOLIA_CHAIN_ID,
        provider: providerState.provider,
        message: `External wallet provider \"${providerState.provider}\" requires explicit approval and server-side integration activation.`,
      };
    }

    const xpub = process.env.WALLET_HD_XPUB?.trim();
    if (!xpub) {
      const wallet = await ensureWalletRecord(userId, 'not_configured');
      return {
        ok: false,
        status: 'not_configured',
        wallet,
        address: null,
        chainId: BASE_SEPOLIA_CHAIN_ID,
        provider: providerState.provider,
        message: 'WALLET_HD_XPUB is not set.',
      };
    }

    // A row count can reuse an index after deletion or concurrent provisioning.
    const { data: seqIndex, error: seqErr } = await (service.rpc as any)('next_usdc_deposit_derivation_index');
    if (seqErr || !Number.isSafeInteger(seqIndex) || seqIndex < 0) throw new Error('Derivation sequence unavailable');
    const derived = deriveBaseAddressFromXpub(xpub, seqIndex);

    // Only the atomic assignment RPC may create a deposit address.
    const { data: assignedAddr, error: assignErr } = await (service.rpc as any)('assign_user_deposit_address', {
      p_user_id: userId,
      p_deposit_address: derived.address,
      p_key_provider: 'hd_xpub_ledger',
      p_derivation_ref: derived.derivationPath,
    });

    if (!assignErr && typeof assignedAddr === 'string') {
      const { data: refreshed } = await service
        .from('wallet_accounts')
        .select('id, user_id, provider, address, chain_id, status')
        .eq('user_id', userId)
        .maybeSingle();

      await checkBinding(refreshed as EnsuredWallet | null, assignedAddr);
      return {
        ok: true,
        status: 'ready',
        wallet: (refreshed as EnsuredWallet | null) ?? null,
        address: assignedAddr,
        chainId: BASE_SEPOLIA_CHAIN_ID,
        provider: 'hd_xpub_ledger',
        message: 'Unique Base Sepolia in-app wallet provisioned.',
      };
    }

    throw new Error('Deposit assignment unavailable');
  } catch {
    return {
      ok: false,
      status: 'error',
      wallet: null,
      address: null,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      provider: providerState.provider,
      message: 'Unable to verify the wallet and deposit address binding. Please contact support.',
    };
  }
}

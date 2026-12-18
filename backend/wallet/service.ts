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
import { getTurnkeyConfig, turnkeyCreateSubOrganizationAndWallet } from '@backend/wallet/turnkey';

const WALLET_SELECT = 'id, user_id, provider, provider_user_id, provider_wallet_id, address, chain_id, status';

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
    const { data: existing, error: lookupError } = await service
      .from('wallet_accounts')
      .select('id, user_id, provider, address, chain_id, status')
      .eq('user_id', userId)
      .maybeSingle();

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
      const rootPublicKey = process.env.TURNKEY_ROOT_USER_API_PUBLIC_KEY?.trim() || cfg?.apiPublicKey;
      const rootUserName = process.env.TURNKEY_ROOT_USER_NAME?.trim() || 'CFL Wallet Root';
      const rootApiKeyName = process.env.TURNKEY_ROOT_USER_API_KEY_NAME?.trim() || 'CFL Wallet Root Key';
      const provisioningEnabled = process.env.TURNKEY_PROVISIONING_ENABLED === 'true';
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
      const existingAny = existing as any;
      if (existingAny?.status === 'pending' && (existingAny.provider_wallet_id || existingAny.provider_sub_org_id)) {
        // Partial prior provisioning detected; do not create a duplicate sub-org/wallet.
        return { ok: false, status: 'integration_pending', wallet: existing as EnsuredWallet, address: existingAny.address ?? null, chainId: BASE_SEPOLIA_CHAIN_ID, provider: providerState.provider,
          message: 'Turnkey wallet provisioning is partially complete and requires reconciliation; no duplicate sub-organization was created.' };
      }

      // Mark pending before remote call (best-effort idempotency marker). Reuse existing row.
      await (service.from('wallet_accounts') as any).upsert({
        user_id: userId,
        provider: 'turnkey',
        chain_id: BASE_SEPOLIA_CHAIN_ID,
        status: 'pending',
      }, { onConflict: 'user_id' });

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
      } catch (e) {
        await (service.from('wallet_accounts') as any).update({ status: 'failed', last_error: 'turnkey_provisioning_failed' }).eq('user_id', userId);
        return { ok: false, status: 'error', wallet: await readWallet(userId), address: null, chainId: BASE_SEPOLIA_CHAIN_ID, provider: providerState.provider,
          message: 'Turnkey wallet provisioning failed. No address was assigned.' };
      }

      // Persist public metadata only. Never store private keys.
      const update: Record<string, unknown> = {
        provider: 'turnkey',
        provider_user_id: provision.subOrganizationId,
        provider_wallet_id: provision.walletId,
        address: provision.address,
        chain_id: BASE_SEPOLIA_CHAIN_ID,
        status: 'ready',
        key_version: provision.keyVersion ? Number(provision.keyVersion) : null,
        signing_provider: 'turnkey',
        signing_enabled: false,
        last_error: null,
      };
      // Optional columns added by pending migration; ignore schema-cache errors by retrying minimal update.
      const { error: upErr } = await (service.from('wallet_accounts') as any).update(update).eq('user_id', userId);
      if (upErr) {
        await (service.from('wallet_accounts') as any).update({
          provider: 'turnkey', provider_user_id: provision.subOrganizationId, provider_wallet_id: provision.walletId,
          address: provision.address, chain_id: BASE_SEPOLIA_CHAIN_ID, status: 'ready', last_error: null,
        }).eq('user_id', userId);
      }
      // Best-effort extended metadata (columns may not exist in current production schema).
      try {
        await (service.from('wallet_accounts') as any).update({
          provider_wallet_account_id: provision.walletAccountId || null,
          provider_sub_org_id: provision.subOrganizationId,
          provisioning_state: 'provisioned',
          provisioned_at: new Date().toISOString(),
        }).eq('user_id', userId);
      } catch {}

      const refreshed = await readWallet(userId);
      if (!refreshed?.address || refreshed.address.toLowerCase() !== provision.address.toLowerCase()) {
        return { ok: false, status: 'error', wallet: refreshed, address: refreshed?.address ?? null, chainId: BASE_SEPOLIA_CHAIN_ID, provider: providerState.provider,
          message: 'Turnkey wallet was created but local binding verification failed. No existing address was replaced.' };
      }
      return { ok: true, status: 'ready', wallet: refreshed, address: refreshed.address, chainId: BASE_SEPOLIA_CHAIN_ID, provider: 'turnkey',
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

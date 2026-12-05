import { getSupabaseServiceClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import { WALLET_PROVIDER } from '@backend/wallet/provider';

export type EnsuredWallet = {
  id: string;
  user_id: string;
  provider: string;
  address: string | null;
  status: 'not_configured' | 'pending' | 'ready' | 'failed' | 'disabled';
};

/**
 * Idempotently creates a wallet record for a user. This never creates an address;
 * addresses are only written after a real provider returns one. The unique
 * constraint on user_id prevents duplicate wallets.
 */
export async function ensureWalletRecord(
  userId: string,
  status: EnsuredWallet['status']
): Promise<EnsuredWallet | null> {
  if (!isSupabaseConfigured()) return null;

  try {
    const supabase = getSupabaseServiceClient();

    const { data: inserted, error: insertError } = await supabase
      .from('wallet_accounts')
      .upsert(
        {
          user_id: userId,
          provider: WALLET_PROVIDER,
          chain_id: 8453,
          status,
        },
        { onConflict: 'user_id', ignoreDuplicates: true }
      )
      .select('id, user_id, provider, address, status')
      .maybeSingle();

    if (!insertError && inserted) {
      return inserted as EnsuredWallet;
    }

    const { data: existing, error: readError } = await supabase
      .from('wallet_accounts')
      .select('id, user_id, provider, address, status')
      .eq('user_id', userId)
      .maybeSingle();

    if (readError) return null;
    return (existing as EnsuredWallet | null) ?? null;
  } catch {
    return null;
  }
}

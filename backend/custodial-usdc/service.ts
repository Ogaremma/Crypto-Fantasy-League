import 'server-only';

import { getSupabaseServerClient, getSupabaseServiceClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import {
  BASE_SEPOLIA_CHAIN_ID,
  fetchVerifiedBaseSepoliaUsdcTransfers,
  verifyBaseSepoliaUsdcDepositEvent,
} from '@/lib/custodial-usdc';
import { safeParseBigInt } from '@/lib/formatters';

export interface CustodialUsdcWithdrawalRow {
  id: string;
  destinationAddress: string;
  amountBaseUnits: bigint;
  status: string;
  txHash: string | null;
  failureReason: string | null;
  createdAt: string;
}

export interface CustodialUsdcWalletSnapshot {
  configured: boolean;
  schemaAvailable: boolean;
  signingEnabled: false;
  chainId: typeof BASE_SEPOLIA_CHAIN_ID;
  availableBaseUnits: bigint;
  reservedBaseUnits: bigint;
  withdrawalPendingBaseUnits: bigint;
  depositAddress: string | null;
  withdrawals: CustodialUsdcWithdrawalRow[];
  error: string | null;
}

export async function loadCustodialUsdcWalletForCurrentUser(): Promise<CustodialUsdcWalletSnapshot> {
  const empty: CustodialUsdcWalletSnapshot = {
    configured: isSupabaseConfigured(),
    schemaAvailable: false,
    signingEnabled: false,
    chainId: BASE_SEPOLIA_CHAIN_ID,
    availableBaseUnits: 0n,
    reservedBaseUnits: 0n,
    withdrawalPendingBaseUnits: 0n,
    depositAddress: null,
    withdrawals: [],
    error: null,
  };

  if (!isSupabaseConfigured()) return empty;

  try {
    const supabase = await getSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return empty;

    const { data, error } = await (supabase.rpc as any)('get_my_usdc_wallet');
    if (error) {
      // Gracefully report when migration 20261209000002 is not yet applied on production.
      const msg = error.message || '';
      if (msg.includes('Could not find the function') || msg.includes('does not exist')) {
        return { ...empty, schemaAvailable: false };
      }
      return { ...empty, error: `Unable to load custodial USDC wallet: ${msg}` };
    }

    const withdrawals: CustodialUsdcWithdrawalRow[] = Array.isArray(data?.withdrawals)
      ? data.withdrawals.map((w: any) => ({
          id: String(w.id),
          destinationAddress: String(w.destinationAddress),
          amountBaseUnits: safeParseBigInt(w.amountBaseUnits),
          status: String(w.status),
          txHash: w.txHash ?? null,
          failureReason: w.failureReason ?? null,
          createdAt: String(w.createdAt),
        }))
      : [];

    return {
      configured: true,
      schemaAvailable: true,
      signingEnabled: false,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      availableBaseUnits: safeParseBigInt(data?.availableBaseUnits),
      reservedBaseUnits: safeParseBigInt(data?.reservedBaseUnits),
      withdrawalPendingBaseUnits: safeParseBigInt(data?.withdrawalPendingBaseUnits),
      depositAddress: data?.depositAddress ?? null,
      withdrawals,
      error: null,
    };
  } catch (err) {
    return {
      ...empty,
      error: err instanceof Error ? err.message : 'Unable to load custodial USDC wallet.',
    };
  }
}

/**
 * Verifies a Base Sepolia USDC deposit directly against the Base Sepolia RPC
 * and credits the user's custodial account atomically.
 * Never trusts client-submitted amounts or unverified transaction hashes.
 */
export async function verifyAndCreditBaseSepoliaDeposit(input: {
  txHash: `0x${string}`;
  recipientUserId: string;
}): Promise<{ ok: true; creditedCount: number; journalIds: string[] } | { ok: false; error: string }> {
  try {
    const service = getSupabaseServiceClient();
    const { data: addrRow, error: addrErr } = await service
      .from('usdc_deposit_addresses' as any)
      .select('deposit_address')
      .eq('user_id', input.recipientUserId)
      .maybeSingle<{ deposit_address: string }>();

    if (addrErr || !addrRow?.deposit_address) {
      return { ok: false, error: 'No Base Sepolia deposit address is assigned to this user.' };
    }

    const transfers = await fetchVerifiedBaseSepoliaUsdcTransfers(
      input.txHash,
      addrRow.deposit_address as `0x${string}`
    );

    if (transfers.length === 0) {
      return { ok: false, error: 'No Base Sepolia native USDC Transfer logs found in that transaction.' };
    }

    const journalIds: string[] = [];
    for (const transfer of transfers) {
      const check = verifyBaseSepoliaUsdcDepositEvent(transfer);
      if (!check.valid) continue;

      const { data: journalId, error: creditErr } = await (service.rpc as any)('credit_verified_usdc_deposit', {
        p_chain_id: transfer.chainId,
        p_token_address: transfer.tokenAddress,
        p_tx_hash: transfer.txHash,
        p_log_index: transfer.logIndex,
        p_block_number: Number(transfer.blockNumber),
        p_from_address: transfer.fromAddress,
        p_to_address: transfer.toAddress,
        p_recipient_user_id: input.recipientUserId,
        p_amount_base_units: Number(transfer.amountBaseUnits),
        p_confirmations: transfer.confirmations,
      });

      if (creditErr) {
        return { ok: false, error: creditErr.message };
      }
      if (journalId) journalIds.push(String(journalId));
    }

    if (journalIds.length === 0) {
      return {
        ok: false,
        error: 'Transaction did not contain a confirmed Base Sepolia USDC transfer matching this user deposit address.',
      };
    }

    return { ok: true, creditedCount: journalIds.length, journalIds };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Deposit verification failed.' };
  }
}

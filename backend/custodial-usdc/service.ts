import 'server-only';

import { getSupabaseServerClient, getSupabaseServiceClient } from '@backend/supabase/server';
import { getCurrentUser } from '@backend/auth/guards';
import { provisionInAppWalletForUser } from '@backend/wallet/service';
import { assertTestnetOnly, isSupabaseConfigured } from '@/lib/config';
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

export interface CustodialUsdcTransactionRow {
  id: string;
  entryType: string;
  direction: 'debit' | 'credit';
  amountBaseUnits: bigint;
  balanceAfterBaseUnits: bigint;
  competitionId: string | null;
  txHash: string | null;
  createdAt: string;
}

export interface CustodialUsdcPrizeClaimRow {
  id: string;
  competitionId: string;
  competitionName: string | null;
  amountBaseUnits: bigint;
  status: string;
  creditStatus: string;
  claimTxHash: string | null;
  claimedAt: string | null;
  creditedAt: string | null;
  creditError: string | null;
}

export interface CustodialUsdcWalletSnapshot {
  configured: boolean;
  schemaAvailable: boolean;
  signingEnabled: false;
  swapsSupported: false;
  chainId: typeof BASE_SEPOLIA_CHAIN_ID;
  availableBaseUnits: bigint;
  reservedBaseUnits: bigint;
  withdrawalPendingBaseUnits: bigint;
  depositAddress: string | null;
  walletProvisionStatus?: 'ready' | 'not_configured' | 'integration_pending' | 'error' | null;
  walletProvisionMessage?: string | null;
  withdrawals: CustodialUsdcWithdrawalRow[];
  transactions: CustodialUsdcTransactionRow[];
  prizeClaims: CustodialUsdcPrizeClaimRow[];
  error: string | null;
}

export async function loadCustodialUsdcWalletForCurrentUser(): Promise<CustodialUsdcWalletSnapshot> {
  const empty: CustodialUsdcWalletSnapshot = {
    configured: isSupabaseConfigured(),
    schemaAvailable: false,
    signingEnabled: false,
    swapsSupported: false,
    chainId: BASE_SEPOLIA_CHAIN_ID,
    availableBaseUnits: 0n,
    reservedBaseUnits: 0n,
    withdrawalPendingBaseUnits: 0n,
    depositAddress: null,
    withdrawals: [],
    transactions: [],
    prizeClaims: [],
    error: null,
  };

  if (!isSupabaseConfigured()) return empty;

  try {
    const user = await getCurrentUser();
    if (!user) return empty;
    const supabase = await getSupabaseServerClient();

    // Run wallet provisioning check (verified emails only, matching POST /api/wallet/provision)
    // and custodial ledger RPC in parallel.
    const [provisioned, rpcRes] = await Promise.all([
      user.email_confirmed_at ? provisionInAppWalletForUser(user.id).catch(() => null) : Promise.resolve(null),
      (supabase.rpc as any)('get_my_usdc_wallet'),
    ]);
    const { data, error } = rpcRes;
    if (error) {
      // Gracefully report when migration 20261209000002 is not yet applied on production.
      const msg = error.message || '';
      if (msg.includes('Could not find the function') || msg.includes('does not exist')) {
        return {
          ...empty,
          schemaAvailable: false,
          depositAddress: provisioned?.address ?? null,
        };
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

    const transactions: CustodialUsdcTransactionRow[] = Array.isArray(data?.transactions)
      ? data.transactions.map((t: any) => ({
          id: String(t.id),
          entryType: String(t.entryType),
          direction: t.direction === 'debit' ? 'debit' : 'credit',
          amountBaseUnits: safeParseBigInt(t.amountBaseUnits),
          balanceAfterBaseUnits: safeParseBigInt(t.balanceAfterBaseUnits),
          competitionId: t.competitionId ?? null,
          txHash: t.txHash ?? null,
          createdAt: String(t.createdAt),
        }))
      : [];

    const prizeClaims: CustodialUsdcPrizeClaimRow[] = [];
    try {
      const withCredit = await supabase
        .from('competition_prize_claims')
        .select(
          'id,competition_id,amount_base_units,status,credit_status,claim_tx_hash,claimed_at,credited_at,credit_error,created_at,competitions(name)'
        )
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(25);
      const creditFallback =
        withCredit.error && /credit_status|credited_at|credit_error/i.test(withCredit.error.message)
          ? await supabase
              .from('competition_prize_claims')
              .select(
                'id,competition_id,amount_base_units,status,claim_tx_hash,claimed_at,created_at,competitions(name)'
              )
              .eq('user_id', user.id)
              .order('created_at', { ascending: false })
              .limit(25)
          : null;
      const claimRows = (creditFallback?.data ?? withCredit.data ?? []) as any[];
      for (const c of claimRows) {
        const comp = Array.isArray(c.competitions) ? c.competitions[0] : c.competitions;
        prizeClaims.push({
          id: String(c.id),
          competitionId: String(c.competition_id),
          competitionName: comp?.name ?? null,
          amountBaseUnits: safeParseBigInt(c.amount_base_units),
          status: String(c.status),
          creditStatus: String(c.credit_status ?? 'not_credited'),
          claimTxHash: c.claim_tx_hash ?? null,
          claimedAt: c.claimed_at ?? null,
          creditedAt: c.credited_at ?? null,
          creditError: c.credit_error ?? null,
        });
      }
    } catch {
      // Prize-claim history is additive; wallet still renders if the pending migration is absent.
    }

    return {
      configured: true,
      schemaAvailable: true,
      signingEnabled: false,
      swapsSupported: false,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      availableBaseUnits: safeParseBigInt(data?.availableBaseUnits),
      reservedBaseUnits: safeParseBigInt(data?.reservedBaseUnits),
      withdrawalPendingBaseUnits: safeParseBigInt(data?.withdrawalPendingBaseUnits),
      depositAddress: data?.depositAddress ?? provisioned?.address ?? null,
      walletProvisionStatus: provisioned?.status ?? (data?.depositAddress ? 'ready' : null),
      walletProvisionMessage: provisioned && !provisioned.ok ? provisioned.message : null,
      withdrawals,
      transactions,
      prizeClaims,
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
    assertTestnetOnly('Base Sepolia USDC deposit verification');
    if (!/^0x[a-fA-F0-9]{64}$/.test(input.txHash)) {
      return { ok: false, error: 'Invalid Base Sepolia transaction hash.' };
    }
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
        p_amount_base_units: transfer.amountBaseUnits.toString(),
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

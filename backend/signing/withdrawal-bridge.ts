import 'server-only';

import { getAddress, isAddress } from 'viem';
import { getSupabaseServiceClient } from '@backend/supabase/server';
import { createIntentRecord, getIntentByIdempotency, type ChainTxIntentRow } from '@backend/signing/intent-store';
import { DEFAULT_MAX_USDC_TRANSFER_BASE_UNITS, redactSensitive } from '@backend/signing/policy';
import type { RelayerTxIntent } from '@backend/signing/types';
import { assertTestnetOnly, isSupabaseConfigured } from '@/lib/config';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS, MIN_DEPOSIT_CONFIRMATIONS } from '@/lib/custodial-usdc';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ZERO_ADDRESS = /^0x0{40}$/i;

export function isTreasuryWithdrawalBridgeEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.TREASURY_WITHDRAWAL_BRIDGE_ENABLED === 'true';
}

export interface EnqueueWithdrawalIntentResult {
  ok: boolean;
  intent?: ChainTxIntentRow;
  created?: boolean;
  status?: number;
  error?: string;
}

/**
 * Bridges a reserved MFA-verified `usdc_withdrawals` row into a `chain_tx_intents` row
 * consumable by the isolated `workers/treasury-signer` Cloudflare Worker.
 *
 * - Never broadcasts or modifies `usdc_withdrawals.status` to `broadcasted`/`confirmed`.
 * - Sets `requestedBy.userId = withdrawal.user_id` (required by `bind_treasury_transfer`)
 *   and `requestedBy.role = actorRole` ('admin'|'super_admin'|'system', required by policy).
 * - Preserves `approvedByAdminUserId` in `metadata`.
 */
export async function enqueueTreasuryWithdrawalIntent(input: {
  withdrawalId: string;
  actorUserId: string;
  actorRole: 'admin' | 'super_admin' | 'system';
}): Promise<EnqueueWithdrawalIntentResult> {
  if (!isSupabaseConfigured()) return { ok: false, status: 503, error: 'Supabase is not configured.' };
  try {
    assertTestnetOnly('Treasury withdrawal intent bridge');
  } catch (err) {
    return { ok: false, status: 403, error: err instanceof Error ? err.message : 'Mainnet disabled.' };
  }
  if (!isTreasuryWithdrawalBridgeEnabled()) {
    return { ok: false, status: 503, error: 'Treasury withdrawal intent bridge is disabled.' };
  }
  if (input.actorRole !== 'admin' && input.actorRole !== 'super_admin' && input.actorRole !== 'system') {
    return { ok: false, status: 403, error: 'Unauthorized role.' };
  }
  if (!UUID_RE.test(input.withdrawalId) || !UUID_RE.test(input.actorUserId)) {
    return { ok: false, status: 400, error: 'Valid withdrawalId and actorUserId are required.' };
  }

  try {
    const service = getSupabaseServiceClient();
    const { data: wd, error: wdErr } = await (service.from('usdc_withdrawals' as any) as any)
      .select('id, user_id, destination_address, amount_base_units, chain_id, status, mfa_verified, tx_hash, reserve_journal_entry_id')
      .eq('id', input.withdrawalId)
      .maybeSingle();

    if (wdErr || !wd) {
      return { ok: false, status: 404, error: 'Withdrawal request not found.' };
    }
    if (wd.chain_id !== BASE_SEPOLIA_CHAIN_ID) {
      return { ok: false, status: 400, error: 'Only Base Sepolia (84532) withdrawals are permitted.' };
    }
    if (wd.mfa_verified !== true) {
      return { ok: false, status: 403, error: 'Withdrawal is not MFA-verified.' };
    }
    if (!wd.reserve_journal_entry_id) {
      return { ok: false, status: 409, error: 'Withdrawal has no committed reservation journal.' };
    }
    if (wd.tx_hash) {
      return { ok: false, status: 409, error: 'Withdrawal is already bound to a transaction hash.' };
    }
    if (wd.status !== 'signing_disabled' && wd.status !== 'queued') {
      return { ok: false, status: 409, error: `Withdrawal in status "${wd.status}" cannot be enqueued.` };
    }

    const destRaw = String(wd.destination_address || '');
    if (!isAddress(destRaw) || ZERO_ADDRESS.test(destRaw)) {
      return { ok: false, status: 400, error: 'Invalid withdrawal destination address.' };
    }
    const destination = getAddress(destRaw);
    const amount = BigInt(String(wd.amount_base_units ?? '0'));
    if (amount <= 0n || amount > DEFAULT_MAX_USDC_TRANSFER_BASE_UNITS) {
      return { ok: false, status: 400, error: 'Withdrawal amount is outside the 1,000 USDC single-tx cap.' };
    }

    const idempotencyKey = `treasury_withdraw:${input.withdrawalId.toLowerCase()}`;
    const existing = await getIntentByIdempotency(idempotencyKey);
    if (existing) {
      return { ok: true, intent: existing, created: false };
    }

    const intent: RelayerTxIntent = {
      idempotencyKey,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      kind: 'usdc_transfer',
      signerRef: { kind: 'platform_treasury' },
      requestedBy: { userId: String(wd.user_id), role: input.actorRole },
      to: BASE_SEPOLIA_USDC_ADDRESS,
      tokenAddress: BASE_SEPOLIA_USDC_ADDRESS,
      expectedContractAddress: BASE_SEPOLIA_USDC_ADDRESS,
      functionName: 'transfer',
      args: [destination, amount.toString()],
      amountBaseUnits: amount,
      valueWei: '0',
      related: { withdrawalId: input.withdrawalId },
      expectedEvents: [{ name: 'Transfer', requiredArgs: { to: destination.toLowerCase(), value: amount.toString() } }],
      metadata: {
        source: 'treasury_withdrawal_bridge_v1',
        approvedByAdminUserId: input.actorUserId,
        approvedByRole: input.actorRole,
      },
    };

    const row = await createIntentRecord(intent, {
      confirmationsRequired: MIN_DEPOSIT_CONFIRMATIONS,
      policyContext: {
        expectedChainId: BASE_SEPOLIA_CHAIN_ID,
        allowedChainIds: [BASE_SEPOLIA_CHAIN_ID],
        usdcAddress: BASE_SEPOLIA_USDC_ADDRESS,
      },
    });
    return { ok: true, intent: row, created: true };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: redactSensitive(err instanceof Error ? err.message : String(err)) ?? 'Unable to enqueue withdrawal intent.',
    };
  }
}

'use server';

import crypto from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { getSupabaseServerClient, getSupabaseServiceClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import { validateWithdrawalRequest } from '@/lib/custodial-usdc';
import { safeParseBigInt } from '@/lib/formatters';

export type WithdrawalRequestActionState = {
  ok: boolean;
  message: string | null;
  error: string | null;
};

/**
 * Parses a decimal USDC string (up to 6 decimal places) into exact integer base units
 * without floating-point arithmetic.
 */
function parseUsdcDecimalToBaseUnits(raw: string): bigint | null {
  const trimmed = raw.trim();
  const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(trimmed);
  if (!m) return null;
  const whole = BigInt(m[1]);
  const frac = BigInt((m[2] ?? '').padEnd(6, '0'));
  const total = whole * 1_000_000n + frac;
  return total > 0n ? total : null;
}

export async function requestCustodialWithdrawalAction(
  _prev: WithdrawalRequestActionState,
  formData: FormData
): Promise<WithdrawalRequestActionState> {
  if (!isSupabaseConfigured()) {
    return { ok: false, message: null, error: 'Supabase is not configured.' };
  }

  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email_confirmed_at) {
    return { ok: false, message: null, error: 'Authentication required.' };
  }

  const destinationAddress = String(formData.get('destinationAddress') ?? '').trim();
  const amountRaw = String(formData.get('amountUsdc') ?? '').trim();
  const amountBaseUnits = parseUsdcDecimalToBaseUnits(amountRaw);
  if (!amountBaseUnits) {
    return {
      ok: false,
      message: null,
      error: 'Enter a valid positive USDC amount (up to 6 decimal places).',
    };
  }

  // Verify MFA assurance level (aal2 required for custodial withdrawals)
  const { data: aal, error: aalError } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  const mfaVerified = !aalError && aal?.currentLevel === 'aal2' && aal.nextLevel === 'aal2';
  if (!mfaVerified) return { ok: false, message: null, error: 'Verify two-factor authentication in Settings before withdrawing.' };
  const { data: profile, error: profileError } = await supabase.from('profiles').select('status').eq('id', user.id).single();
  if (profileError || profile?.status !== 'active') return { ok: false, message: null, error: 'An active account is required.' };

  const { data: walletData, error: walletErr } = await (supabase.rpc as any)('get_my_usdc_wallet');
  if (walletErr) {
    return {
      ok: false,
      message: null,
      error: 'Custodial USDC withdrawals are not enabled on this environment yet.',
    };
  }

  const available = safeParseBigInt(walletData?.availableBaseUnits);
  const check = validateWithdrawalRequest({
    destinationAddress,
    amountBaseUnits,
    availableBalanceBaseUnits: available,
    mfaVerified,
  });

  if (!check.valid) {
    return { ok: false, message: null, error: check.reason };
  }

  try {
    const service = getSupabaseServiceClient();
    const clientNonce = String(formData.get('idempotencyKey') ?? '').trim();
    const safeNonce = /^[a-zA-Z0-9:_-]{8,100}$/.test(clientNonce)
      ? clientNonce
      : crypto.randomUUID();
    const idempotencyKey = `web_withdraw:${user.id}:${safeNonce}`;
    const { error } = await (service.rpc as any)('request_usdc_withdrawal', {
      p_user_id: user.id,
      p_destination_address: destinationAddress,
      p_amount_base_units: amountBaseUnits.toString(),
      p_mfa_verified: mfaVerified,
      p_idempotency_key: idempotencyKey,
    });
    if (error) {
      return { ok: false, message: null, error: error.message };
    }
    revalidatePath('/wallet');
    revalidatePath('/dashboard');
    return {
      ok: true,
      message:
        'Withdrawal reserved atomically (status: signing_disabled until the isolated KMS signing worker is active). You can cancel this reservation at any time below.',
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      message: null,
      error: err instanceof Error ? err.message : 'Unable to submit withdrawal request.',
    };
  }
}

export async function cancelCustodialWithdrawalAction(
  _prev: WithdrawalRequestActionState,
  formData: FormData
): Promise<WithdrawalRequestActionState> {
  if (!isSupabaseConfigured()) {
    return { ok: false, message: null, error: 'Supabase is not configured.' };
  }

  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, message: null, error: 'Authentication required.' };
  }

  const withdrawalId = String(formData.get('withdrawalId') ?? '').trim();
  if (!withdrawalId) {
    return { ok: false, message: null, error: 'Missing withdrawal ID.' };
  }

  try {
    const service = getSupabaseServiceClient();
    const { data: row, error: fetchErr } = await (service.from('usdc_withdrawals' as any) as any)
      .select('id, user_id, status')
      .eq('id', withdrawalId)
      .maybeSingle();

    if (fetchErr || !row) {
      return { ok: false, message: null, error: 'Withdrawal request not found.' };
    }
    if (row.user_id !== user.id) {
      return { ok: false, message: null, error: 'Not authorized to cancel this withdrawal.' };
    }
    if (row.status !== 'signing_disabled' && row.status !== 'queued') {
      return {
        ok: false,
        message: null,
        error: `Cannot cancel withdrawal in status "${row.status}".`,
      };
    }

    const { error: relErr } = await (service.rpc as any)('release_usdc_withdrawal_reservation', {
      p_withdrawal_id: withdrawalId,
      p_failure_reason: 'Cancelled by user before signing',
    });
    if (relErr) {
      return { ok: false, message: null, error: relErr.message };
    }

    revalidatePath('/wallet');
    revalidatePath('/dashboard');
    return {
      ok: true,
      message: 'Withdrawal reservation cancelled and funds returned to your Available USDC balance.',
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      message: null,
      error: err instanceof Error ? err.message : 'Unable to cancel withdrawal reservation.',
    };
  }
}

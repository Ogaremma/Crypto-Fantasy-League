'use server';

import { revalidatePath } from 'next/cache';
import { requireAdminProfile } from '@backend/auth/guards';
import {
  executeAdminFpAward,
  lookupUserForAdminFpAward,
  type AdminFpRecipientLookup,
  type FpWalletLedgerRow,
} from '@backend/fp-wallet/service';

export type LookupFpRecipientState = {
  ok: boolean;
  user: AdminFpRecipientLookup | null;
  error: string | null;
};

export type SubmitAdminFpAwardState = {
  ok: boolean;
  message: string | null;
  error: string | null;
  ledgerEntry: FpWalletLedgerRow | null;
};

export async function lookupFpRecipientAction(
  _prev: LookupFpRecipientState,
  formData: FormData
): Promise<LookupFpRecipientState> {
  await requireAdminProfile();
  const userId = String(formData.get('userId') ?? '').trim();
  const { user, error } = await lookupUserForAdminFpAward(userId);
  if (error || !user) {
    return { ok: false, user: null, error: error ?? 'User not found.' };
  }
  return { ok: true, user, error: null };
}

export async function submitAdminFpAwardAction(
  _prev: SubmitAdminFpAwardState,
  formData: FormData
): Promise<SubmitAdminFpAwardState> {
  const { profile } = await requireAdminProfile();

  const recipientId = String(formData.get('recipientId') ?? '').trim();
  const amountRaw = String(formData.get('amountFp') ?? '').trim();
  const reason = String(formData.get('reason') ?? '').trim();
  const confirmed = String(formData.get('confirmed') ?? '') === 'true';

  if (!confirmed) {
    return {
      ok: false,
      message: null,
      error: 'Please review and confirm the FP award before submitting.',
      ledgerEntry: null,
    };
  }

  const amountFp = Number(amountRaw);
  const result = await executeAdminFpAward({
    actorId: profile.id,
    actorRole: profile.role,
    recipientId,
    amountFp,
    reason,
  });

  if (!result.ok) {
    return {
      ok: false,
      message: null,
      error: result.error,
      ledgerEntry: null,
    };
  }

  revalidatePath('/admin/fp-rewards');
  revalidatePath('/admin/users');
  revalidatePath('/admin/audit-logs');

  return {
    ok: true,
    message: `Awarded +${result.ledgerEntry.delta} FP successfully.`,
    error: null,
    ledgerEntry: result.ledgerEntry,
  };
}

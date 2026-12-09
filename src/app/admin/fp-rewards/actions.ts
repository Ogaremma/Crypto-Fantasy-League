'use server';

import { revalidatePath } from 'next/cache';
import { requireAdminProfile } from '@backend/auth/guards';
import { verifyAdminSelectionToken } from '@backend/admin/selection-token';
import { executeAdminFpAward } from '@backend/fp-wallet/service';

export type SafeAdminFpAwardReceipt = {
  ledgerEntryId: string;
  recipientLabel: string;
  delta: number;
  balanceAfter: number;
  reason: string;
  createdAt: string;
};

export type SubmitAdminFpAwardState = {
  ok: boolean;
  message: string | null;
  error: string | null;
  receipt: SafeAdminFpAwardReceipt | null;
};

export async function submitAdminFpAwardAction(
  _prev: SubmitAdminFpAwardState,
  formData: FormData
): Promise<SubmitAdminFpAwardState> {
  const { profile } = await requireAdminProfile();

  const selectionToken = String(formData.get('selectionToken') ?? '').trim();
  const amountRaw = String(formData.get('amountFp') ?? '').trim();
  const reason = String(formData.get('reason') ?? '').trim();
  const confirmed = String(formData.get('confirmed') ?? '') === 'true';

  if (!confirmed) {
    return {
      ok: false,
      message: null,
      error: 'Please review and confirm the FP award before submitting.',
      receipt: null,
    };
  }

  const verified = verifyAdminSelectionToken(selectionToken, profile.id);
  if (!verified.valid) {
    return {
      ok: false,
      message: null,
      error: verified.reason,
      receipt: null,
    };
  }

  const amountFp = Number(amountRaw);
  const result = await executeAdminFpAward({
    actorId: profile.id,
    actorRole: profile.role,
    recipientId: verified.targetUserId,
    amountFp,
    reason,
  });

  if (!result.ok) {
    return {
      ok: false,
      message: null,
      error: result.error,
      receipt: null,
    };
  }

  revalidatePath('/admin/fp-rewards');
  revalidatePath('/admin/users');
  revalidatePath('/admin/audit-logs');

  return {
    ok: true,
    message: `Awarded +${result.ledgerEntry.delta} FP successfully.`,
    error: null,
    receipt: {
      ledgerEntryId: result.ledgerEntry.id,
      recipientLabel: verified.username ? `@${verified.username}` : 'Selected user',
      delta: result.ledgerEntry.delta,
      balanceAfter: result.ledgerEntry.balanceAfter,
      reason: result.ledgerEntry.reason,
      createdAt: result.ledgerEntry.createdAt,
    },
  };
}

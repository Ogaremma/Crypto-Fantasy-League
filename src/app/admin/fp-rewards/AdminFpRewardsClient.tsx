'use client';

import { useState, useTransition } from 'react';
import { useFormState } from 'react-dom';
import {
  lookupFpRecipientAction,
  submitAdminFpAwardAction,
  type LookupFpRecipientState,
  type SubmitAdminFpAwardState,
} from './actions';
import { StatusPill } from '@/components/admin/admin-ui';
import { roleLabel } from '@shared/auth/roles';

const initialLookupState: LookupFpRecipientState = { ok: false, user: null, error: null };
const initialAwardState: SubmitAdminFpAwardState = { ok: false, message: null, error: null, ledgerEntry: null };

export function AdminFpRewardsClient({ actorId }: { actorId: string }) {
  const [lookupState, lookupAction] = useFormState(lookupFpRecipientAction, initialLookupState);
  const [awardState, awardAction] = useFormState(submitAdminFpAwardAction, initialAwardState);
  const [userIdInput, setUserIdInput] = useState('');
  const [amountFpInput, setAmountFpInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const recipient = lookupState.user;
  const parsedAmount = Number(amountFpInput);
  const isSelf = recipient?.id === actorId;

  const handlePrepareConfirm = () => {
    setValidationError(null);
    if (!recipient) {
      setValidationError('Look up a valid user by UUID first.');
      return;
    }
    if (isSelf) {
      setValidationError('Administrators cannot award Fantasy Points to themselves.');
      return;
    }
    if (!Number.isInteger(parsedAmount) || parsedAmount <= 0) {
      setValidationError('Enter a positive integer FP amount.');
      return;
    }
    if (reasonInput.trim().length < 3) {
      setValidationError('Enter a reason of at least 3 characters.');
      return;
    }
    setConfirming(true);
  };

  const handleConfirmSubmit = () => {
    if (!recipient) return;
    const fd = new FormData();
    fd.set('recipientId', recipient.id);
    fd.set('amountFp', String(parsedAmount));
    fd.set('reason', reasonInput.trim());
    fd.set('confirmed', 'true');
    setConfirming(false);
    startTransition(() => awardAction(fd));
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-5">
        <h2 className="text-base font-semibold text-[var(--color-text-primary)]">1. Find Recipient by Account UUID</h2>
        <p className="mt-1 text-xs text-[var(--color-text-tertiary)]">
          Look up an authenticated user using their account UUID. Email addresses remain private.
        </p>

        <form action={lookupAction} className="mt-4 flex flex-col gap-3 sm:flex-row">
          <label htmlFor="fp-recipient-uuid" className="sr-only">
            Authenticated User UUID
          </label>
          <input
            id="fp-recipient-uuid"
            name="userId"
            value={userIdInput}
            onChange={(e) => {
              setUserIdInput(e.target.value);
              setConfirming(false);
            }}
            placeholder="e.g. 11111111-1111-4111-8111-111111111111"
            className="input flex-1 font-mono text-sm"
            required
          />
          <button type="submit" className="btn-outline shrink-0">
            Find User
          </button>
        </form>

        {lookupState.error ? (
          <p className="mt-3 text-sm text-[var(--color-negative)]" role="alert">
            {lookupState.error}
          </p>
        ) : null}

        {recipient ? (
          <div className="mt-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-primary)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-[var(--color-text-primary)]">
                  {recipient.displayName || recipient.username || 'Unnamed account'}
                </p>
                <p className="mt-0.5 text-xs text-[var(--color-text-tertiary)]">
                  {recipient.username ? `@${recipient.username}` : 'No username'} ·{' '}
                  <span className="font-mono">{recipient.id}</span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <StatusPill label={roleLabel(recipient.role)} tone="neutral" />
                <StatusPill label={recipient.status} tone={recipient.status === 'active' ? 'success' : 'warning'} />
              </div>
            </div>
            <p className="mt-3 text-sm text-[var(--color-text-secondary)]">
              Current FP Balance:{' '}
              <span className="font-mono font-semibold text-[var(--color-text-primary)]">
                {recipient.fpBalance} FP
              </span>{' '}
              {!recipient.hasFpWallet ? (
                <span className="text-xs text-[var(--color-text-muted)]">(default 700 FP will initialize on award)</span>
              ) : null}
            </p>
            {isSelf ? (
              <p className="mt-2 text-xs text-[var(--color-warning)]">
                This is your own account. Self-awarding FP is blocked.
              </p>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-5">
        <h2 className="text-base font-semibold text-[var(--color-text-primary)]">2. Award Fantasy Points (FP)</h2>
        <p className="mt-1 text-xs text-[var(--color-text-tertiary)]">
          Authorized administrators have no finite FP reward cap. Every award writes an append-only ledger entry and an admin audit log record.
        </p>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="fp-amount" className="mb-1.5 block text-sm font-medium text-[var(--color-text-primary)]">
              Amount (FP)
            </label>
            <input
              id="fp-amount"
              type="number"
              min={1}
              step={1}
              value={amountFpInput}
              onChange={(e) => {
                setAmountFpInput(e.target.value);
                setConfirming(false);
              }}
              placeholder="e.g. 250"
              className="input w-full font-mono"
              disabled={!recipient || isSelf}
            />
          </div>
          <div>
            <label htmlFor="fp-reason" className="mb-1.5 block text-sm font-medium text-[var(--color-text-primary)]">
              Reason (required)
            </label>
            <input
              id="fp-reason"
              type="text"
              maxLength={300}
              value={reasonInput}
              onChange={(e) => {
                setReasonInput(e.target.value);
                setConfirming(false);
              }}
              placeholder="e.g. Weekly community tournament bonus"
              className="input w-full"
              disabled={!recipient || isSelf}
            />
          </div>
        </div>

        {validationError ? (
          <p className="mt-3 text-sm text-[var(--color-negative)]" role="alert">
            {validationError}
          </p>
        ) : null}

        {awardState.error ? (
          <p className="mt-3 text-sm text-[var(--color-negative)]" role="alert">
            {awardState.error}
          </p>
        ) : null}

        {!confirming ? (
          <div className="mt-4">
            <button
              type="button"
              onClick={handlePrepareConfirm}
              disabled={!recipient || isSelf || isPending}
              className="btn-primary disabled:cursor-not-allowed disabled:opacity-50"
            >
              Review & Confirm Award
            </button>
          </div>
        ) : (
          <div className="mt-4 rounded-xl border border-[var(--color-warning)] bg-[var(--color-warning-bg)] p-4">
            <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">Confirm FP Award</h3>
            <dl className="mt-2 grid gap-1.5 text-xs text-[var(--color-text-secondary)] sm:grid-cols-2">
              <div>
                <dt className="text-[var(--color-text-tertiary)]">Recipient UUID</dt>
                <dd className="font-mono text-[var(--color-text-primary)]">{recipient?.id}</dd>
              </div>
              <div>
                <dt className="text-[var(--color-text-tertiary)]">Award Amount</dt>
                <dd className="font-mono font-semibold text-[var(--color-positive)]">+{parsedAmount} FP</dd>
              </div>
              <div>
                <dt className="text-[var(--color-text-tertiary)]">Projected New Balance</dt>
                <dd className="font-mono text-[var(--color-text-primary)]">
                  {(recipient?.fpBalance ?? 700) + parsedAmount} FP
                </dd>
              </div>
              <div>
                <dt className="text-[var(--color-text-tertiary)]">Reason</dt>
                <dd className="text-[var(--color-text-primary)]">{reasonInput.trim()}</dd>
              </div>
            </dl>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleConfirmSubmit}
                disabled={isPending}
                className="btn-primary"
              >
                {isPending ? 'Recording award...' : 'Confirm & Award FP'}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                disabled={isPending}
                className="btn-outline"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      {awardState.ok && awardState.ledgerEntry ? (
        <section
          className="rounded-2xl border border-[var(--color-positive)] bg-[var(--color-bg-secondary)] p-5"
          role="status"
        >
          <h2 className="text-base font-semibold text-[var(--color-positive)]">
            {awardState.message}
          </h2>
          <p className="mt-1 text-xs text-[var(--color-text-tertiary)]">
            Immutable FP ledger record created:
          </p>
          <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-[var(--color-text-tertiary)]">Ledger Entry ID</dt>
              <dd className="font-mono text-[var(--color-text-primary)]">{awardState.ledgerEntry.id}</dd>
            </div>
            <div>
              <dt className="text-[var(--color-text-tertiary)]">Administrator ID</dt>
              <dd className="font-mono text-[var(--color-text-primary)]">{awardState.ledgerEntry.actorId}</dd>
            </div>
            <div>
              <dt className="text-[var(--color-text-tertiary)]">Recipient ID</dt>
              <dd className="font-mono text-[var(--color-text-primary)]">{awardState.ledgerEntry.userId}</dd>
            </div>
            <div>
              <dt className="text-[var(--color-text-tertiary)]">Amount / New Balance</dt>
              <dd className="font-mono text-[var(--color-text-primary)]">
                +{awardState.ledgerEntry.delta} FP → {awardState.ledgerEntry.balanceAfter} FP
              </dd>
            </div>
            <div>
              <dt className="text-[var(--color-text-tertiary)]">Reason</dt>
              <dd className="text-[var(--color-text-primary)]">{awardState.ledgerEntry.reason}</dd>
            </div>
            <div>
              <dt className="text-[var(--color-text-tertiary)]">Timestamp (UTC)</dt>
              <dd className="font-mono text-[var(--color-text-primary)]">{awardState.ledgerEntry.createdAt}</dd>
            </div>
          </dl>
        </section>
      ) : null}
    </div>
  );
}

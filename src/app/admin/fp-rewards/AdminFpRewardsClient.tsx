'use client';

import { useState, useTransition } from 'react';
import { useFormState } from 'react-dom';
import {
  submitAdminFpAwardAction,
  type SubmitAdminFpAwardState,
} from './actions';
import { UserSearchPicker, type SelectedAdminUser } from '@/components/admin/user-search-picker';

const initialAwardState: SubmitAdminFpAwardState = { ok: false, message: null, error: null, receipt: null };

export function AdminFpRewardsClient() {
  const [awardState, awardAction] = useFormState(submitAdminFpAwardAction, initialAwardState);
  const [recipient, setRecipient] = useState<SelectedAdminUser | null>(null);
  const [amountFpInput, setAmountFpInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const parsedAmount = Number(amountFpInput);
  const isSelf = recipient?.isSelf === true;

  const handlePrepareConfirm = () => {
    setValidationError(null);
    if (!recipient) {
      setValidationError('Search and select a recipient by username first.');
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
    // Opaque HMAC-signed selection token only — account UUID never crosses the browser wire.
    fd.set('selectionToken', recipient.selectionToken);
    fd.set('amountFp', String(parsedAmount));
    fd.set('reason', reasonInput.trim());
    fd.set('confirmed', 'true');
    setConfirming(false);
    startTransition(() => awardAction(fd));
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-5">
        <h2 className="text-base font-semibold text-[var(--color-text-primary)]">1. Select Recipient by Username</h2>
        <div className="mt-3">
          <UserSearchPicker
            selectedUser={recipient}
            onSelect={(u) => {
              setRecipient(u);
              setConfirming(false);
              setValidationError(null);
            }}
          />
        </div>
        {isSelf ? (
          <p className="mt-2 text-xs text-[var(--color-warning)]">
            This is your own account. Self-awarding FP is blocked.
          </p>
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
              Review &amp; Confirm Award
            </button>
          </div>
        ) : (
          <div className="mt-4 rounded-xl border border-[var(--color-warning)] bg-[var(--color-warning-bg)] p-4">
            <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">Confirm FP Award</h3>
            <dl className="mt-2 grid gap-1.5 text-xs text-[var(--color-text-secondary)] sm:grid-cols-2">
              <div>
                <dt className="text-[var(--color-text-tertiary)]">Recipient</dt>
                <dd className="font-semibold text-[var(--color-text-primary)]">
                  {recipient?.username ? `@${recipient.username}` : recipient?.displayName ?? 'Selected account'}
                </dd>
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

      {awardState.ok && awardState.receipt ? (
        <section
          className="rounded-2xl border border-[var(--color-positive)] bg-[var(--color-bg-secondary)] p-5"
          role="status"
        >
          <h2 className="text-base font-semibold text-[var(--color-positive)]">{awardState.message}</h2>
          <p className="mt-1 text-xs text-[var(--color-text-tertiary)]">Immutable FP ledger record created:</p>
          <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
            <div>
              <dt className="text-[var(--color-text-tertiary)]">Recipient</dt>
              <dd className="font-semibold text-[var(--color-text-primary)]">{awardState.receipt.recipientLabel}</dd>
            </div>
            <div>
              <dt className="text-[var(--color-text-tertiary)]">Amount / New Balance</dt>
              <dd className="font-mono text-[var(--color-text-primary)]">
                +{awardState.receipt.delta} FP → {awardState.receipt.balanceAfter} FP
              </dd>
            </div>
            <div>
              <dt className="text-[var(--color-text-tertiary)]">Reason</dt>
              <dd className="text-[var(--color-text-primary)]">{awardState.receipt.reason}</dd>
            </div>
            <div>
              <dt className="text-[var(--color-text-tertiary)]">Timestamp (UTC)</dt>
              <dd className="font-mono text-[var(--color-text-primary)]">{awardState.receipt.createdAt}</dd>
            </div>
          </dl>
        </section>
      ) : null}
    </div>
  );
}

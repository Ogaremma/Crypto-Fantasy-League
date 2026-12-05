'use client';

import { useFormState } from 'react-dom';
import Link from 'next/link';
import { resendVerificationAction, } from '@/app/(auth)/actions';
import type { AuthState } from '@shared/auth/action-state';
import { AuthField } from './auth-field';
import { SubmitButton } from './submit-button';

const initialState: AuthState = { status: 'idle' };

export function VerifyEmailForm({ email }: { email?: string }) {
  const [state, formAction] = useFormState(resendVerificationAction, initialState);

  return (
    <div className="space-y-5">
      {state.message ? (
        <div
          role="status"
          className={
            state.status === 'error'
              ? 'rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300'
              : 'rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300'
          }
        >
          {state.message}
        </div>
      ) : null}

      <form action={formAction} className="space-y-5" noValidate>
        <AuthField
          label="Email address"
          name="email"
          type="email"
          autoComplete="email"
          defaultValue={email}
          placeholder="you@example.com"
        />
        <SubmitButton pendingLabel="Sending…">Resend verification email</SubmitButton>
      </form>

      <p className="text-center text-sm text-[var(--color-text-tertiary)]">
        Already confirmed?{' '}
        <Link href="/login" className="font-semibold text-[var(--color-text-primary)] underline-offset-4 hover:underline">
          Log in
        </Link>
      </p>
    </div>
  );
}

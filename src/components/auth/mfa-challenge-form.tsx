'use client';

import Link from 'next/link';
import { useFormState } from 'react-dom';
import { verifyMfaAction, } from '@/app/(auth)/actions';
import type { AuthState } from '@shared/auth/action-state';
import { AuthField } from './auth-field';
import { SubmitButton } from './submit-button';

const initialState: AuthState = { status: 'idle' };

export function MfaChallengeForm({ nextPath }: { nextPath: string }) {
  const [state, formAction] = useFormState(verifyMfaAction, initialState);

  return (
    <div className="space-y-5">
      {state.message ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300"
        >
          {state.message}
        </div>
      ) : null}

      <form action={formAction} className="space-y-5" noValidate>
        <input type="hidden" name="next" value={nextPath} />

        <AuthField
          label="Authenticator code"
          name="code"
          type="text"
          autoComplete="one-time-code"
          placeholder="000000"
          maxLength={6}
          hint="Enter the current 6-digit code from your authenticator app."
          error={state.fieldErrors?.code}
        />

        <SubmitButton pendingLabel="Verifying…">Verify and continue</SubmitButton>
      </form>

      <p className="text-center text-sm text-[var(--color-text-tertiary)]">
        Lost access to your authenticator?{' '}
        <Link
          href="/login"
          className="font-semibold text-[var(--color-text-primary)] underline-offset-4 hover:underline"
        >
          Return to login
        </Link>
      </p>
    </div>
  );
}

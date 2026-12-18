'use client';

import { useEffect, useState } from 'react';
import { isSupabaseConfigured } from '@/lib/config';
import { getSupabaseBrowserClient } from '@frontend/lib/supabase/client';

type Enrolling = {
  factorId: string;
  qrCode: string;
  secret: string;
};

export function MfaSettings() {
  const [loading, setLoading] = useState(true);
  const [verified, setVerified] = useState(false);
  const [enrolling, setEnrolling] = useState<Enrolling | null>(null);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  async function refresh() {
    if (!isSupabaseConfigured()) {
      setLoading(false);
      return;
    }

    try {
      const supabase = getSupabaseBrowserClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        setLoading(false);
        return;
      }

      const { data, error: factorError } = await supabase.auth.mfa.listFactors();
      if (!factorError) {
        setVerified(
          (data?.totp ?? []).some(
            (factor: { status?: string }) => factor.status === 'verified'
          )
        );
      }
    } catch {
      setError('Unable to load MFA settings.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function startEnrollment() {
    setError(null);
    setMessage(null);
    setWorking(true);

    try {
      const supabase = getSupabaseBrowserClient();
      const { data, error: enrollError } = await supabase.auth.mfa.enroll({
        factorType: 'totp',
        friendlyName: 'Authenticator app',
        issuer: 'Crypto Fantasy League',
      });

      if (enrollError) {
        setError(enrollError.message);
        return;
      }

      if (!('totp' in data)) {
        setError('Unexpected MFA enrollment response.');
        return;
      }

      setEnrolling({
        factorId: data.id,
        qrCode: data.totp.qr_code,
        secret: data.totp.secret,
      });
    } catch {
      setError('Unable to start MFA enrollment. Confirm MFA is enabled in Supabase.');
    } finally {
      setWorking(false);
    }
  }

  async function verifyEnrollment(event: React.FormEvent) {
    event.preventDefault();
    if (!enrolling) return;

    setError(null);
    setMessage(null);
    setWorking(true);

    try {
      const supabase = getSupabaseBrowserClient();
      const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({
        factorId: enrolling.factorId,
        code: code.trim(),
      });

      if (verifyError) {
        setError(verifyError.message || 'That code was not accepted.');
        return;
      }

      setEnrolling(null);
      setCode('');
      setVerified(true);
      setMessage('Two-factor authentication is now enabled for this account.');
    } catch {
      setError('Unable to verify the authenticator code.');
    } finally {
      setWorking(false);
    }
  }

  if (loading) return null;

  return (
    <div className="mt-6 border-t border-[var(--color-border)] pt-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold">Two-factor authentication</h3>
          <p className="mt-1 text-xs leading-relaxed text-[var(--color-text-tertiary)]">
            Add a time-based authenticator app for stronger account protection.
          </p>
        </div>
        <span className={verified ? 'badge-success' : 'badge-neutral'}>
          {verified ? 'Enabled' : 'Not enabled'}
        </span>
      </div>

      {message ? (
        <p className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300">
          {message}
        </p>
      ) : null}
      {error ? (
        <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300">
          {error}
        </p>
      ) : null}

      {!verified && !enrolling ? (
        <button type="button" onClick={startEnrollment} disabled={working} className="btn-outline mt-3">
          {working ? 'Starting…' : 'Set up authenticator app'}
        </button>
      ) : null}

      {enrolling ? (
        <form onSubmit={verifyEnrollment} className="mt-4 space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-4">
          <p className="text-xs leading-relaxed text-[var(--color-text-tertiary)]">
            Scan this QR code with your authenticator app, then enter the six-digit code.
          </p>
          {/* The QR code is provided by Supabase as a data URI. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={enrolling.qrCode.startsWith('data:image/svg+xml') ? enrolling.qrCode : `data:image/svg+xml;utf8,${encodeURIComponent(enrolling.qrCode)}`}
            alt="Authenticator app QR code"
            className="mx-auto h-40 w-40 rounded-lg bg-white p-2"
          />
          <details className="text-xs text-[var(--color-text-tertiary)]">
            <summary className="cursor-pointer select-none">Can&apos;t scan? Show setup key</summary>
            <code className="mt-2 block break-all rounded-lg bg-[var(--color-bg-primary)] p-2 font-mono text-[var(--color-text-primary)]">
              {enrolling.secret}
            </code>
          </details>
          <div>
            <label htmlFor="mfa-code" className="label">
              Six-digit code
            </label>
            <input
              id="mfa-code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              className="input"
              required
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={working || code.trim().length !== 6} className="btn-primary">
              {working ? 'Verifying…' : 'Verify and enable'}
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setEnrolling(null);
                setCode('');
              }}
              disabled={working}
            >
              Cancel
            </button>
          </div>
          <p className="text-xs text-[var(--color-text-muted)]">
            Canceling here leaves an unverified factor. You can restart enrollment safely.
          </p>
        </form>
      ) : null}
    </div>
  );
}

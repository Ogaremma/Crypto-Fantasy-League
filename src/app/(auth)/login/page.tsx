import type { Metadata } from 'next';
import { AuthShell } from '@/components/auth/auth-shell';
import { LoginForm } from '@/components/auth/login-form';
import { sanitizeNextPath } from '@shared/auth/validation';

export const metadata: Metadata = {
  title: 'Log in | Crypto Fantasy League',
  description: 'Log in to your Crypto Fantasy League account.',
};

const NOTICES: Record<string, string> = {
  password_updated: 'Your password has been updated. Sign in with your new password.',
  email_verified: 'Your email has been confirmed. Sign in to continue.',
  signed_out: 'You have been signed out.',
  account_unavailable: 'This account is not available. Contact support if you believe this is a mistake.',
};

const ERRORS: Record<string, string> = {
  auth_callback_failed: 'We could not complete that sign-in. Please try again.',
  missing_code: 'The sign-in link is incomplete. Please try again.',
  missing_token: 'The confirmation link is incomplete or has expired.',
  verification_failed: 'We could not confirm that link. Request a new verification email and try again.',
  supabase_not_configured: 'Authentication is not configured on this environment yet.',
  account_unavailable: 'This account is not available.',
};

export default function LoginPage({
  searchParams,
}: {
  searchParams: { next?: string; message?: string; error?: string };
}) {
  const nextPath = sanitizeNextPath(searchParams.next);
  const notice = searchParams.message ? NOTICES[searchParams.message] : undefined;
  const error = searchParams.error ? ERRORS[searchParams.error] : undefined;
  const message = error ?? notice;

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Log in to manage your squads, entries and account settings."
    >
      <LoginForm nextPath={nextPath} notice={message} noticeTone={error ? 'error' : 'success'} />
    </AuthShell>
  );
}

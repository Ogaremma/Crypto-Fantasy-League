import type { Metadata } from 'next';
import { AuthShell } from '@/components/auth/auth-shell';
import { VerifyEmailForm } from '@/components/auth/verify-email-form';

export const metadata: Metadata = {
  title: 'Verify your email | Crypto Fantasy League',
  description: 'Confirm your email address to finish creating your account.',
};

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string }>;
}) {
  const sp = await searchParams;
  return (
    <AuthShell
      title="Check your inbox"
      subtitle="We sent a confirmation link to your email address. Confirm it to activate your account."
    >
      <div className="mb-6 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-4 text-sm leading-relaxed text-[var(--color-text-secondary)]">
        The link expires after a short period. Check your spam folder if you do not see it within a
        few minutes.
      </div>
      <VerifyEmailForm email={sp.email} />
    </AuthShell>
  );
}

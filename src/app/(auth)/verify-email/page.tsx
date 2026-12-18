import type { Metadata } from 'next';
import { AuthShell } from '@/components/auth/auth-shell';
import { VerifyEmailForm } from '@/components/auth/verify-email-form';

export const metadata: Metadata = {
  title: 'Verify your email | Crypto Fantasy League',
  description: 'Enter the 6-digit verification code sent to your email address to activate your account.',
};

export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ email?: string; next?: string }>;
}) {
  const sp = await searchParams;
  return (
    <AuthShell
      title="Verify your email"
      subtitle="We sent a 6-digit verification code to your email address. Enter it below to confirm your account."
    >
      <VerifyEmailForm email={sp.email} nextPath={sp.next} />
    </AuthShell>
  );
}

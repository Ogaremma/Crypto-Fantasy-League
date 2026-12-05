import type { Metadata } from 'next';
import { AuthShell } from '@/components/auth/auth-shell';
import { ForgotPasswordForm } from '@/components/auth/forgot-password-form';

export const metadata: Metadata = {
  title: 'Reset password | Crypto Fantasy League',
  description: 'Request a password reset link for your Crypto Fantasy League account.',
};

export default function ForgotPasswordPage() {
  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter your email and we will send a reset link if an account exists for that address."
    >
      <ForgotPasswordForm />
    </AuthShell>
  );
}

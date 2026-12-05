import type { Metadata } from 'next';
import { AuthShell } from '@/components/auth/auth-shell';
import { ResetPasswordForm } from '@/components/auth/reset-password-form';

export const metadata: Metadata = {
  title: 'Choose a new password | Crypto Fantasy League',
  description: 'Set a new password for your Crypto Fantasy League account.',
};

export default function ResetPasswordPage() {
  return (
    <AuthShell
      title="Choose a new password"
      subtitle="Open this page from your reset email, then set a strong new password."
    >
      <ResetPasswordForm />
    </AuthShell>
  );
}

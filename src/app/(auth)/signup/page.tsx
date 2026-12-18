import type { Metadata } from 'next';
import { AuthShell } from '@/components/auth/auth-shell';
import { SignUpForm } from '@/components/auth/signup-form';

export const metadata: Metadata = {
  title: 'Create account | Crypto Fantasy League',
  description: 'Create your Crypto Fantasy League account with email or Google.',
};

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const sp = await searchParams;
  return (
    <AuthShell
      title="Create your account"
      subtitle="Set up your profile in under a minute. No wallet extension or seed phrase required."
    >
      <SignUpForm nextPath={sp.next} />
    </AuthShell>
  );
}

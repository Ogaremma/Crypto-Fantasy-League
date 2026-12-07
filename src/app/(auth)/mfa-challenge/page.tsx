import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AuthShell } from '@/components/auth/auth-shell';
import { MfaChallengeForm } from '@/components/auth/mfa-challenge-form';
import { isSupabaseConfigured } from '@/lib/config';
import { sanitizeNextPath } from '@shared/auth/validation';
import { getSupabaseServerClient } from '@backend/supabase/server';

export const metadata: Metadata = {
  title: 'Two-factor verification | Crypto Fantasy League',
  description: 'Verify your identity to finish signing in.',
};

export default async function MfaChallengePage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const sp = await searchParams;
  const nextPath = sanitizeNextPath(sp.next);

  if (!isSupabaseConfigured()) {
    redirect('/login?error=supabase_not_configured');
  }

  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }

  const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

  if (assurance?.currentLevel === 'aal2' || assurance?.nextLevel !== 'aal2') {
    redirect(nextPath);
  }

  return (
    <AuthShell
      title="Two-factor verification"
      subtitle="Enter the code from your authenticator app to finish signing in."
    >
      <MfaChallengeForm nextPath={nextPath} />
    </AuthShell>
  );
}

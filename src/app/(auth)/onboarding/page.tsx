import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthShell } from '@/components/auth/auth-shell';
import { OnboardingForm } from '@/components/auth/onboarding-form';
import { TourPendingMarker } from '@/components/auth/tour-pending-marker';
import { getCurrentProfile, getCurrentUser } from '@backend/auth/guards';
import { isSupabaseConfigured } from '@/lib/config';

export const metadata: Metadata = {
  title: 'Complete your profile | Crypto Fantasy League',
  description: 'Choose your public username and display name.',
};

export default async function OnboardingPage() {
  if (!isSupabaseConfigured()) {
    return (
      <AuthShell
        title="Complete your profile"
        subtitle="Authentication is not configured in this environment."
      >
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-300">
          <p className="font-medium">Supabase is not configured.</p>
          <p className="mt-1 leading-relaxed">
            Add the Supabase URL and publishable key to <code>.env.local</code> to enable account
            creation, or continue exploring the demo.
          </p>
          <Link href="/dashboard" className="btn-outline mt-4">
            Continue to demo
          </Link>
        </div>
      </AuthShell>
    );
  }

  const user = await getCurrentUser();
  if (!user) redirect('/login?next=/onboarding');

  const profile = await getCurrentProfile();
  if (profile?.onboarding_completed) redirect('/dashboard');

  const metadata = user.user_metadata as {
    username?: string;
    display_name?: string;
    full_name?: string;
  };

  return (
    <AuthShell
      title="Complete your profile"
      subtitle="Choose the public username other competitors will see. Your email stays private."
    >
      <TourPendingMarker />
      <OnboardingForm
        initialUsername={profile?.username ?? metadata.username ?? ''}
        initialDisplayName={profile?.display_name ?? metadata.display_name ?? metadata.full_name ?? ''}
      />
    </AuthShell>
  );
}
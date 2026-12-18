import * as React from 'react';
import { redirect } from 'next/navigation';
import { isSupabaseConfigured } from '@/lib/config';
import { getSupabaseServerClient } from '@backend/supabase/server';
import type { Database } from '@/types/database';
import { isAdminRole, type AppRole } from '@shared/auth/roles';

export type Profile = Database['public']['Tables']['profiles']['Row'];
export type WalletAccount = Database['public']['Tables']['wallet_accounts']['Row'];

// Next.js RSC provides React.cache under the `react-server` condition; fall back cleanly in Jest/Node unit tests.
const requestCache =
  typeof (React as unknown as { cache?: unknown }).cache === 'function'
    ? ((React as unknown as { cache: <T extends (...args: never[]) => unknown>(fn: T) => T }).cache)
    : (<T extends (...args: never[]) => unknown>(fn: T): T => fn);

/**
 * Request-scoped cached auth user lookup (`React.cache` in Next.js RSC).
 * Eliminates repeated `supabase.auth.getUser()` network round-trips when multiple
 * Server Components and backend data loaders run in parallel during a single SSR render.
 */
export const getCurrentUser = requestCache(async () => {
  if (!isSupabaseConfigured()) return null;

  try {
    const supabase = await getSupabaseServerClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    return user;
  } catch {
    return null;
  }
});

/**
 * Request-scoped cached profile lookup (`React.cache` in Next.js RSC).
 */
export const getCurrentProfile = requestCache(async (): Promise<Profile | null> => {
  const user = await getCurrentUser();
  if (!user) return null;

  try {
    const supabase = await getSupabaseServerClient();
    const { data, error } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .maybeSingle();

    if (error || !data) return null;
    return data;
  } catch {
    return null;
  }
});

export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) {
    redirect('/login');
  }
  if (!user.email_confirmed_at) {
    redirect(`/verify-email${user.email ? `?email=${encodeURIComponent(user.email)}` : ''}`);
  }
  return user;
}

export async function requireProfile(): Promise<{ user: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>; profile: Profile }> {
  const user = await requireUser();
  const profile = await getCurrentProfile();

  if (!profile) {
    redirect('/onboarding');
  }

  if (profile.status !== 'active') {
    redirect('/login?error=account_unavailable');
  }

  return { user, profile };
}

export async function requireOnboardedProfile() {
  const result = await requireProfile();
  if (!result.profile.onboarding_completed || !result.profile.username) {
    redirect('/onboarding');
  }
  return result;
}

export async function requireAdminProfile(): Promise<{ user: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>; profile: Profile }> {
  if (!isSupabaseConfigured()) {
    redirect('/?error=admin_not_configured');
  }

  const result = await requireProfile();

  if (!isAdminRole(result.profile.role)) {
    redirect('/dashboard?error=forbidden');
  }

  return result;
}

export async function requireFinancialAdminProfile() {
  const result = await requireAdminProfile();
  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error || !data) redirect('/login?error=mfa_unavailable');
  if (data.currentLevel !== 'aal2' || data.nextLevel !== 'aal2') {
    if (data.nextLevel === 'aal2') redirect('/mfa-challenge?next=%2Fadmin%2Fcompetitions');
    redirect('/settings?tone=error&message=Enable%20two-factor%20authentication%20before%20financial%20actions.');
  }
  return result;
}

export async function getWalletAccount(userId: string): Promise<WalletAccount | null> {
  if (!isSupabaseConfigured()) return null;

  try {
    const supabase = await getSupabaseServerClient();
    const { data, error } = await supabase
      .from('wallet_accounts')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) return null;
    return data;
  } catch {
    return null;
  }
}

export type PublicProfile = {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  status: 'active' | 'suspended' | 'deleted';
  competitions_entered: number;
  competitions_won: number;
  created_at: string;
};

export async function getPublicProfile(username: string): Promise<PublicProfile | null> {
  if (!isSupabaseConfigured()) return null;

  try {
    const supabase = await getSupabaseServerClient();
    const { data, error } = await supabase.rpc('get_public_profile', {
      username_input: username,
    });

    if (error || !data || data.length === 0) return null;
    return data[0] as PublicProfile;
  } catch {
    return null;
  }
}

export type AdminSummary = {
  users: number;
  admins: number;
  walletReady: number;
  walletPending: number;
};

/**
 * Admin data is fetched with the service-role client so RLS does not have to
 * expose operational data to the browser. Never import this into client code.
 */
export async function getAdminSummary(): Promise<AdminSummary | null> {
  if (!isSupabaseConfigured()) return null;

  try {
    // Lazy import keeps the service client out of the client bundle.
    const { getSupabaseServiceClient } = await import('@backend/supabase/server');
    const supabase = getSupabaseServiceClient();

    const [users, admins, walletReady, walletPending] = await Promise.all([
      supabase.from('profiles').select('id', { count: 'exact', head: true }),
      supabase
        .from('profiles')
        .select('id', { count: 'exact', head: true })
        .in('role', ['admin', 'super_admin'] satisfies AppRole[]),
      supabase
        .from('wallet_accounts')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'ready'),
      supabase
        .from('wallet_accounts')
        .select('id', { count: 'exact', head: true })
        .in('status', ['pending', 'not_configured']),
    ]);

    return {
      users: users.count ?? 0,
      admins: admins.count ?? 0,
      walletReady: walletReady.count ?? 0,
      walletPending: walletPending.count ?? 0,
    };
  } catch {
    return null;
  }
}

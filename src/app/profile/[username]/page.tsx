import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AppHeader } from '@/components/app-header';
import { getPublicProfile } from '@backend/auth/guards';
import { isSupabaseConfigured } from '@/lib/config';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ username: string }>;
}): Promise<Metadata> {
  const { username } = await params;
  return {
    title: `${decodeURIComponent(username)} | Crypto Fantasy League`,
    description: 'Public Crypto Fantasy League competitor profile.',
  };
}

export default async function PublicProfilePage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  if (!isSupabaseConfigured()) {
    return (
      <ProfileShell>
        <PageMessage
          title="Public profiles are not available in demo mode"
          description="Connect Supabase to view real competitor profiles. Demo data remains local to your browser."
        />
      </ProfileShell>
    );
  }

  const { username: raw } = await params;
  const username = decodeURIComponent(raw);
  const profile = await getPublicProfile(username);

  if (!profile) notFound();

  const initials = (profile.display_name || profile.username || '?')
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

  return (
    <ProfileShell>
      <section className="overflow-hidden rounded-3xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)]">
        <div className="h-24 bg-gradient-to-r from-[var(--color-accent)] via-[var(--color-accent)]/60 to-transparent opacity-80 sm:h-28" />
        <div className="px-4 pb-5 sm:px-6 sm:pb-6">
          <div className="-mt-9 flex flex-col gap-3 sm:-mt-10 sm:flex-row sm:flex-wrap sm:items-end sm:justify-between sm:gap-4">
            <div className="flex min-w-0 items-end gap-3.5 sm:gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border-4 border-[var(--color-bg-secondary)] bg-[var(--color-bg-primary)] text-xl font-bold sm:h-20 sm:w-20 sm:text-2xl">
                {initials || '?'}
              </div>
              <div className="min-w-0 pb-0.5 sm:pb-1">
                <h1 className="break-words text-xl font-semibold leading-tight tracking-tight sm:text-2xl">
                  {profile.display_name || profile.username}
                </h1>
                <p className="break-all text-sm text-[var(--color-text-tertiary)]">@{profile.username}</p>
              </div>
            </div>
            <span className="badge-neutral self-start sm:self-auto">Member since {formatDate(profile.created_at)}</span>
          </div>

          <dl className="mt-6 grid gap-3 sm:mt-8 sm:grid-cols-3 sm:gap-4">
            <Stat label="Competitions entered" value={profile.competitions_entered} />
            <Stat label="Competitions won" value={profile.competitions_won} />
            <Stat
              label="Win rate"
              value={
                profile.competitions_entered > 0
                  ? `${Math.round((profile.competitions_won / profile.competitions_entered) * 100)}%`
                  : '—'
              }
            />
          </dl>
        </div>
      </section>

      <p className="mt-4 text-xs leading-relaxed text-[var(--color-text-muted)]">
        Public profiles never expose email addresses or private account details.
      </p>
    </ProfileShell>
  );
}

function ProfileShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)] text-[var(--color-text-primary)]">
      <AppHeader compactAccount />
      <main className="container-main max-w-3xl py-6 sm:py-10">{children}</main>
    </div>
  );
}

function PageMessage({ title, description }: { title: string; description: string }) {
  return (
    <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-8 text-center">
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[var(--color-text-tertiary)]">
        {description}
      </p>
      <Link href="/dashboard" className="btn-primary mt-6">
        Go to dashboard
      </Link>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-primary)] p-4">
      <dt className="text-xs uppercase tracking-wide text-[var(--color-text-muted)]">{label}</dt>
      <dd className="mt-1 font-mono text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  return new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric' }).format(date);
}

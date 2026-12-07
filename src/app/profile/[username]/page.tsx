import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AccountNav } from '@/components/account-nav';
import { ThemeToggleCompact } from '@/components/theme-toggle';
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
        <div className="h-28 bg-gradient-to-r from-[var(--color-accent)] via-[var(--color-accent)]/60 to-transparent opacity-80" />
        <div className="px-6 pb-6">
          <div className="-mt-10 flex flex-wrap items-end justify-between gap-4">
            <div className="flex items-end gap-4">
              <div className="flex h-20 w-20 items-center justify-center rounded-2xl border-4 border-[var(--color-bg-secondary)] bg-[var(--color-bg-primary)] text-2xl font-bold">
                {initials || '?'}
              </div>
              <div className="pb-1">
                <h1 className="text-2xl font-semibold tracking-tight">
                  {profile.display_name || profile.username}
                </h1>
                <p className="text-sm text-[var(--color-text-tertiary)]">@{profile.username}</p>
              </div>
            </div>
            <span className="badge-neutral">Member since {formatDate(profile.created_at)}</span>
          </div>

          <dl className="mt-8 grid gap-4 sm:grid-cols-3">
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

      <p className="mt-4 text-xs text-[var(--color-text-muted)]">
        Public profiles never expose email addresses or private account details.
      </p>
    </ProfileShell>
  );
}

function ProfileShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)] text-[var(--color-text-primary)]">
      <header className="sticky top-0 z-40 glass border-b border-[var(--color-border)]">
        <div className="container-main flex h-16 items-center justify-between">
          <Link href="/" className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-accent)] text-sm font-bold text-[var(--color-bg-primary)]">
              C
            </span>
            <span className="font-bold tracking-tight">Crypto Fantasy League</span>
          </Link>
          <div className="flex items-center gap-2">
            <ThemeToggleCompact />
            <AccountNav compact />
          </div>
        </div>
      </header>
      <main className="container-main max-w-3xl py-10">{children}</main>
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

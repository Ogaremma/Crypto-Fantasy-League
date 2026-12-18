import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AppHeader } from '@/components/app-header';
import { AccountSettings } from '@/components/account-settings';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { BackButton } from '@/components/back-button';
import { isSupabaseConfigured } from '@/lib/config';
import { getSupabaseServerClient } from '@backend/supabase/server';
import { getCurrentUser } from '@backend/auth/guards';
import { loadNotificationsForCurrentUser, type UserNotification } from '@backend/notifications/data';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS } from '@/lib/custodial-usdc';
import { markAllNotificationsReadAction, markNotificationReadAction } from '@/app/dashboard/actions';
import { updateSquadPersistenceAction } from './actions';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export default async function SettingsPage({
  searchParams,
}: {
  searchParams?: Promise<{ message?: string; tone?: string }>;
}) {
  if (!isSupabaseConfigured()) {
    return (
      <div className="min-h-screen bg-[var(--color-bg-primary)]">
        <AppHeader active="settings" />
        <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="card-glass border-[var(--color-negative)] p-6 text-sm text-[var(--color-negative)]">
            Supabase is not configured. Account settings are unavailable in this environment.
          </div>
        </main>
      </div>
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    redirect('/login?next=/settings');
  }
  const supabase = await getSupabaseServerClient();

  const sp = (await searchParams) ?? {};
  const [notifRes, prefRes] = await Promise.all([
    loadNotificationsForCurrentUser(20),
    supabase
      .from('profiles')
      .select('keep_squad_between_competitions' as any)
      .eq('id', user.id)
      .maybeSingle(),
  ]);

  const preferenceAvailable = !prefRes.error;
  const keepSquadBetweenCompetitions =
    preferenceAvailable && (prefRes.data as any)?.keep_squad_between_competitions === false ? false : true;

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader active="settings" />

      <main className="py-6 sm:pt-8 sm:pb-16">
        <div className="mx-auto max-w-3xl space-y-6 px-4 sm:px-6 lg:px-8">
          <BackButton fallbackHref="/dashboard" label="Back to Dashboard" />

          <div>
            <h1 className="page-title">Settings</h1>
            <p className="page-subtitle">Manage your account, security (MFA), squad persistence, appearance, and notifications.</p>
          </div>

          {sp.message && (
            <div
              role="status"
              className={cn(
                'card-glass p-4 text-sm',
                sp.tone === 'error'
                  ? 'border-[var(--color-negative)] text-[var(--color-negative)]'
                  : 'border-[var(--color-positive)] text-[var(--color-positive)]'
              )}
            >
              {sp.message}
            </div>
          )}

          {/* Real Account, Display Name, MFA & Sign Out */}
          <AccountSettings />

          {/* Competition Squad Persistence Preference */}
          <section className="card-glass p-6">
            <h2 className="text-lg font-semibold text-[var(--color-text-primary)]">Squad Persistence Between Competitions</h2>
            <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
              Choose whether your saved draft squad stays intact after you join a competition or resets so you draft fresh for the next contest. Locked competition snapshots are always immutable.
            </p>
            <form action={updateSquadPersistenceAction} className="mt-4 space-y-3">
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-3.5">
                <input
                  type="radio"
                  name="keepSquad"
                  value="true"
                  defaultChecked={keepSquadBetweenCompetitions}
                  className="mt-1"
                />
                <div className="text-sm">
                  <div className="font-medium text-[var(--color-text-primary)]">Keep my draft squad between competitions</div>
                  <div className="text-xs text-[var(--color-text-tertiary)]">
                    Reuse and tweak your lineup across daily and weekly contests.
                  </div>
                </div>
              </label>
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-3.5">
                <input
                  type="radio"
                  name="keepSquad"
                  value="false"
                  defaultChecked={!keepSquadBetweenCompetitions}
                  className="mt-1"
                />
                <div className="text-sm">
                  <div className="font-medium text-[var(--color-text-primary)]">Reset my draft squad after entering a competition</div>
                  <div className="text-xs text-[var(--color-text-tertiary)]">
                    Clears your mutable draft after locking an entry snapshot so each contest starts clean.
                  </div>
                </div>
              </label>
              <button type="submit" className="btn-primary btn-sm">
                Save Squad Preference
              </button>
              {!preferenceAvailable && (
                <p className="text-xs text-[var(--color-text-muted)]">
                  Default persistence is active until the pending staging migration (`20261210000004`) is applied.
                </p>
              )}
            </form>
          </section>

          {/* Real Appearance Settings */}
          <section className="card-glass flex items-center justify-between gap-4 p-6">
            <div>
              <h2 className="text-lg font-semibold text-[var(--color-text-primary)]">Appearance</h2>
              <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
                Switch between dark and light themes across the app.
              </p>
            </div>
            <ThemeToggleCompact />
          </section>

          {/* Real Notifications History */}
          <section className="card-glass p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-[var(--color-text-primary)]">Notifications</h2>
                <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                  Competition entries, scoring updates, and wallet confirmations.
                </p>
              </div>
              {notifRes.unreadCount > 0 && (
                <form action={markAllNotificationsReadAction}>
                  <button type="submit" className="btn-outline btn-sm">
                    Mark all read ({notifRes.unreadCount})
                  </button>
                </form>
              )}
            </div>
            {notifRes.notifications.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)]">No notifications yet.</p>
            ) : (
              <div className="space-y-2.5">
                {notifRes.notifications.map((n: UserNotification) => (
                  <div
                    key={n.id}
                    className={cn(
                      'rounded-xl border p-3.5 text-sm',
                      n.readAt
                        ? 'border-[var(--color-border)] bg-[var(--color-bg-secondary)]/60'
                        : 'border-[var(--color-accent)]/40 bg-[var(--color-accent-muted)]/30'
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--color-text-primary)]">{n.title}</div>
                        <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">{n.body}</p>
                      </div>
                      {!n.readAt && (
                        <form action={markNotificationReadAction}>
                          <input type="hidden" name="notificationId" value={n.id} />
                          <button type="submit" className="shrink-0 text-xs font-medium text-[var(--color-accent)] hover:underline">
                            Mark read
                          </button>
                        </form>
                      )}
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--color-text-muted)]">
                      <span>{new Date(n.createdAt).toLocaleString()}</span>
                      {n.actionUrl && (
                        <Link href={n.actionUrl} className="text-[var(--color-accent)] hover:underline">
                          Open →
                        </Link>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Platform & Network Info */}
          <section className="card-glass p-6">
            <h2 className="text-lg font-semibold text-[var(--color-text-primary)]">Network &amp; Platform</h2>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between gap-4 border-b border-[var(--color-border)] pb-2">
                <dt className="text-[var(--color-text-tertiary)]">Blockchain Network</dt>
                <dd className="font-mono text-[var(--color-text-primary)]">Base Sepolia (Chain ID {BASE_SEPOLIA_CHAIN_ID})</dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-[var(--color-border)] pb-2">
                <dt className="text-[var(--color-text-tertiary)]">Settlement Currency</dt>
                <dd className="truncate font-mono text-xs text-[var(--color-text-primary)]">{BASE_SEPOLIA_USDC_ADDRESS}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-[var(--color-text-tertiary)]">Resources</dt>
                <dd className="flex flex-wrap gap-3 text-xs text-[var(--color-accent)]">
                  <Link href="/wallet" className="hover:underline">Wallet</Link>
                  <Link href="/help" className="hover:underline">Rules &amp; FAQ</Link>
                  <Link href="/terms" className="hover:underline">Terms</Link>
                  <Link href="/privacy" className="hover:underline">Privacy</Link>
                  <Link href="/disclaimer" className="hover:underline">Disclaimer</Link>
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </main>
    </div>
  );
}

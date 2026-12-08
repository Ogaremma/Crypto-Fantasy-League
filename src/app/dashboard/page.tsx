import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSupabaseServerClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import { loadDraftSquadForCurrentUser } from '@backend/squad/data';
import { loadPointsWalletForCurrentUser } from '@backend/wallet/data';
import { DEMO_COMPETITIONS, DEMO_USER, formatUSDC as demoFormatUSDC } from '@/lib/demo-fixtures';
import { AppHeader } from '@/components/app-header';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

function formatTimeRemaining(targetDate: Date): string {
  const now = new Date();
  const diff = targetDate.getTime() - now.getTime();
  if (diff <= 0) return 'Ended';
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export default async function DashboardPage() {
  if (!isSupabaseConfigured()) {
    return (
      <Shell>
        <div className="card-glass p-6 border-[var(--color-negative)] text-[var(--color-negative)]">Supabase is not configured. Real squad persistence is unavailable.</div>
      </Shell>
    );
  }

  const supabase = await getSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login?next=/dashboard');

  const [result, pointsWallet] = await Promise.all([loadDraftSquadForCurrentUser(), loadPointsWalletForCurrentUser()]);
  const draft = result.draftSquad;
  const squadComplete = !!draft && draft.coins.length > 0 && !!draft.captainCoinId;
  const squadFP = draft?.totalFP ?? 0;
  const remainingFP = 700 - squadFP;
  const openComps = DEMO_COMPETITIONS.filter(c => c.status === 'registration_open');
  const inProgressComps = DEMO_COMPETITIONS.filter(c => c.status === 'in_progress');

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader active="dashboard" />

      <main className="py-6 sm:pt-8 sm:pb-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h1 className="page-title mb-1">Welcome back</h1>
              <p className="break-all text-sm text-[var(--color-text-secondary)]">{user.email}</p>
              {result.mode === 'test' && <p className="mt-2 text-xs leading-relaxed text-[var(--color-warning)]">Development test catalogue is active (dev-only FP values).</p>}
              {result.error && <p className="mt-2 text-xs leading-relaxed text-[var(--color-negative)]">{result.error}</p>}
              {pointsWallet.error && <p className="mt-2 text-xs leading-relaxed text-[var(--color-warning)]">Points wallet: {pointsWallet.error}</p>}
            </div>
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-3">
              <Link href="/build-squad" id="tour-build-squad" className="btn-primary w-full sm:w-auto">Build Squad</Link>
              <Link href="/competitions" className="btn-outline w-full sm:w-auto">Browse competitions</Link>
            </div>
          </div>

          <div className="mb-6 grid grid-cols-2 gap-3 sm:mb-8 sm:gap-4 lg:grid-cols-4">
            <StatCard label="USDC Balance (demo)" value={demoFormatUSDC(DEMO_USER.usdcBalance)} />
            <StatCard label="Total Winnings (demo)" value={demoFormatUSDC(DEMO_USER.totalWinnings)} positive />
            <StatCard label="Competitions Entered (demo)" value={String(DEMO_USER.competitionsEntered)} />
            <StatCard label="Competitions Won (demo)" value={String(DEMO_USER.competitionsWon)} positive />
          </div>

          <div className="mb-6 sm:mb-8">
            <div className="mb-3.5 flex items-center justify-between gap-3 sm:mb-4">
              <h2 className="section-title">Your Draft Squad</h2>
              <Link href="/build-squad" className="btn-outline btn-sm shrink-0">{draft ? 'Edit Squad' : 'Build Squad'}</Link>
            </div>

            {draft ? (
              <div className="card-glass p-4 sm:p-6">
                <div className="mb-4 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-[var(--color-text-secondary)]">
                  <span><span className="font-medium text-[var(--color-text-primary)]">{draft.coins.length}</span> coins selected</span>
                  <span>•</span>
                  <span>Captain: <span className="font-medium text-[var(--color-text-primary)]">{result.coins.find(c=>c.id===draft.captainCoinId)?.symbol ?? 'Set'}</span></span>
                </div>
                <div className="mb-5 grid gap-3 sm:mb-6 sm:grid-cols-2 lg:grid-cols-4">
                  {draft.coins.map((pick) => {
                    const coin = result.coins.find(c => c.id === pick.coinId);
                    return (
                      <div key={pick.coinId} className="min-w-0 rounded-xl bg-[var(--color-bg-secondary)] p-3.5 sm:p-4">
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <div className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-tertiary)]">{pick.category}</div>
                          {pick.isCaptain && <div className="shrink-0 text-xs font-medium text-[var(--color-warning)]">Captain 2x</div>}
                        </div>
                        <div className="truncate font-semibold text-[var(--color-text-primary)]">{coin?.symbol ?? 'Unknown'}</div>
                        <div className="truncate text-xs text-[var(--color-text-tertiary)]">{coin?.name ?? pick.coinId}</div>
                        <div className="mt-1 font-mono text-sm text-[var(--color-text-secondary)]">{pick.fpPriceSnapshot} FP</div>
                      </div>
                    );
                  })}
                </div>
                <div className="flex flex-col gap-4 border-t border-[var(--color-border)] pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="text-sm text-[var(--color-text-tertiary)]">Total FP</div>
                    <div className="font-mono text-xl font-bold text-[var(--color-text-primary)] sm:text-2xl">{draft.totalFP} / 700 FP</div>
                    <div className="mt-1 text-xs text-[var(--color-text-muted)]">Saved in Supabase {new Date(draft.updatedAt).toLocaleString()}</div>
                  </div>
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:gap-3">
                    <Link href="/competitions" className="btn-primary w-full sm:w-auto">Enter Competition</Link>
                    <Link href="/build-squad" className="btn-outline w-full sm:w-auto">Edit Squad</Link>
                  </div>
                </div>
              </div>
            ) : (
              <div className="card-glass p-6 text-center sm:p-8">
                <h3 className="mb-2 text-lg font-semibold text-[var(--color-text-primary)]">No saved draft squad</h3>
                <p className="mx-auto mb-6 max-w-lg text-sm leading-relaxed text-[var(--color-text-secondary)]">Pick your crypto characters within the 700 FP squad budget, choose a captain, and save. Your draft reloads after logout/login.</p>
                <Link href="/build-squad" className="btn-primary w-full sm:w-auto">Build Your Squad</Link>
              </div>
            )}
          </div>

          <div className="card-glass mb-6 p-4 sm:mb-8 sm:p-6">
            <div className="mb-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <h2 className="section-title">Squad Budget (FP)</h2>
                <p className="mt-1 text-xs leading-relaxed text-[var(--color-text-muted)]">FP is your squad-building budget. It is not the same as Performance Points earned from competitions.</p>
              </div>
              <span className={cn('badge self-start font-mono sm:self-auto', remainingFP >= 0 ? 'badge-success' : 'badge-destructive')}>{remainingFP >= 0 ? '+' : ''}{remainingFP} FP remaining</span>
            </div>
            <div className="mb-2 h-3 overflow-hidden rounded-full bg-[var(--color-bg-tertiary)]">
              <div className={cn('h-full rounded-full transition-all duration-500', remainingFP >= 0 ? 'bg-gradient-to-r from-emerald-500 to-emerald-600' : 'bg-gradient-to-r from-red-500 to-red-600')} style={{ width: `${Math.min(100, (squadFP / 700) * 100)}%` }} />
            </div>
            <div className="flex flex-wrap justify-between gap-2 text-xs text-[var(--color-text-tertiary)] sm:text-sm"><span>0 FP</span><span>{squadFP} FP used</span><span>700 FP max</span></div>
          </div>

          <div className="mb-6 grid gap-3 sm:mb-8 sm:grid-cols-3 sm:gap-4">
            <QuickStatCard label="Open Competitions (demo)" value={openComps.length} description="Available to enter now" href="/competitions" />
            <QuickStatCard label="Live Competitions (demo)" value={inProgressComps.length} description="Currently running" href="/competitions" />
            <QuickStatCard label="Draft Squad" value={squadComplete ? 'Ready' : 'Not ready'} description={squadComplete ? 'Saved in Supabase' : 'Build and save your squad'} href="/build-squad" positive={squadComplete} />
          </div>

          <section className="mb-8">
            <div className="mb-3.5 flex items-center justify-between gap-3 sm:mb-4"><h2 className="section-title">Competitions (demo)</h2><Link href="/competitions" className="shrink-0 text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]">View all →</Link></div>
            <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
              {DEMO_COMPETITIONS.slice(0,2).map((comp) => (
                <div key={comp.id} className="card-glass p-4 sm:p-5">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-[var(--color-text-primary)]">{comp.name}</span><span className="text-xs text-[var(--color-text-tertiary)]">{comp.status}</span></div>
                  <div className="text-sm leading-relaxed text-[var(--color-text-secondary)]">Entry {demoFormatUSDC(comp.entryFee)} USDC • closes {formatTimeRemaining(comp.registrationClosesAt)}</div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-[var(--color-bg-primary)] p-4 sm:p-8">{children}</div>;
}

function StatCard({ label, value, positive }: { label: string; value: string; positive?: boolean }) {
  return (
    <div className="card-glass min-w-0 p-4 sm:p-5">
      <div className="mb-1.5 text-[11px] uppercase leading-snug tracking-wide text-[var(--color-text-tertiary)] sm:mb-2 sm:text-xs">{label}</div>
      <div className={cn('stat-value truncate', positive ? 'text-[var(--color-positive)]' : 'text-[var(--color-text-primary)]')}>{value}</div>
    </div>
  );
}

function QuickStatCard({ label, value, description, href, positive }: { label: string; value: string | number; description: string; href: string; positive?: boolean }) {
  return (
    <Link href={href} className="card-glass block p-4 transition-colors hover:border-[var(--color-border-strong)] sm:p-5">
      <div className="mb-1.5 text-[11px] uppercase tracking-wide text-[var(--color-text-tertiary)] sm:mb-2 sm:text-xs">{label}</div>
      <div className={cn('text-xl font-bold sm:text-2xl', positive ? 'text-[var(--color-positive)]' : 'text-[var(--color-text-primary)]')}>{value}</div>
      <div className="mt-1 text-sm leading-relaxed text-[var(--color-text-secondary)]">{description}</div>
    </Link>
  );
}

import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSupabaseServerClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import { loadDraftSquadForCurrentUser } from '@backend/squad/data';
import { loadPointsWalletForCurrentUser } from '@backend/wallet/data';
import { DEMO_COMPETITIONS, DEMO_USER, formatUSDC as demoFormatUSDC } from '@/lib/demo-fixtures';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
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
      <header className="sticky top-0 z-50 glass border-b border-[var(--color-border)]">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between">
            <Link href="/" className="flex items-center gap-3" aria-label="Crypto Fantasy League Home">
              <svg className="h-9 w-9" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="16" cy="16" r="14" stroke="currentColor" strokeWidth="2"/><path d="M16 8L22 14V22L16 28L10 22V14L16 8Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/><path d="M16 14V22" stroke="currentColor" strokeWidth="2"/><path d="M10 14L16 22" stroke="currentColor" strokeWidth="2"/><path d="M22 14L16 22" stroke="currentColor" strokeWidth="2"/></svg>
              <span className="font-bold text-xl tracking-tight">Crypto Fantasy League</span>
            </Link>
            <nav className="hidden md:flex items-center gap-6">
              <Link href="/dashboard" className="text-sm font-medium text-[var(--color-text-primary)] font-semibold">Dashboard</Link>
              <Link href="/competitions" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Competitions</Link>
              <Link href="/build-squad" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Build Squad</Link>
              <Link href="/leaderboard" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Leaderboard</Link>
              <Link href="/entries" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">My Entries</Link>
            </nav>
            <div className="flex items-center gap-3"><ThemeToggleCompact /><AccountNav /></div>
          </div>
        </div>
      </header>

      <main className="pt-8 pb-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-8 flex items-center justify-between gap-4">
            <div>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-text-primary)] mb-1">Welcome back</h1>
              <p className="text-[var(--color-text-secondary)] text-sm">{user.email}</p>
              {result.mode === 'test' && <p className="mt-2 text-xs text-[var(--color-warning)]">Development test catalogue is active (dev-only FP values).</p>}
              {result.error && <p className="mt-2 text-xs text-[var(--color-negative)]">{result.error}</p>}
              {pointsWallet.error && <p className="mt-2 text-xs text-[var(--color-warning)]">Points wallet: {pointsWallet.error}</p>}
            </div>
            <div className="flex items-center gap-3">
              <Link href="/build-squad" id="tour-build-squad" className="btn-primary">Build Squad</Link>
              <Link href="/competitions" className="btn-outline hidden sm:inline-flex">Browse competitions</Link>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <StatCard label="USDC Balance (demo)" value={demoFormatUSDC(DEMO_USER.usdcBalance)} />
            <StatCard label="Total Winnings (demo)" value={demoFormatUSDC(DEMO_USER.totalWinnings)} positive />
            <StatCard label="Competitions Entered (demo)" value={String(DEMO_USER.competitionsEntered)} />
            <StatCard label="Competitions Won (demo)" value={String(DEMO_USER.competitionsWon)} positive />
          </div>

          <div className="mb-8">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-semibold text-[var(--color-text-primary)]">Your Draft Squad</h2>
              <Link href="/build-squad" className="btn-outline btn-sm">{draft ? 'Edit Squad' : 'Build Squad'}</Link>
            </div>

            {draft ? (
              <div className="card-glass p-6">
                <div className="mb-4 flex flex-wrap gap-2 text-sm text-[var(--color-text-secondary)]">
                  <span><span className="text-[var(--color-text-primary)] font-medium">{draft.coins.length}</span> coins selected</span>
                  <span>•</span>
                  <span>Captain: <span className="text-[var(--color-text-primary)] font-medium">{result.coins.find(c=>c.id===draft.captainCoinId)?.symbol ?? 'Set'}</span></span>
                </div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
                  {draft.coins.map((pick) => {
                    const coin = result.coins.find(c => c.id === pick.coinId);
                    return (
                      <div key={pick.coinId} className="p-4 rounded-xl bg-[var(--color-bg-secondary)]">
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <div className="text-xs font-medium text-[var(--color-text-tertiary)] uppercase tracking-wide">{pick.category}</div>
                          {pick.isCaptain && <div className="text-xs text-[var(--color-warning)]">Captain 2x</div>}
                        </div>
                        <div className="font-semibold text-[var(--color-text-primary)]">{coin?.symbol ?? 'Unknown'}</div>
                        <div className="text-xs text-[var(--color-text-tertiary)]">{coin?.name ?? pick.coinId}</div>
                        <div className="text-sm font-mono text-[var(--color-text-secondary)] mt-1">{pick.fpPriceSnapshot} FP</div>
                      </div>
                    );
                  })}
                </div>
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4 border-t border-[var(--color-border)]">
                  <div>
                    <div className="text-sm text-[var(--color-text-tertiary)]">Total FP</div>
                    <div className="text-2xl font-bold font-mono text-[var(--color-text-primary)]">{draft.totalFP} / 700 FP</div>
                    <div className="text-xs text-[var(--color-text-muted)] mt-1">Saved in Supabase {new Date(draft.updatedAt).toLocaleString()}</div>
                  </div>
                  <div className="flex gap-3">
                    <Link href="/competitions" className="btn-primary">Enter Competition</Link>
                    <Link href="/build-squad" className="btn-outline">Edit Squad</Link>
                  </div>
                </div>
              </div>
            ) : (
              <div className="card-glass p-8 text-center">
                <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-2">No saved draft squad</h3>
                <p className="text-[var(--color-text-secondary)] mb-6">Pick your crypto characters within the 700 FP squad budget, choose a captain, and save. Your draft reloads after logout/login.</p>
                <Link href="/build-squad" className="btn-primary">Build Your Squad</Link>
              </div>
            )}
          </div>

          <div className="card-glass p-6 mb-8">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-xl font-semibold text-[var(--color-text-primary)]">Squad Budget (FP)</h2>
                <p className="text-xs text-[var(--color-text-muted)] mt-1">FP is your squad-building budget. It is not the same as Performance Points earned from competitions.</p>
              </div>
              <span className={cn('badge font-mono', remainingFP >= 0 ? 'badge-success' : 'badge-destructive')}>{remainingFP >= 0 ? '+' : ''}{remainingFP} FP remaining</span>
            </div>
            <div className="h-3 rounded-full bg-[var(--color-bg-tertiary)] overflow-hidden mb-2">
              <div className={cn('h-full rounded-full transition-all duration-500', remainingFP >= 0 ? 'bg-gradient-to-r from-emerald-500 to-emerald-600' : 'bg-gradient-to-r from-red-500 to-red-600')} style={{ width: `${Math.min(100, (squadFP / 700) * 100)}%` }} />
            </div>
            <div className="flex justify-between text-sm text-[var(--color-text-tertiary)]"><span>0 FP</span><span>{squadFP} FP used</span><span>700 FP max</span></div>
          </div>

          <div className="grid sm:grid-cols-3 gap-4 mb-8">
            <QuickStatCard label="Open Competitions (demo)" value={openComps.length} description="Available to enter now" href="/competitions" />
            <QuickStatCard label="Live Competitions (demo)" value={inProgressComps.length} description="Currently running" href="/competitions" />
            <QuickStatCard label="Draft Squad" value={squadComplete ? 'Ready' : 'Not ready'} description={squadComplete ? 'Saved in Supabase' : 'Build and save your squad'} href="/build-squad" positive={squadComplete} />
          </div>

          <section className="mb-8">
            <div className="flex items-center justify-between mb-4"><h2 className="text-xl font-semibold text-[var(--color-text-primary)]">Competitions (demo)</h2><Link href="/competitions" className="text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]">View all →</Link></div>
            <div className="grid gap-4 sm:grid-cols-2">
              {DEMO_COMPETITIONS.slice(0,2).map((comp) => (
                <div key={comp.id} className="card-glass p-5">
                  <div className="flex items-center justify-between mb-2"><span className="font-semibold text-[var(--color-text-primary)]">{comp.name}</span><span className="text-xs text-[var(--color-text-tertiary)]">{comp.status}</span></div>
                  <div className="text-sm text-[var(--color-text-secondary)]">Entry {demoFormatUSDC(comp.entryFee)} USDC • closes {formatTimeRemaining(comp.registrationClosesAt)}</div>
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
  return <div className="min-h-screen bg-[var(--color-bg-primary)] p-8">{children}</div>;
}

function StatCard({ label, value, positive }: { label: string; value: string; positive?: boolean }) {
  return (
    <div className="card-glass p-5">
      <div className="text-xs text-[var(--color-text-tertiary)] uppercase tracking-wide mb-2">{label}</div>
      <div className={cn('text-2xl font-bold font-mono', positive ? 'text-[var(--color-positive)]' : 'text-[var(--color-text-primary)]')}>{value}</div>
    </div>
  );
}

function QuickStatCard({ label, value, description, href, positive }: { label: string; value: string | number; description: string; href: string; positive?: boolean }) {
  return (
    <Link href={href} className="card-glass p-5 block hover:border-[var(--color-border-strong)] transition-colors">
      <div className="text-xs text-[var(--color-text-tertiary)] uppercase tracking-wide mb-2">{label}</div>
      <div className={cn('text-2xl font-bold', positive ? 'text-[var(--color-positive)]' : 'text-[var(--color-text-primary)]')}>{value}</div>
      <div className="text-sm text-[var(--color-text-secondary)] mt-1">{description}</div>
    </Link>
  );
}

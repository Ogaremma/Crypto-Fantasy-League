'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { DEMO_USER, DEMO_COMPETITIONS, DEMO_SQUAD, DEMO_COINS, formatUSDC as demoFormatUSDC, CoinCategory } from '@/lib/demo-fixtures';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
import { isSquadComplete } from '@/lib/squad-validation';
import { cn } from '@/lib/utils';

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

export default function DashboardPage() {
  const [isHydrated, setIsHydrated] = useState(false);
  const [savedSquad, setSavedSquad] = useState<typeof DEMO_SQUAD | null>(null);
  const [squadComplete, setSquadComplete] = useState(false);

      useEffect(() => {
        setIsHydrated(true);
        if (typeof window !== 'undefined') {
          const stored = localStorage.getItem('demo-squad');
          if (stored) {
            try {
              const parsed = JSON.parse(stored);
              const coinMap = new Map<CoinCategory, string>(
                Object.entries(parsed.selectedCoins || {}) as [CoinCategory, string][]
              );
              setSavedSquad(parsed);
              setSquadComplete(isSquadComplete(coinMap, parsed.captainCoinId || null));
            } catch {
              // Ignore parse errors
            }
          }
        }
      }, []);

  const squadFP = savedSquad ? savedSquad.totalFP : 0;
  const remainingFP = 700 - squadFP;

  if (!isHydrated) {
    return (
      <div className="min-h-screen bg-[var(--color-bg-primary)]">
        <header className="sticky top-0 z-50 glass border-b border-[var(--color-border)]">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex h-16 items-center justify-between">
              <Link href="/" className="flex items-center gap-3" aria-label="Crypto Fantasy League Home">
                <svg className="h-9 w-9" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                  <circle cx="16" cy="16" r="14" stroke="currentColor" strokeWidth="2"/>
                  <path d="M16 8L22 14V22L16 28L10 22V14L16 8Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>
                  <path d="M16 14V22" stroke="currentColor" strokeWidth="2"/>
                  <path d="M10 14L16 22" stroke="currentColor" strokeWidth="2"/>
                  <path d="M22 14L16 22" stroke="currentColor" strokeWidth="2"/>
                </svg>
                <span className="font-bold text-xl tracking-tight">Crypto Fantasy League</span>
              </Link>
              <div className="flex items-center gap-3">
                <ThemeToggleCompact />
                <AccountNav />
              </div>
            </div>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center">
          <div className="animate-pulse space-y-4 w-96">
            <div className="h-8 bg-[var(--color-bg-tertiary)] rounded-xl"></div>
            <div className="h-8 bg-[var(--color-bg-tertiary)] rounded-xl w-3/4"></div>
            <div className="h-8 bg-[var(--color-bg-tertiary)] rounded-xl w-1/2"></div>
          </div>
        </main>
      </div>
    );
  }

  const dailyComps = DEMO_COMPETITIONS.filter(c => c.frequency === 'daily');
  const weeklyComps = DEMO_COMPETITIONS.filter(c => c.frequency === 'weekly');
  const openComps = DEMO_COMPETITIONS.filter(c => c.status === 'registration_open');
  const inProgressComps = DEMO_COMPETITIONS.filter(c => c.status === 'in_progress');

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <header className="sticky top-0 z-50 glass border-b border-[var(--color-border)]">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between">
            <Link href="/" className="flex items-center gap-3" aria-label="Crypto Fantasy League Home">
              <svg className="h-9 w-9" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <circle cx="16" cy="16" r="14" stroke="currentColor" strokeWidth="2"/>
                <path d="M16 8L22 14V22L16 28L10 22V14L16 8Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>
                <path d="M16 14V22" stroke="currentColor" strokeWidth="2"/>
                <path d="M10 14L16 22" stroke="currentColor" strokeWidth="2"/>
                <path d="M22 14L16 22" stroke="currentColor" strokeWidth="2"/>
              </svg>
              <span className="font-bold text-xl tracking-tight">Crypto Fantasy League</span>
            </Link>

            <nav className="hidden md:flex items-center gap-6">
              <Link href="/dashboard" className="text-sm font-medium text-[var(--color-text-primary)] font-semibold">Dashboard</Link>
              <Link href="/competitions" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Competitions</Link>
              <Link href="/build-squad" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Build Squad</Link>
              <Link href="/leaderboard" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Leaderboard</Link>
              <Link href="/entries" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">My Entries</Link>
            </nav>

            <div className="flex items-center gap-3">
              <ThemeToggleCompact />
              <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--color-accent-muted)] text-[var(--color-accent)] text-xs font-medium">
                DEMO MODE
              </div>
              <AccountNav />
            </div>
          </div>
        </div>
      </header>

      <main className="pt-8 pb-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-8">
            <div className="flex items-center justify-between mb-2">
              <div>
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-text-primary)] mb-1">
                  Welcome back, <span className="text-gradient">{DEMO_USER.username}</span>
                </h1>
                <p className="text-[var(--color-text-secondary)]">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--color-warning-bg)] text-[var(--color-warning)] text-xs font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-warning)]" aria-hidden="true"></span>
                    DEMO MODE — Illustrative data only
                  </span>
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Link href="/build-squad" id="tour-build-squad" className="btn-primary">
                  Build Squad
                </Link>
                <Link href="/competitions" className="btn-outline hidden sm:inline-flex">Browse competitions</Link>
              </div>
            </div>
          </div>

          {/* Wallet Balance & Stats */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <StatCard
              label="USDC Balance"
              value={demoFormatUSDC(DEMO_USER.usdcBalance)}
              icon={<WalletIcon />}
            />
            <StatCard
              label="Total Winnings"
              value={demoFormatUSDC(DEMO_USER.totalWinnings)}
              icon={<TrophyIcon />}
              positive
            />
            <StatCard
              label="Competitions Entered"
              value={DEMO_USER.competitionsEntered.toString()}
              icon={<CalendarIcon />}
            />
            <StatCard
              label="Competitions Won"
              value={DEMO_USER.competitionsWon.toString()}
              icon={<MedalIcon />}
              positive
            />
          </div>

          {/* Current Squad Summary */}
          <div className="mb-8">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-semibold text-[var(--color-text-primary)]">Your Squad</h2>
              <Link href="/build-squad" className="btn-outline btn-sm">
                {savedSquad ? 'Edit Squad' : 'Build Squad'}
              </Link>
            </div>
            
            {savedSquad ? (
              <div className="card-glass p-6">
                <div className="grid sm:grid-cols-2 lg:grid-cols-6 gap-4 mb-6">
                  {['L1', 'L2', 'DeFi', 'Gaming', 'RWA'].map((category) => {
                    const coinId = savedSquad.coins.find(c => c.category === category)?.coinId;
                    const coin = coinId ? DEMO_COINS.find(c => c.id === coinId) : null;
                    const isCaptain = savedSquad.captainCoinId === coinId;
                    
                    return (
                      <div key={category} className={cn(
                        'p-4 rounded-xl text-center',
                        coin ? 'bg-[var(--color-bg-secondary)]' : 'bg-[var(--color-bg-tertiary)] border-2 border-dashed border-[var(--color-border)]'
                      )}>
                        <div className="text-xs font-medium text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">{category}</div>
                        {coin ? (
                          <div>
                            <div className="flex items-center justify-center gap-1 mb-1">
                              <span className="font-semibold text-[var(--color-text-primary)]">{coin.symbol}</span>
                              {isCaptain && (
                                <span className="inline-flex items-center gap-1 text-xs text-[var(--color-warning)]">
                                  <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976 2.888a1 1 0 00-.363 1.118l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118z" /></svg>
                                  Captain
                                </span>
                              )}
                            </div>
                            <div className="text-sm font-mono text-[var(--color-text-secondary)]">{coin.fpPrice} FP</div>
                          </div>
                        ) : (
                          <div className="text-sm text-[var(--color-text-muted)]">Not selected</div>
                        )}
                      </div>
                    );
                  })}
                </div>
                
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4 border-t border-[var(--color-border)]">
                  <div className="text-center sm:text-left">
                    <div className="text-sm text-[var(--color-text-tertiary)]">Total FP</div>
                    <div className="text-2xl font-bold font-mono text-[var(--color-text-primary)]">
                      {savedSquad.totalFP} / 700 FP
                    </div>
                  </div>
                  <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                    <Link href="/competitions" className="btn-primary w-full sm:w-auto">
                      Enter Competition
                    </Link>
                    <Link href="/build-squad" className="btn-outline w-full sm:w-auto">
                      Edit Squad
                    </Link>
                  </div>
                </div>
              </div>
            ) : (
              <div className="card-glass p-8 text-center">
                <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)]">
                  <svg className="h-8 w-8" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                  </svg>
                </div>
                <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-2">No Squad Built Yet</h3>
                <p className="text-[var(--color-text-secondary)] mb-6">Create your first squad to start competing.</p>
                <Link href="/build-squad" className="btn-primary">
                  Build Your Squad
                </Link>
              </div>
            )}
          </div>

          {/* Fantasy Budget */}
          <div className="card-glass p-6 mb-8">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-semibold text-[var(--color-text-primary)]">Fantasy Budget</h2>
              <span className={cn('badge font-mono', remainingFP >= 0 ? 'badge-success' : 'badge-destructive')}>
                {remainingFP >= 0 ? '+' : ''}{remainingFP} FP remaining
              </span>
            </div>
            <div className="h-3 rounded-full bg-[var(--color-bg-tertiary)] overflow-hidden mb-2">
              <div
                className={cn(
                  'h-full rounded-full transition-all duration-500',
                  remainingFP >= 0 ? 'bg-gradient-to-r from-emerald-500 to-emerald-600' : 'bg-gradient-to-r from-red-500 to-red-600'
                )}
                style={{ width: `${Math.min(100, (squadFP / 700) * 100)}%` }}
              />
            </div>
            <div className="flex justify-between text-sm text-[var(--color-text-tertiary)]">
              <span>0 FP</span>
              <span>{squadFP} FP used</span>
              <span>700 FP max</span>
            </div>
          </div>

          {/* Quick Stats */}
          <div className="grid sm:grid-cols-3 gap-4 mb-8">
            <QuickStatCard
              label="Open Competitions"
              value={openComps.length}
              description="Available to enter now"
              icon={<CalendarIcon />}
              href="/competitions"
            />
            <QuickStatCard
              label="Live Competitions"
              value={inProgressComps.length}
              description="Currently running"
              icon={<ActivityIcon />}
              href="/competitions"
            />
            <QuickStatCard
              label="Squad Complete"
              value={squadComplete ? 'Yes' : 'No'}
              description={squadComplete ? 'Ready to compete' : 'Build your squad first'}
              icon={squadComplete ? <CheckCircleIcon /> : <AlertCircleIcon />}
              href={squadComplete ? '/competitions' : '/build-squad'}
              positive={squadComplete}
            />
          </div>

          {/* Daily Competitions */}
          <section className="mb-8">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-semibold text-[var(--color-text-primary)]">Daily Competitions</h2>
              <Link href="/competitions?type=daily" className="text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]">View all →</Link>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {dailyComps.map((comp) => (
                <CompetitionCard key={comp.id} competition={comp} />
              ))}
            </div>
          </section>

          {/* Weekly Competitions */}
          <section className="mb-8">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-semibold text-[var(--color-text-primary)]">Weekly Competitions</h2>
              <Link href="/competitions?type=weekly" className="text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]">View all →</Link>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              {weeklyComps.map((comp) => (
                <CompetitionCard key={comp.id} competition={comp} />
              ))}
            </div>
          </section>

          {/* Demo Notice */}
          <div className="card-glass border-[var(--color-warning)] p-6">
            <div className="flex items-start gap-3">
              <svg className="flex-shrink-0 w-5 h-5 text-[var(--color-warning)] mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
              <div>
                <h3 className="font-semibold text-[var(--color-warning)] mb-2">Demo Mode Active</h3>
                <ul className="space-y-1 text-sm text-[var(--color-text-secondary)]">
                  <li>• All data shown is illustrative and not real</li>
                  <li>• No real USDC transactions or blockchain interaction</li>
                  <li>• Squad data is stored locally in your browser only</li>
                  <li>• Competition results are simulated for demonstration</li>
                  <li>• FP prices are demo values, not approved production prices</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-[var(--color-border)] bg-[var(--color-bg-secondary)] py-8">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <p className="text-sm text-[var(--color-text-muted)]">
              Built on Base Sepolia. Not financial advice. Testnet only during development.
            </p>
            <div className="flex items-center gap-4">
              <ThemeToggleCompact />
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}

function StatCard({ label, value, icon, positive }: { label: string; value: string; icon: React.ReactNode; positive?: boolean }) {
  return (
    <div className="card-glass p-6">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-sm text-[var(--color-text-tertiary)] mb-1">{label}</div>
          <div className={cn('text-2xl font-bold font-mono', positive ? 'text-[var(--color-positive)]' : 'text-[var(--color-text-primary)]')}>
            {value} USDC
          </div>
        </div>
        <div className="w-12 h-12 rounded-xl bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)]">
          {icon}
        </div>
      </div>
    </div>
  );
}

function QuickStatCard({ label, value, description, icon, href, positive }: { label: string; value: string | number; description: string; icon: React.ReactNode; href: string; positive?: boolean }) {
  return (
    <Link href={href} className="card-glass card-hover p-6 group">
      <div className="flex items-start justify-between">
        <div>
          <div className="text-sm text-[var(--color-text-tertiary)] mb-1">{label}</div>
          <div className={cn('text-2xl font-bold', positive ? 'text-[var(--color-positive)]' : 'text-[var(--color-text-primary)]')}>
            {value}
          </div>
        </div>
        <div className="w-10 h-10 rounded-xl bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)] group-hover:scale-110 transition-transform">
          {icon}
        </div>
      </div>
      <div className="mt-4 pt-4 border-t border-[var(--color-border)] text-sm text-[var(--color-text-tertiary)]">
        {description}
      </div>
    </Link>
  );
}

function CompetitionCard({ competition }: { competition: typeof DEMO_COMPETITIONS[0] }) {
  const timeRemaining = formatTimeRemaining(competition.registrationClosesAt);
  const isOpen = competition.status === 'registration_open';
  const isUpcoming = competition.status === 'upcoming';
  const isLive = competition.status === 'in_progress';

  return (
    <div className={cn(
      'card-glass p-6 transition-all duration-300',
      isOpen ? 'ring-2 ring-[var(--color-positive)]' : ''
    )}>
      <div className="flex items-start justify-between mb-3">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="font-semibold text-[var(--color-text-primary)]">{competition.name}</span>
            {isOpen && <span className="badge-success text-xs">Open</span>}
            {isUpcoming && <span className="badge-outline text-xs">Upcoming</span>}
            {isLive && <span className="badge-warning text-xs">Live</span>}
          </div>
          <div className="text-sm text-[var(--color-text-tertiary)]">
            {competition.frequency === 'daily' ? 'Daily' : 'Weekly'} • {demoFormatUSDC(competition.entryFee)} USDC entry
          </div>
        </div>
        <div className="text-right">
          <div className="font-mono text-[var(--color-text-primary)]">{timeRemaining}</div>
          <div className="text-xs text-[var(--color-text-tertiary)]">Registration closes</div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4 mb-4">
        <div className="text-center p-3 rounded-xl bg-[var(--color-bg-secondary)]">
          <div className="font-bold text-[var(--color-text-primary)]">{competition.currentParticipants}</div>
          <div className="text-xs text-[var(--color-text-tertiary)]">/ {competition.maxParticipants}</div>
        </div>
        <div className="text-center p-3 rounded-xl bg-[var(--color-bg-secondary)]">
          <div className="font-bold text-[var(--color-text-primary)]">{demoFormatUSDC(competition.prizePool)}</div>
          <div className="text-xs text-[var(--color-text-tertiary)]">Prize Pool</div>
        </div>
        <div className="text-center p-3 rounded-xl bg-[var(--color-bg-secondary)]">
          <div className="font-bold text-[var(--color-text-primary)]">5%</div>
          <div className="text-xs text-[var(--color-text-tertiary)]">Platform Fee</div>
        </div>
      </div>

      <Link 
        href={`/competitions/${competition.id}`} 
        className={cn(
          'btn-primary w-full',
          !isOpen && 'opacity-50 pointer-events-none'
        )}
        aria-disabled={!isOpen}
      >
        {isOpen ? 'Enter Competition' : isUpcoming ? 'Opens Soon' : 'Live Now'}
      </Link>
    </div>
  );
}

// Icons
function WalletIcon() {
  return (
    <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2h2" />
    </svg>
  );
}

function TrophyIcon() {
  return (
    <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
    </svg>
  );
}

function CalendarIcon() {
  return (
    <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
    </svg>
  );
}

function MedalIcon() {
  return (
    <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
    </svg>
  );
}

function ActivityIcon() {
  return (
    <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
    </svg>
  );
}

function CheckCircleIcon() {
  return (
    <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}

function AlertCircleIcon() {
  return (
    <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
    </svg>
  );
}
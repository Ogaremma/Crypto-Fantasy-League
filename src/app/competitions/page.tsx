'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { DEMO_COMPETITIONS, formatUSDC, formatTimeRemaining } from '@/lib/demo-fixtures';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
import { cn } from '@/lib/utils';

type Tab = 'all' | 'daily' | 'weekly' | 'open' | 'live' | 'upcoming';

export default function CompetitionsPage() {
  const [activeTab, setActiveTab] = useState<Tab>('all');
  const [isHydrated, setIsHydrated] = useState(false);
  const [savedSquad, setSavedSquad] = useState<{ totalFP: number; captainCoinId: string } | null>(null);

  useEffect(() => {
    setIsHydrated(true);
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('demo-squad');
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          setSavedSquad({ totalFP: parsed.totalFP || 0, captainCoinId: parsed.captainCoinId || null });
        } catch {
          // Ignore parse errors
        }
      }
    }
  }, []);

  const filteredComps = DEMO_COMPETITIONS.filter((comp) => {
    if (activeTab === 'all') return true;
    if (activeTab === 'daily') return comp.frequency === 'daily';
    if (activeTab === 'weekly') return comp.frequency === 'weekly';
    if (activeTab === 'open') return comp.status === 'registration_open';
    if (activeTab === 'live') return comp.status === 'in_progress';
    if (activeTab === 'upcoming') return comp.status === 'upcoming';
    return true;
  });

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

  const tabs: { id: Tab; label: string; count: number }[] = [
    { id: 'all', label: 'All', count: DEMO_COMPETITIONS.length },
    { id: 'daily', label: 'Daily', count: DEMO_COMPETITIONS.filter(c => c.frequency === 'daily').length },
    { id: 'weekly', label: 'Weekly', count: DEMO_COMPETITIONS.filter(c => c.frequency === 'weekly').length },
    { id: 'open', label: 'Open', count: DEMO_COMPETITIONS.filter(c => c.status === 'registration_open').length },
    { id: 'live', label: 'Live', count: DEMO_COMPETITIONS.filter(c => c.status === 'in_progress').length },
    { id: 'upcoming', label: 'Upcoming', count: DEMO_COMPETITIONS.filter(c => c.status === 'upcoming').length },
  ];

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
              <Link href="/dashboard" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Dashboard</Link>
              <Link href="/competitions" className="text-sm font-medium text-[var(--color-text-primary)] font-semibold">Competitions</Link>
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

      <main id="tour-competitions" className="pt-8 pb-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-8">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
              <div>
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-text-primary)] mb-1">Competitions</h1>
                <p className="text-[var(--color-text-secondary)]">Enter daily and weekly competitions. Top 50% win prizes.</p>
              </div>
              <div className="flex items-center gap-3">
                <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--color-accent-muted)] text-[var(--color-accent)] text-xs font-medium">
                  DEMO MODE
                </div>
                <Link href="/build-squad" className="btn-primary hidden sm:inline-flex">Build Squad</Link>
              </div>
            </div>
          </div>

          {/* Demo Notice */}
          <div className="card-glass border-[var(--color-warning)] p-4 mb-8">
            <div className="flex items-start gap-3">
              <svg className="flex-shrink-0 w-5 h-5 text-[var(--color-warning)] mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
              <div className="text-sm text-[var(--color-text-secondary)]">
                <strong className="text-[var(--color-warning)]">Demo Mode:</strong> All competitions, entry fees, prize pools, and participant counts are illustrative. No real USDC transactions occur. Squad data is stored locally in your browser.
              </div>
            </div>
          </div>

          {/* Tab Navigation */}
          <div className="flex flex-wrap gap-2 mb-8" role="tablist" aria-label="Competition filters">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                role="tab"
                aria-selected={activeTab === tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={cn(
                  'px-4 py-2 rounded-xl text-sm font-medium transition-all duration-200',
                  activeTab === tab.id
                    ? 'bg-[var(--color-accent)] text-[var(--color-bg-primary)]'
                    : 'bg-[var(--color-bg-secondary)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-tertiary)] hover:text-[var(--color-text-primary)]'
                )}
              >
                {tab.label} <span className="ml-2 px-2 py-0.5 rounded-full bg-[var(--color-bg-tertiary)] text-xs">{tab.count}</span>
              </button>
            ))}
          </div>

          {/* Competitions Grid */}
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {filteredComps.length === 0 ? (
              <div className="col-span-full card-glass p-12 text-center">
                <svg className="w-12 h-12 mx-auto mb-4 text-[var(--color-text-muted)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                </svg>
                <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-2">No competitions found</h3>
                <p className="text-[var(--color-text-tertiary)]">Try adjusting your filters or check back later.</p>
              </div>
            ) : (
              filteredComps.map((comp) => (
                <CompetitionCard key={comp.id} competition={comp} savedSquad={savedSquad} />
              ))
            )}
          </div>

          {/* Demo Footer Notice */}
          <div className="mt-12 card-glass border-[var(--color-warning)] p-6">
            <div className="flex items-start gap-3">
              <svg className="flex-shrink-0 w-5 h-5 text-[var(--color-warning)] mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
              <div>
                <h3 className="font-semibold text-[var(--color-warning)] mb-3">How Competitions Work (Demo)</h3>
                <ul className="space-y-2 text-sm text-[var(--color-text-secondary)]">
                  <li className="flex items-start gap-2"><span className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent)] flex-shrink-0 mt-0.5" /><span>Entry fee paid in native USDC on Base Sepolia (simulated in demo)</span></li>
                  <li className="flex items-start gap-2"><span className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent)] flex-shrink-0 mt-0.5" /><span>5% platform fee deducted from each entry</span></li>
                  <li className="flex items-start gap-2"><span className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent)] flex-shrink-0 mt-0.5" /><span>95% of entry fees form the prize pool</span></li>
                  <li className="flex items-start gap-2"><span className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent)] flex-shrink-0 mt-0.5" /><span>Top 50% of participants win prizes from the pool</span></li>
                  <li className="flex items-start gap-2"><span className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent)] flex-shrink-0 mt-0.5" /><span>Scores based on real CoinGecko price % changes during competition</span></li>
                  <li className="flex items-start gap-2"><span className="w-1.5 h-1.5 rounded-full bg-[var(--color-accent)] flex-shrink-0 mt-0.5" /><span>Captain coin earns 2× score multiplier</span></li>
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

function CompetitionCard({ competition, savedSquad }: { competition: typeof DEMO_COMPETITIONS[0]; savedSquad: { totalFP: number; captainCoinId: string } | null }) {
  const isOpen = competition.status === 'registration_open';
  const isUpcoming = competition.status === 'upcoming';
  const isLive = competition.status === 'in_progress';
  const canEnterComp = isOpen && savedSquad !== null;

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
            {competition.frequency === 'daily' ? 'Daily' : 'Weekly'} • {formatUSDC(competition.entryFee)} USDC entry
          </div>
        </div>
        <div className="text-right">
          <div className="font-mono text-[var(--color-text-primary)]">{formatTimeRemaining(competition.registrationClosesAt)}</div>
          <div className="text-xs text-[var(--color-text-tertiary)]">Registration closes</div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-4 mb-4">
        <div className="text-center p-3 rounded-xl bg-[var(--color-bg-secondary)]">
          <div className="font-bold text-[var(--color-text-primary)]">{competition.currentParticipants}</div>
          <div className="text-xs text-[var(--color-text-tertiary)]">/ {competition.maxParticipants}</div>
        </div>
        <div className="text-center p-3 rounded-xl bg-[var(--color-bg-secondary)]">
          <div className="font-bold text-[var(--color-text-primary)]">{formatUSDC(competition.prizePool)}</div>
          <div className="text-xs text-[var(--color-text-tertiary)]">Prize Pool</div>
        </div>
        <div className="text-center p-3 rounded-xl bg-[var(--color-bg-secondary)]">
          <div className="font-bold text-[var(--color-text-primary)]">5%</div>
          <div className="text-xs text-[var(--color-text-tertiary)]">Platform Fee</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 mb-4">
        <div className="text-center p-2 rounded-lg bg-[var(--color-bg-tertiary)]">
          <div className="text-xs text-[var(--color-text-tertiary)]">Entry Fee</div>
          <div className="font-mono text-[var(--color-text-primary)]">{formatUSDC(competition.entryFee)} USDC</div>
        </div>
        <div className="text-center p-2 rounded-lg bg-[var(--color-bg-tertiary)]">
          <div className="text-xs text-[var(--color-text-tertiary)]">Platform Fee</div>
          <div className="font-mono text-[var(--color-text-primary)]">{formatUSDC(competition.platformFee)} USDC</div>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Link 
          href={`/competitions/${competition.id}`} 
          className={cn(
            'btn-primary w-full',
            !canEnterComp && 'opacity-50 pointer-events-none'
          )}
          aria-disabled={!canEnterComp}
        >
          {isOpen 
            ? (savedSquad ? 'Enter Competition' : 'Build Squad First') 
            : isUpcoming 
              ? 'Opens Soon' 
              : 'Live Now'}
        </Link>
        {isOpen && !savedSquad && (
          <Link href="/build-squad" className="btn-outline w-full text-center">
            Build a Squad to Enter
          </Link>
        )}
      </div>
    </div>
  );
}
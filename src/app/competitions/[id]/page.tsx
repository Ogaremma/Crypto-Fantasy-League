'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { DEMO_COMPETITIONS, formatUSDC, formatTimeRemaining } from '@/lib/demo-fixtures';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
import { cn } from '@/lib/utils';

export default function CompetitionDetailPage() {
  const params = useParams();
  const competitionId = params.id as string;
  const [competition, setCompetition] = useState<typeof DEMO_COMPETITIONS[0] | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const [savedSquad, setSavedSquad] = useState<{ totalFP: number; captainCoinId: string } | null>(null);
  const [showEntryModal, setShowEntryModal] = useState(false);
  const [entryConfirmed, setEntryConfirmed] = useState(false);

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
    const comp = DEMO_COMPETITIONS.find(c => c.id === competitionId);
    setCompetition(comp || null);
  }, [competitionId]);

  if (!isHydrated || !competition) {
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

  const isOpen = competition.status === 'registration_open';
  const isUpcoming = competition.status === 'upcoming';
  const isLive = competition.status === 'in_progress';
  const canEnterComp = isOpen && savedSquad !== null;

  const handleConfirmEntry = () => {
    setShowEntryModal(false);
    setEntryConfirmed(true);
    setTimeout(() => setEntryConfirmed(false), 3000);
  };

  if (!competition) {
    return (
      <div className="min-h-screen bg-[var(--color-bg-primary)]">
        <header className="sticky top-0 z-50 glass border-b border-[var(--color-border)]">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex h-16 items-center justify-between">
              <Link href="/competitions" className="flex items-center gap-3">
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
                <span className="text-sm font-medium text-[var(--color-text-secondary)]">Back to Competitions</span>
              </Link>
              <div className="flex items-center gap-3">
                <ThemeToggleCompact />
                <AccountNav />
              </div>
            </div>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center">
          <div className="text-center">
            <h1 className="text-2xl font-bold text-[var(--color-text-primary)] mb-2">Competition Not Found</h1>
            <Link href="/competitions" className="btn-primary mt-4 inline-block">Back to Competitions</Link>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <header className="sticky top-0 z-50 glass border-b border-[var(--color-border)]">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between">
            <Link href="/competitions" className="flex items-center gap-3">
              <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
              <span className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]">Back to Competitions</span>
            </Link>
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
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          <div className="mb-8">
            <Link href="/competitions" className="inline-flex items-center gap-2 text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] mb-4">
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" /></svg>
              All Competitions
            </Link>
            <div className="flex items-center gap-2 mb-2">
              <span className="font-bold text-2xl sm:text-3xl text-[var(--color-text-primary)]">{competition.name}</span>
              {isOpen && <span className="badge-success">Open for Entry</span>}
              {isUpcoming && <span className="badge-outline">Upcoming</span>}
              {isLive && <span className="badge-warning">Live Now</span>}
            </div>
            <p className="text-[var(--color-text-secondary)]">
              {competition.frequency === 'daily' ? 'Daily' : 'Weekly'} Competition • {formatUSDC(competition.entryFee)} USDC Entry
            </p>
          </div>

          {/* Demo Notice */}
          <div className="card-glass border-[var(--color-warning)] p-4 mb-8">
            <div className="flex items-start gap-3">
              <svg className="flex-shrink-0 w-5 h-5 text-[var(--color-warning)] mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
              <div className="text-sm text-[var(--color-text-secondary)]">
                <strong className="text-[var(--color-warning)]">Demo Mode:</strong> This competition is simulated. No real USDC transactions or blockchain interaction occurs. All data is illustrative.
              </div>
            </div>
          </div>

          <div className="grid lg:grid-cols-3 gap-8">
            {/* Main Content */}
            <div className="lg:col-span-2 space-y-6">
              {/* Competition Header Card */}
              <div className="card-glass p-6">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
                  <div>
                    <div className="flex items-center gap-2 mb-2">
                      <span className="font-semibold text-[var(--color-text-primary)]">{competition.name}</span>
                      {isOpen && <span className="badge-success">Open for Entry</span>}
                      {isUpcoming && <span className="badge-outline">Upcoming</span>}
                      {isLive && <span className="badge-warning">Live Now</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-4 text-sm text-[var(--color-text-tertiary)]">
                      <span>{competition.frequency === 'daily' ? 'Daily' : 'Weekly'} Competition</span>
                      <span>Entry: {formatUSDC(competition.entryFee)} USDC</span>
                      <span>Platform Fee: 5%</span>
                    </div>
                  </div>
                  <div className="text-right sm:text-left">
                    <div className="font-mono text-xl text-[var(--color-text-primary)]">{formatTimeRemaining(competition.registrationClosesAt)}</div>
                    <div className="text-xs text-[var(--color-text-tertiary)]">Registration Closes</div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4 mb-6">
                  <div className="text-center p-4 rounded-xl bg-[var(--color-bg-secondary)]">
                    <div className="font-bold text-2xl text-[var(--color-text-primary)]">{competition.currentParticipants}</div>
                    <div className="text-xs text-[var(--color-text-tertiary)]">/ {competition.maxParticipants} Participants</div>
                  </div>
                  <div className="text-center p-4 rounded-xl bg-[var(--color-bg-secondary)]">
                    <div className="font-bold text-2xl text-[var(--color-text-primary)]">{formatUSDC(competition.prizePool)}</div>
                    <div className="text-xs text-[var(--color-text-tertiary)]">Prize Pool</div>
                  </div>
                  <div className="text-center p-4 rounded-xl bg-[var(--color-bg-secondary)]">
                    <div className="font-bold text-2xl text-[var(--color-text-primary)]">{formatUSDC(competition.platformFee)}</div>
                    <div className="text-xs text-[var(--color-text-tertiary)]">Platform Fee (5%)</div>
                  </div>
                </div>

                <div className="pt-4 border-t border-[var(--color-border)]">
                  <h3 className="font-semibold text-[var(--color-text-primary)] mb-3">Key Dates</h3>
                  <div className="grid sm:grid-cols-4 gap-4">
                    <DateCard label="Registration Opens" date={competition.registrationOpensAt} />
                    <DateCard label="Registration Closes" date={competition.registrationClosesAt} />
                    <DateCard label="Competition Starts" date={competition.competitionStartsAt} />
                    <DateCard label="Competition Ends" date={competition.competitionEndsAt} />
                  </div>
                </div>
              </div>

              {/* Entry Rules */}
              <div className="card-glass p-6">
                <h3 className="font-semibold text-[var(--color-text-primary)] mb-4">How to Enter</h3>
                <ul className="space-y-3 text-[var(--color-text-secondary)]">
                  <li className="flex items-start gap-3 p-3 rounded-xl bg-[var(--color-bg-secondary)]">
                    <div className="w-8 h-8 rounded-lg bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)] flex-shrink-0">
                      <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>
                    </div>
                    <div>
                      <div className="font-medium text-[var(--color-text-primary)]">Build Your Squad</div>
                      <div className="text-sm">Select exactly 5 coins (1 per category: L1, L2, DeFi, Gaming, RWA) within 700 FP budget.</div>
                    </div>
                  </li>
                  <li className="flex items-start gap-3 p-3 rounded-xl bg-[var(--color-bg-secondary)]">
                    <div className="w-8 h-8 rounded-lg bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)] flex-shrink-0">
                      <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    </div>
                    <div>
                      <div className="font-medium text-[var(--color-text-primary)]">Choose a Captain</div>
                      <div className="text-sm">Pick one coin as captain for 2× score multiplier.</div>
                    </div>
                  </li>
                  <li className="flex items-start gap-3 p-3 rounded-xl bg-[var(--color-bg-secondary)]">
                    <div className="w-8 h-8 rounded-lg bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)] flex-shrink-0">
                      <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    </div>
                    <div>
                      <div className="font-medium text-[var(--color-text-primary)]">Enter Competition</div>
                      <div className="text-sm">Pay {formatUSDC(competition.entryFee)} USDC entry fee. 5% platform fee, 95% to prize pool.</div>
                    </div>
                  </li>
                  <li className="flex items-start gap-3 p-3 rounded-xl bg-[var(--color-bg-secondary)]">
                    <div className="w-8 h-8 rounded-lg bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)] flex-shrink-0">
                      <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" /></svg>
                    </div>
                    <div>
                      <div className="font-medium text-[var(--color-text-primary)]">Compete & Win</div>
                      <div className="text-sm">Top 50% win prizes from the pool. Scores based on real CoinGecko price % changes.</div>
                    </div>
                  </li>
                </ul>
              </div>
            </div>

            {/* Sidebar */}
            <div className="space-y-6">
              {/* Entry Card */}
              <div className="card-glass p-6 sticky top-24">
                <h3 className="font-semibold text-[var(--color-text-primary)] mb-4">Enter Competition</h3>
                
                <div className="space-y-4 mb-6">
                  <div className="flex justify-between text-sm">
                    <span className="text-[var(--color-text-tertiary)]">Entry Fee</span>
                    <span className="font-mono text-[var(--color-text-primary)]">{formatUSDC(competition.entryFee)} USDC</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-[var(--color-text-tertiary)]">Platform Fee (5%)</span>
                    <span className="font-mono text-[var(--color-positive)]">{formatUSDC(competition.platformFee)} USDC</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-[var(--color-text-tertiary)]">Prize Pool Contribution</span>
                    <span className="font-mono text-[var(--color-positive)]">{formatUSDC(competition.entryFee - competition.platformFee)} USDC</span>
                  </div>
                  <div className="h-px bg-[var(--color-border)] my-2" />
                  <div className="flex justify-between font-semibold">
                    <span className="text-[var(--color-text-primary)]">Total Deducted</span>
                    <span className="font-mono text-[var(--color-text-primary)]">{formatUSDC(competition.entryFee)} USDC</span>
                  </div>
                </div>

                <div className="space-y-3">
                  <button
                    onClick={() => canEnterComp ? setShowEntryModal(true) : null}
                    disabled={!canEnterComp}
                    className={cn(
                      'btn-primary w-full',
                      !canEnterComp && 'opacity-50 cursor-not-allowed'
                    )}
                    aria-disabled={!canEnterComp}
                  >
                    {isOpen 
                      ? (savedSquad ? 'Enter Competition' : 'Build Squad First') 
                      : isUpcoming 
                        ? 'Registration Opens Soon' 
                        : 'Competition Live'}
                  </button>
                  
                  {isOpen && !savedSquad && (
                    <Link href="/build-squad" className="btn-outline w-full text-center">
                      Build a Squad to Enter
                    </Link>
                  )}
                  
                  {!isOpen && isUpcoming && (
                    <p className="text-center text-sm text-[var(--color-text-tertiary)]">
                      Registration opens in {formatTimeRemaining(competition.registrationOpensAt)}
                    </p>
                  )}
                  
                  {!isOpen && isLive && (
                    <p className="text-center text-sm text-[var(--color-text-tertiary)]">
                      Competition in progress. Registration closed.
                    </p>
                  )}
                </div>

                {/* Prize Pool Info */}
                <div className="pt-6 border-t border-[var(--color-border)]">
                  <h4 className="font-medium text-[var(--color-text-primary)] mb-3">Prize Distribution (Illustrative)</h4>
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between text-[var(--color-text-tertiary)]">
                      <span>Platform Fee (5%)</span>
                      <span className="font-mono">{formatUSDC(competition.platformFee)} USDC</span>
                    </div>
                    <div className="flex justify-between text-[var(--color-text-tertiary)]">
                      <span>Prize Pool (95%)</span>
                      <span className="font-mono text-[var(--color-positive)]">{formatUSDC(competition.prizePool)} USDC</span>
                    </div>
                    <div className="h-px bg-[var(--color-border)] my-2" />
                    <div className="flex justify-between font-semibold">
                      <span className="text-[var(--color-text-primary)]">Total Entry Pool</span>
                      <span className="font-mono">{formatUSDC(competition.entryFee * BigInt(competition.currentParticipants))} USDC</span>
                    </div>
                  </div>
                  <p className="mt-3 text-xs text-[var(--color-text-muted)]">
                    Top 50% of participants win prizes. Final distribution depends on scores.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Entry Modal */}
          {showEntryModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 animate-fade-in" onClick={() => setShowEntryModal(false)} role="dialog" aria-modal="true" aria-labelledby="entry-modal-title">
              <div className="card-glass w-full max-w-md p-6 animate-scale-in" onClick={(e) => e.stopPropagation()}>
                <h2 id="entry-modal-title" className="text-xl font-semibold text-[var(--color-text-primary)] mb-4">Confirm Entry</h2>
                
                <div className="space-y-3 mb-6 p-4 rounded-xl bg-[var(--color-bg-secondary)]">
                  <div className="flex justify-between text-sm">
                    <span className="text-[var(--color-text-tertiary)]">Competition</span>
                    <span className="font-medium text-[var(--color-text-primary)]">{competition.name}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-[var(--color-text-tertiary)]">Entry Fee</span>
                    <span className="font-mono text-[var(--color-text-primary)]">{formatUSDC(competition.entryFee)} USDC</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-[var(--color-text-tertiary)]">Platform Fee (5%)</span>
                    <span className="font-mono text-[var(--color-positive)]">{formatUSDC(competition.platformFee)} USDC</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span className="text-[var(--color-text-tertiary)]">Prize Pool Contribution</span>
                    <span className="font-mono text-[var(--color-positive)]">{formatUSDC(competition.entryFee - competition.platformFee)} USDC</span>
                  </div>
                  <div className="h-px bg-[var(--color-border)] my-2" />
                  <div className="flex justify-between font-semibold">
                    <span className="text-[var(--color-text-primary)]">Total Deducted</span>
                    <span className="font-mono text-[var(--color-text-primary)]">{formatUSDC(competition.entryFee)} USDC</span>
                  </div>
                </div>

                <div className="text-sm text-[var(--color-text-tertiary)] mb-6 p-3 rounded-lg bg-[var(--color-warning-bg)] text-[var(--color-warning)]">
                  <strong>Demo Mode:</strong> This is a simulation. No real USDC will be deducted from your wallet. No blockchain transaction will be created.
                </div>

                <div className="flex gap-3">
                  <button
                    onClick={() => setShowEntryModal(false)}
                    className="btn-outline flex-1"
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleConfirmEntry}
                    className="btn-primary flex-1"
                  >
                    Confirm Entry (Demo)
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Entry Confirmed Toast */}
          {entryConfirmed && (
            <div className="fixed bottom-6 right-6 z-50 animate-slide-up">
              <div className="card-glass border-[var(--color-positive)] p-4 flex items-center gap-3">
                <svg className="w-5 h-5 text-[var(--color-positive)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
                <div>
                  <div className="font-semibold text-[var(--color-positive)]">Entry Confirmed (Demo)</div>
                  <div className="text-sm text-[var(--color-text-tertiary)]">You have entered the competition. Good luck!</div>
                </div>
              </div>
            </div>
          )}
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

function DateCard({ label, date }: { label: string; date: Date }) {
  return (
    <div className="text-center p-3 rounded-xl bg-[var(--color-bg-secondary)]">
      <div className="text-xs font-medium text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">{label}</div>
      <div className="font-mono text-sm text-[var(--color-text-primary)]">{date.toLocaleDateString()}</div>
      <div className="text-xs text-[var(--color-text-tertiary)]">{date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} UTC</div>
    </div>
  );
}
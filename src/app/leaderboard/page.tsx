'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { DEMO_LEADERBOARD, formatUSDC, formatPercentage } from '@/lib/demo-fixtures';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
import { cn } from '@/lib/utils';

export default function LeaderboardPage() {
  const [isHydrated, setIsHydrated] = useState(false);

  useEffect(() => {
    setIsHydrated(true);
  }, []);

  const currentUserEntry = DEMO_LEADERBOARD.find(e => e.isCurrentUser);
  const winnerCount = Math.ceil(DEMO_LEADERBOARD.length / 2);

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
              <Link href="/competitions" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Competitions</Link>
              <Link href="/build-squad" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Build Squad</Link>
              <Link href="/leaderboard" className="text-sm font-medium text-[var(--color-text-primary)] font-semibold">Leaderboard</Link>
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
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
              <div>
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-text-primary)] mb-1">Leaderboard</h1>
                <p className="text-[var(--color-text-secondary)]">Top performers in demo competitions</p>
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
                <strong className="text-[var(--color-warning)]">Demo Mode:</strong> All leaderboard data is illustrative. No real users, scores, or prizes. Your demo entry is shown for demonstration only.
              </div>
            </div>
          </div>

          {/* Current User Highlight */}
          {currentUserEntry && (
            <div className="card-glass border-[var(--color-positive)] p-6 mb-8 animate-slide-up">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-14 h-14 rounded-xl bg-[var(--color-positive-bg)] flex items-center justify-center text-[var(--color-positive)] flex-shrink-0">
                    <span className="text-2xl font-bold">#{currentUserEntry.rank}</span>
                  </div>
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="font-semibold text-lg text-[var(--color-text-primary)]">{currentUserEntry.username}</span>
                      <span className="badge-success text-xs">YOU</span>
                    </div>
                    <div className="flex items-center gap-4 text-sm text-[var(--color-text-secondary)]">
                      <span>Score: <span className="font-mono text-[var(--color-text-primary)]">{formatPercentage(currentUserEntry.totalScore)}</span></span>
                      <span>Prize: <span className="font-mono text-[var(--color-positive)]">{formatUSDC(currentUserEntry.prizeAmount)} USDC</span></span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 text-right">
                  <div className="text-xs text-[var(--color-text-tertiary)]">Your Squad</div>
                  <div className="flex items-center gap-1">
                    <svg className="h-4 w-4 text-[var(--color-warning)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976 2.888a1 1 0 00-.363 1.118l-3.976 2.888a1 1 0 00-.363 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976-2.888c-.783.57-1.838-.197-1.538-1.118z" /></svg>
                    <span className="text-xs text-[var(--color-warning)] font-medium">Captain: ETH (2×)</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Leaderboard Table */}
          <div className="card-glass overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full" role="table">
                <thead>
                  <tr className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)]">
                    <th className="px-4 py-3 text-left text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Rank</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Player</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Squad</th>
                    <th className="px-4 py-3 text-right text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Score</th>
                    <th className="px-4 py-3 text-right text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Prize</th>
                    <th className="px-4 py-3 text-center text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {DEMO_LEADERBOARD.map((entry) => (
                    <tr key={entry.userId} className={cn(
                      'transition-colors',
                      entry.isCurrentUser && 'bg-[var(--color-positive-bg)/50]',
                      entry.rank <= winnerCount && !entry.isCurrentUser && 'bg-[var(--color-positive-bg)/30]'
                    )}>
                      <td className="px-4 py-4">
                        <span className={cn(
                          'font-bold text-lg',
                          entry.rank <= 3 && 'text-[var(--color-accent)]',
                          entry.rank > 3 && 'text-[var(--color-text-primary)]'
                        )}>
                          #{entry.rank}
                        </span>
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)] text-sm font-medium">
                            {entry.username?.charAt(0).toUpperCase() || '?'}
                          </div>
                          <div>
                            <div className={cn(
                              'font-medium',
                              entry.isCurrentUser ? 'text-[var(--color-text-primary)]' : 'text-[var(--color-text-primary)]'
                            )}>
                              {entry.username || 'Anonymous'}
                              {entry.isCurrentUser && <span className="ml-2 badge-success text-xs">YOU</span>}
                            </div>
                            <div className="text-xs text-[var(--color-text-tertiary)] font-mono">{entry.address}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex items-center gap-2 flex-wrap">
                          {entry.squadId === 'demo-squad-1' && (
                            <>
                              <span className="badge-primary text-xs">ETH (Captain)</span>
                              <span className="badge-neutral text-xs">ARB</span>
                              <span className="badge-neutral text-xs">UNI</span>
                              <span className="badge-neutral text-xs">SAND</span>
                              <span className="badge-neutral text-xs">ONDO</span>
                            </>
                          )}
                          {entry.squadId === 'squad-1' && (
                            <>
                              <span className="badge-primary text-xs">SOL (Captain)</span>
                              <span className="badge-neutral text-xs">OP</span>
                              <span className="badge-neutral text-xs">AAVE</span>
                              <span className="badge-neutral text-xs">AXS</span>
                              <span className="badge-neutral text-xs">RWA2</span>
                            </>
                          )}
                          {entry.squadId === 'squad-2' && (
                            <>
                              <span className="badge-primary text-xs">ARB (Captain)</span>
                              <span className="badge-neutral text-xs">ETH</span>
                              <span className="badge-neutral text-xs">AAVE</span>
                              <span className="badge-neutral text-xs">SAND</span>
                              <span className="badge-neutral text-xs">ONDO</span>
                            </>
                          )}
                          {entry.squadId === 'squad-3' && (
                            <>
                              <span className="badge-primary text-xs">UNI (Captain)</span>
                              <span className="badge-neutral text-xs">ETH</span>
                              <span className="badge-neutral text-xs">OP</span>
                              <span className="badge-neutral text-xs">AXS</span>
                              <span className="badge-neutral text-xs">ONDO</span>
                            </>
                          )}
                          {entry.squadId === 'squad-4' && (
                            <>
                              <span className="badge-primary text-xs">SAND (Captain)</span>
                              <span className="badge-neutral text-xs">SOL</span>
                              <span className="badge-neutral text-xs">UNI</span>
                              <span className="badge-neutral text-xs">OP</span>
                              <span className="badge-neutral text-xs">ONDO</span>
                            </>
                          )}
                          {entry.squadId === 'squad-6' && (
                            <>
                              <span className="badge-primary text-xs">ETH (Captain)</span>
                              <span className="badge-neutral text-xs">OP</span>
                              <span className="badge-neutral text-xs">AAVE</span>
                              <span className="badge-neutral text-xs">AXS</span>
                              <span className="badge-neutral text-xs">RWA2</span>
                            </>
                          )}
                          {entry.squadId === 'squad-7' && (
                            <>
                              <span className="badge-primary text-xs">ARB (Captain)</span>
                              <span className="badge-neutral text-xs">SOL</span>
                              <span className="badge-neutral text-xs">UNI</span>
                              <span className="badge-neutral text-xs">SAND</span>
                              <span className="badge-neutral text-xs">RWA2</span>
                            </>
                          )}
                          {entry.squadId === 'squad-8' && (
                            <>
                              <span className="badge-primary text-xs">SOL (Captain)</span>
                              <span className="badge-neutral text-xs">OP</span>
                              <span className="badge-neutral text-xs">AAVE</span>
                              <span className="badge-neutral text-xs">AXS</span>
                              <span className="badge-neutral text-xs">ONDO</span>
                            </>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-4 text-right font-mono">
                        <span className={cn(
                          'font-semibold',
                          entry.totalScore >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]'
                        )}>
                          {formatPercentage(entry.totalScore)}
                        </span>
                      </td>
                      <td className="px-4 py-4 text-right font-mono">
                        <span className={cn(
                          entry.prizeAmount > 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-text-tertiary)]'
                        )}>
                          {entry.prizeAmount > 0 ? formatUSDC(entry.prizeAmount) + ' USDC' : '—'}
                        </span>
                      </td>
                      <td className="px-4 py-4 text-center">
                        {entry.rank <= winnerCount ? (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-[var(--color-positive-bg)] text-[var(--color-positive)]">
                            <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-positive)]" />
                            Winner
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium bg-[var(--color-bg-tertiary)] text-[var(--color-text-tertiary)]">
                            Participant
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Legend & Info */}
          <div className="mt-8 grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            <div className="card-glass p-6">
              <h3 className="font-semibold text-[var(--color-text-primary)] mb-4 flex items-center gap-2">
                <svg className="w-5 h-5 text-[var(--color-positive)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" /></svg>
                Prize Distribution
              </h3>
              <ul className="space-y-2 text-sm text-[var(--color-text-secondary)]">
                <li className="flex justify-between"><span>Platform Fee</span><span className="font-mono text-[var(--color-text-primary)]">5%</span></li>
                <li className="flex justify-between"><span>Prize Pool</span><span className="font-mono text-[var(--color-positive)]">95%</span></li>
                <li className="flex justify-between"><span>Winners</span><span className="font-mono text-[var(--color-text-primary)]">Top 50%</span></li>
                <li className="flex justify-between"><span>Entry Returns</span><span className="font-mono text-[var(--color-positive)]">To all winners</span></li>
                <li className="flex justify-between"><span>Profit Bonus</span><span className="font-mono text-[var(--color-text-primary)]">Distributed by rank</span></li>
              </ul>
            </div>

            <div className="card-glass p-6">
              <h3 className="font-semibold text-[var(--color-text-primary)] mb-4 flex items-center gap-2">
                <svg className="w-5 h-5 text-[var(--color-warning)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-.363 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976-2.888c-.783.57-1.838-.197-1.538-1.118z" /></svg>
                Captain Bonus
              </h3>
              <ul className="space-y-2 text-sm text-[var(--color-text-secondary)]">
                <li className="flex justify-between"><span>Captain Multiplier</span><span className="font-mono text-[var(--color-warning)]">2×</span></li>
                <li className="flex justify-between"><span>Applies To</span><span className="font-mono">Captain's coin score</span></li>
                <li className="flex justify-between"><span>Max Impact</span><span className="font-mono">Can double total score</span></li>
                <li className="flex justify-between"><span>Selection</span><span className="font-mono">One per squad</span></li>
              </ul>
            </div>

            <div className="card-glass p-6">
              <h3 className="font-semibold text-[var(--color-text-primary)] mb-4 flex items-center gap-2">
                <svg className="w-5 h-5 text-[var(--color-accent)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                Scoring Rules
              </h3>
              <ul className="space-y-2 text-sm text-[var(--color-text-secondary)]">
                <li className="flex justify-between"><span>Coin Score</span><span className="font-mono">% price change</span></li>
                <li className="flex justify-between"><span>Captain Score</span><span className="font-mono text-[var(--color-warning)]">2× coin score</span></li>
                <li className="flex justify-between"><span>Squad Score</span><span className="font-mono">Sum of all coins</span></li>
                <li className="flex justify-between"><span>Data Source</span><span className="font-mono">CoinGecko API</span></li>
                <li className="flex justify-between"><span>Snapshots</span><span className="font-mono">Opening & Closing</span></li>
              </ul>
            </div>
          </div>

          {/* Demo Notice */}
          <div className="mt-8 card-glass border-[var(--color-warning)] p-6">
            <div className="flex items-start gap-3">
              <svg className="flex-shrink-0 w-5 h-5 text-[var(--color-warning)] mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
              <div>
                <h3 className="font-semibold text-[var(--color-warning)] mb-3">Demo Leaderboard Data</h3>
                <ul className="space-y-2 text-sm text-[var(--color-text-secondary)]">
                  <li>• All users, scores, and prizes are simulated for demonstration</li>
                  <li>• No real competition results or actual prize distributions</li>
                  <li>• Your demo entry appears at rank 5 with an illustrative score</li>
                  <li>• Prize amounts shown are not real USDC and cannot be claimed</li>
                  <li>• The 18:14:10:5:3 ratio applies only to the specific 10-player example</li>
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
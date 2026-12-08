'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { DEMO_COMPETITIONS, DEMO_COINS, formatUSDC, formatPercentage } from '@/lib/demo-fixtures';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AppHeader } from '@/components/app-header';
import { cn } from '@/lib/utils';

export default function EntriesPage() {
  const [isHydrated, setIsHydrated] = useState(false);
  const [savedSquad, setSavedSquad] = useState<{ totalFP: number; captainCoinId: string } | null>(null);
  const [activeTab, setActiveTab] = useState<'active' | 'history' | 'pending'>('active');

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

  const demoEntries = [
    {
      id: 'entry-1',
      competitionId: 'daily-1',
      competitionName: 'Daily Sprint #142',
      competition: DEMO_COMPETITIONS.find(c => c.id === 'daily-1')!,
      squadId: 'demo-squad-1',
      entryFee: 10000000n,
      txHash: '0xabc123...def456',
      status: 'confirmed' as const,
      score: 28.9,
      rank: 5,
      prize: 40000000n,
      enteredAt: new Date('2024-12-03T10:30:00Z'),
    },
    {
      id: 'entry-2',
      competitionId: 'weekly-1',
      competitionName: 'Weekly Championship #21',
      competition: DEMO_COMPETITIONS.find(c => c.id === 'weekly-1')!,
      squadId: 'demo-squad-1',
      entryFee: 50000000n,
      txHash: '0xdef456...ghi789',
      status: 'confirmed' as const,
      score: 35.2,
      rank: 3,
      prize: 133000000n,
      enteredAt: new Date('2024-11-25T14:15:00Z'),
    },
    {
      id: 'entry-3',
      competitionId: 'daily-2',
      competitionName: 'Daily Sprint #143',
      competition: DEMO_COMPETITIONS.find(c => c.id === 'daily-2')!,
      squadId: 'demo-squad-1',
      entryFee: 10000000n,
      txHash: null,
      status: 'pending' as const,
      score: null,
      rank: null,
      prize: 0n,
      enteredAt: new Date('2024-12-03T14:00:00Z'),
    },
  ];

  const filteredEntries = demoEntries.filter((entry) => {
    if (activeTab === 'active') return entry.status === 'confirmed' || entry.status === 'pending';
    if (activeTab === 'history') return entry.status === 'confirmed' && entry.rank !== null;
    if (activeTab === 'pending') return entry.status === 'pending';
    return true;
  });

  if (!isHydrated) {
    return (
      <div className="min-h-screen bg-[var(--color-bg-primary)]">
        <AppHeader active="entries" />
        <main className="flex flex-1 items-center justify-center px-4 py-12">
          <div className="w-full max-w-sm animate-pulse space-y-4">
            <div className="h-8 rounded-xl bg-[var(--color-bg-tertiary)]"></div>
            <div className="h-8 w-3/4 rounded-xl bg-[var(--color-bg-tertiary)]"></div>
            <div className="h-8 w-1/2 rounded-xl bg-[var(--color-bg-tertiary)]"></div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader active="entries" showDemoBadge />

      <main className="py-6 sm:pt-8 sm:pb-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <div className="mb-6 sm:mb-8">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h1 className="page-title mb-1">My Entries</h1>
                <p className="page-subtitle mt-1">Track your competition entries and results</p>
              </div>
              <div className="flex items-center gap-3">
                <div className="hidden items-center gap-2 rounded-xl bg-[var(--color-accent-muted)] px-3 py-1.5 text-xs font-medium text-[var(--color-accent)] sm:flex">
                  DEMO MODE
                </div>
                <Link href="/build-squad" className="btn-primary w-full sm:w-auto">Build Squad</Link>
              </div>
            </div>
          </div>

          {/* Demo Notice */}
          <div className="card-glass border-[var(--color-warning)] p-4 mb-8">
            <div className="flex items-start gap-3">
              <svg className="flex-shrink-0 w-5 h-5 text-[var(--color-warning)] mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
              <div className="text-sm text-[var(--color-text-secondary)]">
                <strong className="text-[var(--color-warning)]">Demo Mode:</strong> All entries shown are simulated. No real USDC transactions or blockchain interaction occurs. Your demo squad is saved locally in your browser.
              </div>
            </div>
          </div>

          {/* Tab Navigation */}
          <div className="flex flex-wrap gap-2 mb-8" role="tablist" aria-label="Entry filters">
            <button
              role="tab"
              aria-selected={activeTab === 'active'}
              onClick={() => setActiveTab('active')}
              className={cn(
                'px-4 py-2 rounded-xl text-sm font-medium transition-all duration-200',
                activeTab === 'active'
                  ? 'bg-[var(--color-accent)] text-[var(--color-bg-primary)]'
                  : 'bg-[var(--color-bg-secondary)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-tertiary)] hover:text-[var(--color-text-primary)]'
              )}
            >
              Active Entries
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'history'}
              onClick={() => setActiveTab('history')}
              className={cn(
                'px-4 py-2 rounded-xl text-sm font-medium transition-all duration-200',
                activeTab === 'history'
                  ? 'bg-[var(--color-accent)] text-[var(--color-bg-primary)]'
                  : 'bg-[var(--color-bg-secondary)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-tertiary)] hover:text-[var(--color-text-primary)]'
              )}
            >
              History
            </button>
            <button
              role="tab"
              aria-selected={activeTab === 'pending'}
              onClick={() => setActiveTab('pending')}
              className={cn(
                'px-4 py-2 rounded-xl text-sm font-medium transition-all duration-200',
                activeTab === 'pending'
                  ? 'bg-[var(--color-accent)] text-[var(--color-bg-primary)]'
                  : 'bg-[var(--color-bg-secondary)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-tertiary)] hover:text-[var(--color-text-primary)]'
              )}
            >
              Pending
            </button>
          </div>

          {filteredEntries.length === 0 ? (
            <div className="card-glass p-12 text-center">
              <svg className="w-16 h-16 mx-auto mb-4 text-[var(--color-text-muted)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
              </svg>
              <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-2">No entries found</h3>
              <p className="text-[var(--color-text-tertiary)] mb-6">Start by building a squad and entering a competition.</p>
              <Link href="/build-squad" className="btn-primary">Build Your Squad</Link>
            </div>
          ) : (
            <>
              <div className="space-y-6">
                {filteredEntries.map((entry) => (
                  <EntryCard key={entry.id} entry={entry} savedSquad={savedSquad} />
                ))}
              </div>

              {/* Demo Notice */}
              <div className="mt-8 card-glass border-[var(--color-warning)] p-6">
                <div className="flex items-start gap-3">
                  <svg className="flex-shrink-0 w-5 h-5 text-[var(--color-warning)] mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                  <div>
                    <h3 className="font-semibold text-[var(--color-warning)] mb-3">Demo Entries</h3>
                    <ul className="space-y-2 text-sm text-[var(--color-text-secondary)]">
                      <li>• All entries shown are simulated for demonstration</li>
                      <li>• No real USDC was deducted or transferred</li>
                      <li>• Transaction hashes are illustrative only</li>
                      <li>• Scores and rankings are simulated for demo purposes</li>
                      <li>• Prize amounts shown are not real and cannot be claimed</li>
                    </ul>
                  </div>
                </div>
              </div>
            </>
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

function EntryCard({ entry, savedSquad }: { entry: any; savedSquad: any }) {
  return (
    <div className={cn(
      'card-glass p-4 transition-all duration-300 sm:p-6',
      entry.status === 'pending' && 'ring-2 ring-[var(--color-warning)]',
      entry.isCurrentUser && 'ring-2 ring-[var(--color-positive)]'
    )}>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
          <div className="flex items-center gap-2.5">
            <span className={cn(
              'rounded-full px-3 py-1 text-xs font-semibold',
              entry.status === 'confirmed' && 'bg-[var(--color-positive-bg)] text-[var(--color-positive)]',
              entry.status === 'pending' && 'bg-[var(--color-warning-bg)] text-[var(--color-warning)]',
              entry.status === 'failed' && 'bg-[var(--color-negative-bg)] text-[var(--color-negative)]',
              entry.status === 'refunded' && 'bg-[var(--color-bg-tertiary)] text-[var(--color-text-tertiary)]'
            )}>
              {entry.status.charAt(0).toUpperCase() + entry.status.slice(1)}
            </span>
            {entry.isCurrentUser && <span className="badge-success text-xs">YOU</span>}
          </div>
          <div className="min-w-0">
            <h3 className="break-words font-semibold text-[var(--color-text-primary)]">{entry.competitionName}</h3>
            <p className="text-sm text-[var(--color-text-tertiary)]">
              {entry.competition.frequency === 'daily' ? 'Daily' : 'Weekly'} • {entry.competition.frequency === 'daily' ? '24h' : '7d'} • {formatUSDC(entry.entryFee)} USDC
            </p>
          </div>
        </div>
        <div className="flex items-center justify-between gap-4 sm:ml-auto sm:justify-end">
          <div className="sm:text-right">
            <div className="font-mono text-[var(--color-text-primary)]">{formatUSDC(entry.entryFee)} USDC</div>
            <div className="text-xs text-[var(--color-text-tertiary)]">Entry Fee</div>
          </div>
          {entry.status === 'pending' && (
            <Link href={`/competitions/${entry.competitionId}`} className="btn-primary btn-sm shrink-0">
              Complete Entry
            </Link>
          )}
        </div>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <div className="p-3 rounded-xl bg-[var(--color-bg-secondary)]">
          <div className="text-xs text-[var(--color-text-tertiary)]">Squad FP</div>
          <div className="font-mono text-[var(--color-text-primary)]">{savedSquad?.totalFP || 0} / 700 FP</div>
        </div>
        <div className="p-3 rounded-xl bg-[var(--color-bg-secondary)]">
          <div className="text-xs text-[var(--color-text-tertiary)]">Captain</div>
          <div className="font-medium text-[var(--color-text-primary)]">
            {DEMO_COINS.find(c => c.id === savedSquad?.captainCoinId)?.symbol || '—'}
            <span className="ml-1 text-xs text-[var(--color-warning)]">(2×)</span>
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[var(--color-bg-secondary)]">
          <div className="text-xs text-[var(--color-text-tertiary)]">Score</div>
          <div className={cn(
            'font-mono text-lg',
            entry.score !== null && entry.score >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-text-primary)]'
          )}>
            {entry.score !== null ? formatPercentage(entry.score) : '—'}
          </div>
        </div>
        <div className="p-3 rounded-xl bg-[var(--color-bg-secondary)]">
          <div className="text-xs text-[var(--color-text-tertiary)]">Rank / Prize</div>
          <div className="font-mono text-[var(--color-text-primary)]">
            {entry.rank ? `#${entry.rank}` : '—'}
            {entry.prize && entry.prize > 0n && (
              <span className="ml-2 text-[var(--color-positive)]">{formatUSDC(entry.prize)} USDC</span>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] pt-4">
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-[var(--color-text-tertiary)] sm:gap-3 sm:text-sm">
          <span>Entered: {entry.enteredAt.toLocaleDateString()} at {entry.enteredAt.toLocaleTimeString()}</span>
          {entry.txHash && (
            <span className="break-all rounded bg-[var(--color-bg-tertiary)] px-2 py-1 font-mono text-xs">{entry.txHash}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {entry.status === 'confirmed' && entry.rank !== null && (
            <span className={cn(
              'px-3 py-1 rounded-full text-xs font-semibold',
              isWinner(entry) ? 'bg-[var(--color-positive-bg)] text-[var(--color-positive)]' : 'bg-[var(--color-bg-tertiary)] text-[var(--color-text-tertiary)]'
            )}>
              {isWinner(entry) ? `Winner (#${entry.rank})` : `Rank #${entry.rank}`}
            </span>
          )}
          {entry.prize && entry.prize > 0n && (
            <span className="font-mono text-[var(--color-positive)]">{formatUSDC(entry.prize)} USDC</span>
          )}
        </div>
      </div>
    </div>
  );
}

function isWinner(entry: any): boolean {
  if (!entry.rank || !entry.competition) return false;
  return entry.rank <= Math.ceil(entry.competition.maxParticipants / 2);
}
'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
import { cn } from '@/lib/utils';
import type { LeaderboardLoadResult } from '@backend/leaderboard/data';

function fmtPoints(n: number): string {
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(2)}`;
}

export default function LeaderboardClient({ data }: { data: LeaderboardLoadResult }) {
  const router = useRouter();
  const selected = data.competitions.find((c) => c.id === data.selectedCompetitionId) ?? null;

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <header className="sticky top-0 z-50 glass border-b border-[var(--color-border)]">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between">
            <Link href="/" className="flex items-center gap-3" aria-label="Crypto Fantasy League Home">
              <svg className="h-9 w-9" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <circle cx="16" cy="16" r="14" stroke="currentColor" strokeWidth="2"/>
                <path d="M16 8L22 14V22L16 28L10 22V14L16 8Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>
                <path d="M16 14V22" stroke="currentColor" strokeWidth="2"/><path d="M10 14L16 22" stroke="currentColor" strokeWidth="2"/><path d="M22 14L16 22" stroke="currentColor" strokeWidth="2"/>
              </svg>
              <span className="font-bold text-xl tracking-tight">Crypto Fantasy League</span>
            </Link>
            <nav className="hidden md:flex items-center gap-6">
              <Link href="/dashboard" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Dashboard</Link>
              <Link href="/competitions" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Competitions</Link>
              <Link href="/build-squad" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Build Squad</Link>
              <Link href="/leaderboard" className="text-sm font-semibold text-[var(--color-text-primary)]">Leaderboard</Link>
            </nav>
            <div className="flex items-center gap-3"><ThemeToggleCompact /><AccountNav /></div>
          </div>
        </div>
      </header>

      <main className="pt-8 pb-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-text-primary)] mb-1">Leaderboard</h1>
              <p className="text-[var(--color-text-secondary)]">Persisted competition scores from recorded price snapshots. No payout/settlement claims.</p>
            </div>
            <div className="min-w-[260px]">
              <label className="block text-xs text-[var(--color-text-tertiary)] mb-1">Competition</label>
              <select
                className="w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] px-3 py-2 text-sm"
                value={data.selectedCompetitionId ?? ''}
                onChange={(e) => router.push(`/leaderboard?competitionId=${encodeURIComponent(e.target.value)}`)}
              >
                {data.competitions.length === 0 && <option value="">No scored competitions</option>}
                {data.competitions.map((c) => (
                  <option key={c.id} value={c.id}>{c.name} ({c.status})</option>
                ))}
              </select>
            </div>
          </div>

          {data.error && <div className="card-glass p-4 mb-6 border-[var(--color-negative)] text-[var(--color-negative)] text-sm">{data.error}</div>}

          {selected && (
            <div className="card-glass p-4 mb-6 text-sm text-[var(--color-text-secondary)] flex flex-wrap gap-x-4 gap-y-1">
              <span><span className="text-[var(--color-text-tertiary)]">Status:</span> {selected.status}</span>
              <span><span className="text-[var(--color-text-tertiary)]">Starts:</span> {new Date(selected.startsAt).toLocaleString()}</span>
              <span><span className="text-[var(--color-text-tertiary)]">Ends:</span> {new Date(selected.endsAt).toLocaleString()}</span>
              <span><span className="text-[var(--color-text-tertiary)]">Your rank:</span> {data.currentUserRank ?? '—'}</span>
            </div>
          )}

          {data.entries.length === 0 ? (
            <div className="card-glass p-8 text-center">
              <h2 className="text-lg font-semibold text-[var(--color-text-primary)] mb-2">No persisted scores yet</h2>
              <p className="text-[var(--color-text-secondary)] text-sm">Scores appear only after a competition ends and is scored from recorded opening/closing snapshots.</p>
            </div>
          ) : (
            <div className="card-glass overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full" role="table">
                  <thead>
                    <tr className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)]">
                      <th className="px-4 py-3 text-left text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Rank</th>
                      <th className="px-4 py-3 text-left text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Player</th>
                      <th className="px-4 py-3 text-left text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Captain</th>
                      <th className="px-4 py-3 text-left text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Coin Contributions</th>
                      <th className="px-4 py-3 text-right text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--color-border)]">
                    {data.entries.map((entry) => (
                      <tr key={entry.userId} className={cn('transition-colors', entry.isCurrentUser && 'bg-[var(--color-positive-bg)]/40')}>
                        <td className="px-4 py-4 font-bold text-[var(--color-text-primary)]">#{entry.rank ?? '—'}</td>
                        <td className="px-4 py-4">
                          <div className="font-medium text-[var(--color-text-primary)]">
                            {entry.username || 'Player'}
                            {entry.isCurrentUser && <span className="ml-2 badge-success text-xs">YOU</span>}
                          </div>
                          <div className="text-xs text-[var(--color-text-tertiary)]">{entry.squadName || 'Squad'}</div>
                        </td>
                        <td className="px-4 py-4 text-sm text-[var(--color-text-primary)]">{entry.captainSymbol ?? '—'} {entry.captainSymbol ? <span className="text-[var(--color-warning)] text-xs">(2x)</span> : null}</td>
                        <td className="px-4 py-4">
                          <div className="flex flex-wrap gap-1.5">
                            {entry.breakdown.map((b) => (
                              <span key={b.coinId} className={cn('inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs', b.isCaptain ? 'bg-[var(--color-accent-muted)] text-[var(--color-accent)]' : 'bg-[var(--color-bg-secondary)] text-[var(--color-text-secondary)]')}>
                                <span className="font-medium">{b.symbol ?? b.coinId.slice(0, 6)}</span>
                                <span className={b.points >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]'}>{fmtPoints(b.points)}</span>
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className={cn('px-4 py-4 text-right font-mono font-semibold', entry.totalScore >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]')}>{fmtPoints(entry.totalScore)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <p className="text-xs text-[var(--color-text-muted)] mt-6">Ties share the same rank. Scores are performance points from recorded snapshots; this is not a USDC balance or payout receipt.</p>
        </div>
      </main>
    </div>
  );
}

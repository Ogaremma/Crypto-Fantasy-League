'use client';

import { useRouter } from 'next/navigation';
import { AppHeader } from '@/components/app-header';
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
      <AppHeader active="leaderboard" />

      <main className="py-6 sm:pt-8 sm:pb-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0">
              <h1 className="page-title mb-1">Leaderboard</h1>
              <p className="page-subtitle mt-1">Persisted competition scores from recorded price snapshots. No payout/settlement claims.</p>
            </div>
            <div className="w-full sm:w-auto sm:min-w-[260px]">
              <label htmlFor="leaderboard-competition" className="mb-1.5 block text-xs font-medium text-[var(--color-text-tertiary)]">Competition</label>
              <select
                id="leaderboard-competition"
                className="input py-2.5 text-sm"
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

          {data.error && <div className="card-glass mb-6 border-[var(--color-negative)] p-4 text-sm text-[var(--color-negative)]">{data.error}</div>}

          {selected && (
            <div className="card-glass mb-6 flex flex-wrap gap-x-4 gap-y-1.5 p-4 text-xs leading-relaxed text-[var(--color-text-secondary)] sm:text-sm">
              <span><span className="text-[var(--color-text-tertiary)]">Status:</span> {selected.status}</span>
              <span><span className="text-[var(--color-text-tertiary)]">Starts:</span> {new Date(selected.startsAt).toLocaleString()}</span>
              <span><span className="text-[var(--color-text-tertiary)]">Ends:</span> {new Date(selected.endsAt).toLocaleString()}</span>
              <span><span className="text-[var(--color-text-tertiary)]">Your rank:</span> {data.currentUserRank ?? '—'}</span>
            </div>
          )}

          {data.entries.length === 0 ? (
            <div className="card-glass p-6 text-center sm:p-8">
              <h2 className="mb-2 text-lg font-semibold text-[var(--color-text-primary)]">No persisted scores yet</h2>
              <p className="mx-auto max-w-lg text-sm leading-relaxed text-[var(--color-text-secondary)]">Scores appear only after a competition ends and is scored from recorded opening/closing snapshots.</p>
            </div>
          ) : (
            <>
              {/* Mobile card layout */}
              <div className="space-y-3 md:hidden">
                {data.entries.map((entry) => (
                  <div
                    key={entry.userId}
                    className={cn(
                      'card-glass p-4',
                      entry.isCurrentUser && 'border-[var(--color-positive-border)] bg-[var(--color-positive-bg)]/30'
                    )}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-3">
                        <span className="shrink-0 font-mono text-base font-bold text-[var(--color-text-primary)]">#{entry.rank ?? '—'}</span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-semibold text-[var(--color-text-primary)]">{entry.username || 'Player'}</span>
                            {entry.isCurrentUser && <span className="badge-success px-2 py-0.5 text-[10px]">YOU</span>}
                          </div>
                          <div className="mt-0.5 truncate text-xs text-[var(--color-text-tertiary)]">{entry.squadName || 'Squad'}</div>
                        </div>
                      </div>
                      <div className={cn('shrink-0 font-mono text-base font-semibold tabular-nums', entry.totalScore >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]')}>
                        {fmtPoints(entry.totalScore)}
                      </div>
                    </div>

                    <div className="mt-3 border-t border-[var(--color-border)] pt-3">
                      <div className="mb-2 text-xs text-[var(--color-text-tertiary)]">
                        Captain: <span className="font-medium text-[var(--color-text-primary)]">{entry.captainSymbol ?? '—'}</span>
                        {entry.captainSymbol ? <span className="ml-1 text-[var(--color-warning)]">(2x)</span> : null}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {entry.breakdown.map((b) => (
                          <span key={b.coinId} className={cn('inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs', b.isCaptain ? 'bg-[var(--color-accent-muted)] text-[var(--color-accent)]' : 'bg-[var(--color-bg-secondary)] text-[var(--color-text-secondary)]')}>
                            <span className="font-medium">{b.symbol ?? b.coinId.slice(0, 6)}</span>
                            <span className={b.points >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]'}>{fmtPoints(b.points)}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop table layout */}
              <div className="card-glass hidden overflow-hidden md:block">
                <div className="overflow-x-auto">
                  <table className="w-full" role="table">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)]">
                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-[var(--color-text-tertiary)]">Rank</th>
                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-[var(--color-text-tertiary)]">Player</th>
                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-[var(--color-text-tertiary)]">Captain</th>
                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-[var(--color-text-tertiary)]">Coin Contributions</th>
                        <th className="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-[var(--color-text-tertiary)]">Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {data.entries.map((entry) => (
                        <tr key={entry.userId} className={cn('transition-colors', entry.isCurrentUser && 'bg-[var(--color-positive-bg)]/40')}>
                          <td className="px-4 py-4 font-bold text-[var(--color-text-primary)]">#{entry.rank ?? '—'}</td>
                          <td className="px-4 py-4">
                            <div className="font-medium text-[var(--color-text-primary)]">
                              {entry.username || 'Player'}
                              {entry.isCurrentUser && <span className="badge-success ml-2 text-xs">YOU</span>}
                            </div>
                            <div className="text-xs text-[var(--color-text-tertiary)]">{entry.squadName || 'Squad'}</div>
                          </td>
                          <td className="px-4 py-4 text-sm text-[var(--color-text-primary)]">{entry.captainSymbol ?? '—'} {entry.captainSymbol ? <span className="text-xs text-[var(--color-warning)]">(2x)</span> : null}</td>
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
            </>
          )}

          <p className="mt-6 text-xs leading-relaxed text-[var(--color-text-muted)]">Ties share the same rank. Scores are performance points from recorded snapshots; this is not a USDC balance or payout receipt.</p>
        </div>
      </main>
    </div>
  );
}

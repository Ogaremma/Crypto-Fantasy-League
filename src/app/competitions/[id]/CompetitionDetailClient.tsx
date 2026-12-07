'use client';

import { useFormState } from 'react-dom';
import Link from 'next/link';
import { formatUSDC, formatTimeRemaining } from '@/lib/demo-fixtures';
import type { CompetitionRow, CompetitionEntryRow } from '@backend/competitions/data';
import type { DraftSquadRecord } from '@backend/squad/data';
import type { Coin } from '@/types';
import type { LeaderboardLoadResult } from '@backend/leaderboard/data';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
import { joinCompetitionAction, type JoinCompetitionState } from '../actions';

const initialJoinState: JoinCompetitionState = { status: 'idle' };

function statusBadge(status: CompetitionRow['status']) {
  switch (status) {
    case 'registration_open': return <span className="badge-success">Open for Entry</span>;
    case 'in_progress': return <span className="badge-warning">Live</span>;
    case 'upcoming': return <span className="badge-accent">Upcoming</span>;
    case 'registration_closed': return <span className="badge-default">Registration Closed</span>;
    case 'completed': return <span className="badge-default">Completed</span>;
    case 'settled': return <span className="badge-default">Settled</span>;
    case 'cancelled': return <span className="badge-destructive">Cancelled</span>;
    case 'paused': return <span className="badge-warning">Paused</span>;
    default: return null;
  }
}

export default function CompetitionDetailClient({
  competition,
  loadError,
  entries,
  myEntry,
  authenticated,
  hasReadySquad,
  squadError,
  draftSquad,
  coins,
  leaderboard,
}: {
  competition: CompetitionRow | null;
  loadError: string | null;
  entries: CompetitionEntryRow[];
  myEntry: any | null;
  authenticated: boolean;
  hasReadySquad: boolean;
  squadError: string | null;
  draftSquad: DraftSquadRecord | null;
  coins: Coin[];
  leaderboard: LeaderboardLoadResult;
}) {
  const [joinState, joinAction] = useFormState(joinCompetitionAction, initialJoinState);

  if (!competition) {
    return (
      <div className="min-h-screen bg-[var(--color-bg-primary)] p-8">
        <div className="mx-auto max-w-3xl card-glass p-8">
          <h1 className="text-2xl font-bold mb-2">Competition unavailable</h1>
          <p className="text-[var(--color-text-secondary)] mb-4">{loadError ?? 'This competition was not found or is not publicly available.'}</p>
          <Link href="/competitions" className="btn-secondary">Back to competitions</Link>
        </div>
      </div>
    );
  }

  const isOpen = competition.status === 'registration_open';
  const isLive = competition.status === 'in_progress';
  const isUpcoming = competition.status === 'upcoming';
  const isCompleted = competition.status === 'completed' || competition.status === 'settled';
  const entryFee = BigInt(competition.entry_fee || '0');
  const myEntryCoins = (myEntry?.squad?.coins ?? []) as Array<{ coinId: string; symbol: string; category: string; isCaptain: boolean; fpPriceSnapshot: number }>;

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
              <Link href="/dashboard" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Dashboard</Link>
              <Link href="/competitions" className="text-sm font-medium text-[var(--color-text-primary)] font-semibold">Competitions</Link>
              <Link href="/build-squad" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Build Squad</Link>
              <Link href="/leaderboard" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Leaderboard</Link>
            </nav>
            <div className="flex items-center gap-3"><ThemeToggleCompact /><AccountNav /></div>
          </div>
        </div>
      </header>

      <main className="pt-8 pb-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <Link href="/competitions" className="inline-flex items-center gap-2 text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] mb-6">
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            Back to Competitions
          </Link>

          {loadError && <div className="card-glass p-4 mb-6 border-[var(--color-danger)] text-sm text-[var(--color-danger)]">{loadError}</div>}

          <div className="card-glass p-6 sm:p-8 mb-6">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
              <div>
                <div className="flex items-center gap-3 mb-2"><span className="text-xs font-medium text-[var(--color-text-tertiary)] uppercase tracking-wide">{competition.frequency}</span>{statusBadge(competition.status)}</div>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--color-text-primary)]">{competition.name}</h1>
                {competition.description && <p className="text-[var(--color-text-secondary)] mt-2">{competition.description}</p>}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 mb-8">
              <div><div className="text-xs text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">Entry Fee</div><div className="text-2xl font-bold font-mono text-[var(--color-text-primary)]">{formatUSDC(entryFee)} <span className="text-sm font-normal text-[var(--color-text-tertiary)]">USDC</span></div></div>
              <div><div className="text-xs text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">Prize Pool</div><div className="text-2xl font-bold font-mono text-[var(--color-positive)]">{formatUSDC(BigInt(competition.prize_pool || '0'))} <span className="text-sm font-normal text-[var(--color-text-tertiary)]">USDC</span></div></div>
              <div><div className="text-xs text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">Participants</div><div className="text-2xl font-bold font-mono text-[var(--color-text-primary)]">{competition.current_participants}{competition.max_participants && <span className="text-sm font-normal text-[var(--color-text-tertiary)]">/{competition.max_participants}</span>}</div></div>
              <div><div className="text-xs text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">{isOpen ? 'Closes In' : isLive ? 'Ends In' : isUpcoming ? 'Starts In' : 'Status'}</div><div className="text-2xl font-bold text-[var(--color-text-primary)]">{isOpen ? formatTimeRemaining(new Date(competition.registration_closes_at)) : isLive ? formatTimeRemaining(new Date(competition.competition_ends_at)) : isUpcoming ? formatTimeRemaining(new Date(competition.competition_starts_at)) : competition.status.replaceAll('_', ' ')}</div></div>
            </div>

            <div className="border-t border-[var(--color-border)] pt-6">
              <h2 className="text-sm font-semibold text-[var(--color-text-primary)] mb-4">Competition Timeline (UTC stored; shown in your local time)</h2>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
                <div><div className="text-[var(--color-text-tertiary)] mb-1">Registration Opens</div><div className="text-[var(--color-text-primary)] font-medium">{new Date(competition.registration_opens_at).toLocaleString()}</div></div>
                <div><div className="text-[var(--color-text-tertiary)] mb-1">Registration Closes</div><div className="text-[var(--color-text-primary)] font-medium">{new Date(competition.registration_closes_at).toLocaleString()}</div></div>
                <div><div className="text-[var(--color-text-tertiary)] mb-1">Competition Starts</div><div className="text-[var(--color-text-primary)] font-medium">{new Date(competition.competition_starts_at).toLocaleString()}</div></div>
                <div><div className="text-[var(--color-text-tertiary)] mb-1">Competition Ends</div><div className="text-[var(--color-text-primary)] font-medium">{new Date(competition.competition_ends_at).toLocaleString()}</div></div>
              </div>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            <div className="card-glass p-6 sm:p-8">
              <h2 className="text-lg font-semibold text-[var(--color-text-primary)] mb-4">Your Entry</h2>
              {squadError && <p className="text-sm text-[var(--color-warning)] mb-4">{squadError}</p>}
              {myEntry ? (
                <div>
                  <div className="flex items-center gap-2 mb-3"><div className="w-2 h-2 rounded-full bg-[var(--color-positive)]" /><span className="text-sm text-[var(--color-positive)] font-medium">Entry recorded ({myEntry.status})</span></div>
                  <p className="text-xs text-[var(--color-text-secondary)] mb-4">This is your locked competition squad snapshot. Later draft-squad edits do not affect this entry.</p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-4">
                    {myEntryCoins.map((pick) => (
                      <div key={pick.coinId} className="p-3 rounded-lg text-center bg-[var(--color-bg-secondary)]">
                        <div className="text-[10px] text-[var(--color-text-tertiary)] uppercase mb-1">{pick.category}</div>
                        <div className="font-semibold text-sm text-[var(--color-text-primary)]">{pick.symbol}</div>
                        <div className="text-[10px] text-[var(--color-text-tertiary)] mt-1">{pick.fpPriceSnapshot} FP</div>
                        {pick.isCaptain && <div className="text-[9px] text-[var(--color-warning)] mt-0.5">Captain</div>}
                      </div>
                    ))}
                  </div>
                  {myEntry.status === 'pending' && <div className="p-3 rounded-xl bg-[var(--color-warning-bg)] border border-[var(--color-warning)] text-xs text-[var(--color-text-primary)]">Pending entries are not financially confirmed. Paid USDC verification is not enabled.</div>}
                </div>
              ) : hasReadySquad && draftSquad ? (
                <div>
                  <div className="flex items-center gap-2 mb-4"><div className="w-2 h-2 rounded-full bg-[var(--color-positive)]" /><span className="text-sm text-[var(--color-positive)] font-medium">Saved draft squad ready</span></div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mb-4">
                    {draftSquad.coins.map((pick) => {
                      const coin = coins.find(c => c.id === pick.coinId);
                      return (
                        <div key={pick.coinId} className="p-3 rounded-lg text-center bg-[var(--color-bg-secondary)]">
                          <div className="text-[10px] text-[var(--color-text-tertiary)] uppercase mb-1">{pick.category}</div>
                          <div className="font-semibold text-sm text-[var(--color-text-primary)]">{coin?.symbol ?? 'Unknown'}</div>
                          <div className="text-[10px] text-[var(--color-text-tertiary)] mt-1">{pick.fpPriceSnapshot} FP</div>
                          {pick.isCaptain && <div className="text-[9px] text-[var(--color-warning)] mt-0.5">Captain</div>}
                        </div>
                      );
                    })}
                  </div>
                  <p className="text-sm text-[var(--color-text-secondary)] mb-4">Total FP: <span className="font-mono font-medium text-[var(--color-text-primary)]">{draftSquad.totalFP}</span></p>
                  {!authenticated && <p className="text-sm text-[var(--color-text-secondary)] mb-3">Sign in to join this competition.</p>}
                  {isOpen && entryFee > 0n && <div className="p-4 rounded-xl bg-[var(--color-warning-bg)] border border-[var(--color-warning)] text-sm">Paid USDC entry is not enabled yet. No payment will be taken and no paid entry can be confirmed.</div>}
                  {isOpen && entryFee === 0n && (
                    <form action={joinAction} className="space-y-3">
                      <input type="hidden" name="competitionId" value={competition.id} />
                      <button type="submit" className="btn-primary w-full sm:w-auto">Join Free Competition (Locks Squad Snapshot)</button>
                      {joinState.status !== 'idle' && <p className={`text-sm ${joinState.status === 'error' ? 'text-[var(--color-danger)]' : 'text-[var(--color-positive)]'}`}>{joinState.message}</p>}
                    </form>
                  )}
                  {!isOpen && <p className="text-sm text-[var(--color-text-secondary)]">Registration is not open.</p>}
                </div>
              ) : (
                <div className="text-center py-6">
                  <p className="text-[var(--color-text-secondary)] mb-4">You need a saved draft squad before entering.</p>
                  <Link href="/build-squad" className="btn-primary">Build Squad</Link>
                </div>
              )}
            </div>

            <div className="card-glass p-6 sm:p-8">
              <h2 className="text-lg font-semibold text-[var(--color-text-primary)] mb-4">Participants</h2>
              <p className="text-sm text-[var(--color-text-secondary)] mb-4">{entries.length} participant{entries.length === 1 ? '' : 's'} with pending/confirmed entries.</p>
              <div className="space-y-2 max-h-80 overflow-auto">
                {entries.map((e) => (
                  <div key={e.id} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm">
                    <div>
                      <div className="font-medium text-[var(--color-text-primary)]">{e.username ? `@${e.username}` : 'Participant'}</div>
                      <div className="text-xs text-[var(--color-text-tertiary)]">{e.squad_name ?? 'Locked squad snapshot'}</div>
                    </div>
                    <span className="badge-default">{e.status}</span>
                  </div>
                ))}
                {entries.length === 0 && <p className="text-sm text-[var(--color-text-secondary)]">No participants yet.</p>}
              </div>
            </div>
          </div>

          <div className="card-glass p-6 sm:p-8 mt-6">
            <div className="flex items-center justify-between gap-4 mb-4">
              <h2 className="text-lg font-semibold text-[var(--color-text-primary)]">Results / Rankings</h2>
              <Link href={`/leaderboard?competitionId=${competition.id}`} className="text-sm text-[var(--color-accent)] hover:underline">Open leaderboard</Link>
            </div>
            {!isCompleted && <p className="text-sm text-[var(--color-text-secondary)] mb-4">Rankings appear after scoring runs for completed competitions.</p>}
            {leaderboard.entries.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)]">No scored results yet.</p>
            ) : (
              <div className="overflow-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-[var(--color-text-tertiary)] border-b border-[var(--color-border)]"><th className="py-2 pr-3">Rank</th><th className="py-2 pr-3">User</th><th className="py-2 pr-3">Score</th><th className="py-2">Status</th></tr></thead>
                  <tbody>
                    {leaderboard.entries.slice(0, 20).map((r: { rank: number | null; username: string | null; userId: string; totalScore: number }) => (
                      <tr key={r.userId} className="border-b border-[var(--color-border)] last:border-0">
                        <td className="py-2 pr-3 font-mono">{r.rank ?? '—'}</td>
                        <td className="py-2 pr-3">{r.username ? `@${r.username}` : r.userId.slice(0, 8)}</td>
                        <td className="py-2 pr-3 font-mono">{r.totalScore}</td>
                        <td className="py-2 text-[var(--color-text-secondary)]">Scored</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <p className="text-xs text-[var(--color-text-muted)] mt-6 text-center">No USDC payment is collected/verified in this flow. Prize payouts/settlement are not enabled.</p>
        </div>
      </main>
    </div>
  );
}

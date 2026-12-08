'use client';

import { useFormState } from 'react-dom';
import Link from 'next/link';
import { formatUSDC, formatTimeRemaining } from '@/lib/demo-fixtures';
import type { CompetitionRow, CompetitionEntryRow } from '@backend/competitions/data';
import type { DraftSquadRecord } from '@backend/squad/data';
import type { Coin } from '@/types';
import type { LeaderboardLoadResult } from '@backend/leaderboard/data';
import { AppHeader } from '@/components/app-header';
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
  const myEntryCoins = (myEntry?.squad?.coins ?? []) as Array<{ coinId: string; symbol: string; category: string; isCaptain: boolean; role?: 'starter' | 'substitute'; fpPriceSnapshot: number }>;

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader active="competitions" />

      <main className="py-6 sm:pt-8 sm:pb-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <Link href="/competitions" className="mb-5 inline-flex items-center gap-2 text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] sm:mb-6">
            <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            Back to Competitions
          </Link>

          {loadError && <div className="card-glass mb-6 border-[var(--color-negative)] p-4 text-sm text-[var(--color-negative)]">{loadError}</div>}

          <div className="card-glass mb-6 p-4 sm:p-8">
            <div className="mb-5 flex flex-col gap-4 sm:mb-6 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="mb-2 flex flex-wrap items-center gap-2.5"><span className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-tertiary)]">{competition.frequency}</span>{statusBadge(competition.status)}</div>
                <h1 className="break-words text-2xl font-bold leading-tight tracking-tight text-[var(--color-text-primary)] sm:text-3xl">{competition.name}</h1>
                {competition.description && <p className="mt-2 break-words text-sm leading-relaxed text-[var(--color-text-secondary)] sm:text-base">{competition.description}</p>}
              </div>
            </div>

            <div className="mb-6 grid grid-cols-2 gap-4 sm:mb-8 sm:grid-cols-4 sm:gap-6">
              <div><div className="mb-1 text-[11px] uppercase tracking-wide text-[var(--color-text-tertiary)] sm:text-xs">Entry Fee</div><div className="stat-value text-[var(--color-text-primary)]">{formatUSDC(entryFee)} <span className="text-xs font-normal text-[var(--color-text-tertiary)] sm:text-sm">USDC</span></div></div>
              <div><div className="mb-1 text-[11px] uppercase tracking-wide text-[var(--color-text-tertiary)] sm:text-xs">Participants</div><div className="stat-value text-[var(--color-text-primary)]">{competition.current_participants}{competition.max_participants && <span className="text-xs font-normal text-[var(--color-text-tertiary)] sm:text-sm">/{competition.max_participants}</span>}</div></div>
              <div><div className="mb-1 text-[11px] uppercase tracking-wide text-[var(--color-text-tertiary)] sm:text-xs">{isOpen ? 'Closes In' : isLive ? 'Ends In' : isUpcoming ? 'Starts In' : 'Status'}</div><div className="text-lg font-bold capitalize leading-snug text-[var(--color-text-primary)] sm:text-2xl">{isOpen ? formatTimeRemaining(new Date(competition.registration_closes_at)) : isLive ? formatTimeRemaining(new Date(competition.competition_ends_at)) : isUpcoming ? formatTimeRemaining(new Date(competition.competition_starts_at)) : competition.status.replaceAll('_', ' ')}</div></div>
              <div className="col-span-2 sm:col-span-1"><div className="mb-1 text-[11px] uppercase tracking-wide text-[var(--color-text-tertiary)] sm:text-xs">Prize Pool</div><div className="text-sm font-semibold leading-snug text-[var(--color-warning)] sm:text-base">Unfunded · Prize pool not available yet</div></div>
            </div>

            <div className="border-t border-[var(--color-border)] pt-5 sm:pt-6">
              <h2 className="mb-3.5 text-sm font-semibold leading-snug text-[var(--color-text-primary)] sm:mb-4">Competition Timeline (UTC stored; shown in your local time)</h2>
              <div className="grid gap-3.5 text-sm sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
                <div><div className="mb-0.5 text-xs text-[var(--color-text-tertiary)] sm:mb-1 sm:text-sm">Registration Opens</div><div className="font-medium text-[var(--color-text-primary)]">{new Date(competition.registration_opens_at).toLocaleString()}</div></div>
                <div><div className="mb-0.5 text-xs text-[var(--color-text-tertiary)] sm:mb-1 sm:text-sm">Registration Closes</div><div className="font-medium text-[var(--color-text-primary)]">{new Date(competition.registration_closes_at).toLocaleString()}</div></div>
                <div><div className="mb-0.5 text-xs text-[var(--color-text-tertiary)] sm:mb-1 sm:text-sm">Competition Starts</div><div className="font-medium text-[var(--color-text-primary)]">{new Date(competition.competition_starts_at).toLocaleString()}</div></div>
                <div><div className="mb-0.5 text-xs text-[var(--color-text-tertiary)] sm:mb-1 sm:text-sm">Competition Ends</div><div className="font-medium text-[var(--color-text-primary)]">{new Date(competition.competition_ends_at).toLocaleString()}</div></div>
              </div>
            </div>
          </div>

          <div className="grid gap-5 sm:gap-6 lg:grid-cols-2">
            <div className="card-glass p-4 sm:p-8">
              <h2 className="mb-4 text-lg font-semibold text-[var(--color-text-primary)]">Your Entry</h2>
              {squadError && <p className="mb-4 text-sm leading-relaxed text-[var(--color-warning)]">{squadError}</p>}
              {myEntry ? (
                <div>
                  <div className="mb-3 flex items-center gap-2"><div className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-positive)]" /><span className="text-sm font-medium text-[var(--color-positive)]">Entry recorded ({myEntry.status})</span></div>
                  <p className="mb-4 text-xs leading-relaxed text-[var(--color-text-secondary)]">This is your locked competition squad snapshot. Later draft-squad edits do not affect this entry.</p>
                  <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {myEntryCoins.map((pick) => (
                      <div key={pick.coinId} className="min-w-0 rounded-lg bg-[var(--color-bg-secondary)] p-3 text-center">
                        <div className="mb-1 text-[10px] uppercase text-[var(--color-text-tertiary)]">{pick.category}</div>
                        <div className="truncate text-sm font-semibold text-[var(--color-text-primary)]">{pick.symbol}</div>
                        <div className="mt-1 text-[10px] text-[var(--color-text-tertiary)]">{pick.fpPriceSnapshot} FP</div>
                        {pick.isCaptain && <div className="mt-0.5 text-[10px] font-medium text-[var(--color-warning)]">Captain</div>}
                        {pick.role === 'substitute' && <div className="mt-0.5 text-[10px] font-medium text-[var(--color-text-tertiary)]">Reserve</div>}
                      </div>
                    ))}
                  </div>
                  {myEntry.status === 'pending' && <div className="rounded-xl border border-[var(--color-warning)] bg-[var(--color-warning-bg)] p-3 text-xs leading-relaxed text-[var(--color-text-primary)]">Pending entries are not financially confirmed. Paid USDC verification is not enabled.</div>}
                </div>
              ) : hasReadySquad && draftSquad ? (
                <div>
                  <div className="mb-4 flex items-center gap-2"><div className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-positive)]" /><span className="text-sm font-medium text-[var(--color-positive)]">Saved draft squad ready</span></div>
                  <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {draftSquad.coins.map((pick) => {
                      const coin = coins.find(c => c.id === pick.coinId);
                      return (
                        <div key={pick.coinId} className="min-w-0 rounded-lg bg-[var(--color-bg-secondary)] p-3 text-center">
                          <div className="mb-1 text-[10px] uppercase text-[var(--color-text-tertiary)]">{pick.category}</div>
                          <div className="truncate text-sm font-semibold text-[var(--color-text-primary)]">{coin?.symbol ?? 'Unknown'}</div>
                          <div className="mt-1 text-[10px] text-[var(--color-text-tertiary)]">{pick.fpPriceSnapshot} FP</div>
                          {pick.isCaptain && <div className="mt-0.5 text-[10px] font-medium text-[var(--color-warning)]">Captain</div>}
                        </div>
                      );
                    })}
                  </div>
                  <p className="mb-4 text-sm text-[var(--color-text-secondary)]">Total FP: <span className="font-mono font-medium text-[var(--color-text-primary)]">{draftSquad.totalFP}</span></p>
                  {!authenticated && <p className="mb-3 text-sm text-[var(--color-text-secondary)]">Sign in to join this competition.</p>}
                  {isOpen && entryFee > 0n && <div className="rounded-xl border border-[var(--color-warning)] bg-[var(--color-warning-bg)] p-4 text-sm leading-relaxed">Paid USDC entry is not enabled yet. No payment will be taken and no paid entry can be confirmed.</div>}
                  {isOpen && entryFee === 0n && (
                    <form action={joinAction} className="space-y-3">
                      <input type="hidden" name="competitionId" value={competition.id} />
                      <button type="submit" className="btn-primary w-full sm:w-auto">Join Free Competition (Locks Squad Snapshot)</button>
                      {joinState.status !== 'idle' && <p className={`text-sm leading-relaxed ${joinState.status === 'error' ? 'text-[var(--color-negative)]' : 'text-[var(--color-positive)]'}`}>{joinState.message}</p>}
                    </form>
                  )}
                  {!isOpen && <p className="text-sm text-[var(--color-text-secondary)]">Registration is not open.</p>}
                </div>
              ) : (
                <div className="py-6 text-center">
                  <p className="mb-4 text-sm leading-relaxed text-[var(--color-text-secondary)]">You need a saved draft squad before entering.</p>
                  <Link href="/build-squad" className="btn-primary w-full sm:w-auto">Build Squad</Link>
                </div>
              )}
            </div>

            <div className="card-glass p-4 sm:p-8">
              <h2 className="mb-3 text-lg font-semibold text-[var(--color-text-primary)] sm:mb-4">Participants</h2>
              <p className="mb-4 text-sm text-[var(--color-text-secondary)]">{entries.length} participant{entries.length === 1 ? '' : 's'} with pending/confirmed entries.</p>
              <div className="max-h-80 space-y-2 overflow-auto">
                {entries.map((e) => (
                  <div key={e.id} className="flex items-center justify-between gap-3 rounded-lg border border-[var(--color-border)] px-3 py-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-[var(--color-text-primary)]">{e.username ? `@${e.username}` : 'Participant'}</div>
                      <div className="truncate text-xs text-[var(--color-text-tertiary)]">
                        {e.selectionHidden ? 'Squad hidden until competition lock (blind draft)' : (e.squad_name ?? 'Locked squad snapshot')}
                      </div>
                    </div>
                    <span className="badge-neutral shrink-0">{e.status}</span>
                  </div>
                ))}
                {entries.length === 0 && <p className="text-sm text-[var(--color-text-secondary)]">No participants yet.</p>}
              </div>
            </div>
          </div>

          <div className="card-glass mt-5 p-4 sm:mt-6 sm:p-8">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-[var(--color-text-primary)]">Results / Rankings</h2>
              <Link href={`/leaderboard?competitionId=${competition.id}`} className="text-sm font-medium text-[var(--color-accent)] hover:underline">Open leaderboard</Link>
            </div>
            {!isCompleted && <p className="mb-4 text-sm leading-relaxed text-[var(--color-text-secondary)]">Rankings appear after scoring runs for completed competitions.</p>}
            {leaderboard.entries.length === 0 ? (
              <p className="text-sm text-[var(--color-text-secondary)]">No scored results yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-sm">
                  <thead><tr className="border-b border-[var(--color-border)] text-left text-[var(--color-text-tertiary)]"><th className="py-2 pr-3">Rank</th><th className="py-2 pr-3">User</th><th className="py-2 pr-3">Score</th><th className="py-2">Status</th></tr></thead>
                  <tbody>
                    {leaderboard.entries.slice(0, 20).map((r: { rank: number | null; username: string | null; userId: string; totalScore: number }) => (
                      <tr key={r.userId} className="border-b border-[var(--color-border)] last:border-0">
                        <td className="py-2.5 pr-3 font-mono">{r.rank ?? '—'}</td>
                        <td className="max-w-[160px] truncate py-2.5 pr-3">{r.username ? `@${r.username}` : r.userId.slice(0, 8)}</td>
                        <td className="py-2.5 pr-3 font-mono">{r.totalScore}</td>
                        <td className="py-2.5 text-[var(--color-text-secondary)]">Scored</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <p className="mt-6 text-center text-xs leading-relaxed text-[var(--color-text-muted)]">No USDC payment is collected/verified in this flow. Prize payouts/settlement are not enabled.</p>
        </div>
      </main>
    </div>
  );
}

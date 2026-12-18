'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { UserCompetitionEntryRecord } from '@backend/entries/data';
import { formatCompetitionStatus } from '@/lib/competitions/lifecycle';
import { formatUSDC, formatUtcTimestamp, safeParseBigInt } from '@/lib/formatters';
import { AppHeader } from '@/components/app-header';
import { BackButton } from '@/components/back-button';
import { cn } from '@/lib/utils';

type Tab = 'all' | 'active' | 'completed';

export function EntriesClient({
  entries: rawEntries,
  error,
}: {
  entries: UserCompetitionEntryRecord[];
  error: string | null;
}) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<Tab>('all');
  const [retrying, setRetrying] = useState(false);
  const entries = Array.isArray(rawEntries) ? rawEntries : [];

  const filteredEntries = entries.filter((entry) => {
    if (activeTab === 'active') {
      return ['upcoming', 'registration_open', 'registration_closed', 'in_progress'].includes(
        entry.competitionStatus
      );
    }
    if (activeTab === 'completed') {
      return ['completed', 'settled'].includes(entry.competitionStatus);
    }
    return true;
  });

  const handleRetry = () => {
    setRetrying(true);
    router.refresh();
    setTimeout(() => setRetrying(false), 600);
  };

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader active="entries" />

      <main className="py-6 sm:pt-8 sm:pb-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <div className="mb-3">
            <BackButton fallbackHref="/dashboard" label="Back to Dashboard" />
          </div>

          <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h1 className="page-title mb-1">My Entries</h1>
              <p className="page-subtitle mt-1">
                Your competition entries, locked squad snapshots, and finalized results.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Link href="/competitions" className="btn-outline w-full sm:w-auto">
                Browse Competitions
              </Link>
              <Link href="/build-squad" className="btn-primary w-full sm:w-auto">
                Build Squad
              </Link>
            </div>
          </div>

          {error ? (
            <div className="card-glass mb-6 flex flex-col gap-3 border-[var(--color-negative)] p-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-[var(--color-negative)]">{error}</p>
              <button
                type="button"
                onClick={handleRetry}
                disabled={retrying}
                className="btn-outline btn-sm shrink-0"
              >
                {retrying ? 'Retrying...' : 'Retry'}
              </button>
            </div>
          ) : null}

          <div className="mb-6 flex flex-wrap gap-2" role="tablist" aria-label="Entry filters">
            {(
              [
                ['all', `All (${entries.length})`],
                [
                  'active',
                  `Active (${entries.filter((e) => ['upcoming', 'registration_open', 'registration_closed', 'in_progress'].includes(e.competitionStatus)).length})`,
                ],
                [
                  'completed',
                  `Completed (${entries.filter((e) => ['completed', 'settled'].includes(e.competitionStatus)).length})`,
                ],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={activeTab === key}
                onClick={() => setActiveTab(key)}
                className={cn(
                  'rounded-xl px-4 py-2 text-sm font-medium transition-colors',
                  activeTab === key
                    ? 'bg-[var(--color-accent)] text-[var(--color-bg-primary)]'
                    : 'bg-[var(--color-bg-secondary)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-tertiary)] hover:text-[var(--color-text-primary)]'
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredEntries.length === 0 ? (
            <div className="card-glass p-8 text-center">
              <h2 className="mb-2 text-lg font-semibold text-[var(--color-text-primary)]">
                {entries.length === 0 ? 'No competition entries yet' : 'No entries match this filter'}
              </h2>
              <p className="mx-auto mb-6 max-w-md text-sm leading-relaxed text-[var(--color-text-secondary)]">
                {entries.length === 0
                  ? 'Build and save your draft squad, then join an open competition to lock your snapshot.'
                  : 'Switch tabs or browse open competitions to join a new event.'}
              </p>
              <div className="flex flex-col justify-center gap-3 sm:flex-row">
                <Link href="/build-squad" className="btn-primary">
                  Build Squad
                </Link>
                <Link href="/competitions" className="btn-outline">
                  Browse Competitions
                </Link>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredEntries.map((entry) => {
                const fee = safeParseBigInt(entry.entryFeeBaseUnits);
                const hasScore = typeof entry.finalScore === 'number' && Number.isFinite(entry.finalScore);
                return (
                  <article key={entry.id} className="card-glass p-4 sm:p-6">
                    <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <div className="mb-1 flex flex-wrap items-center gap-2 text-xs uppercase tracking-wide text-[var(--color-text-tertiary)]">
                          <span>{entry.competitionFrequency}</span>
                          <span>•</span>
                          <span className="capitalize">{formatCompetitionStatus(entry.competitionStatus)}</span>
                        </div>
                        <Link
                          href={`/competitions/${entry.competitionId}`}
                          className="text-lg font-semibold text-[var(--color-text-primary)] hover:underline"
                        >
                          {entry.competitionName}
                        </Link>
                        <p className="mt-1 text-xs text-[var(--color-text-tertiary)]">
                          Entered {formatUtcTimestamp(entry.createdAt)} ·{' '}
                          {fee === 0n ? 'Free entry' : `${formatUSDC(fee)} USDC`}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="badge-neutral capitalize">{entry.status}</span>
                        {entry.finalRank !== null ? (
                          <span className="badge-success font-mono">Rank #{entry.finalRank}</span>
                        ) : null}
                        {hasScore ? (
                          <span className="badge-accent font-mono">{entry.finalScore!.toFixed(2)} pts</span>
                        ) : null}
                        {entry.prizeClaim ? (
                          <span
                            className={
                              entry.prizeClaim.creditStatus === 'credited'
                                ? 'badge-success font-mono'
                                : entry.prizeClaim.creditStatus === 'failed'
                                  ? 'badge-danger font-mono'
                                  : 'badge-neutral font-mono'
                            }
                            title={entry.prizeClaim.creditError ?? undefined}
                          >
                            {formatUSDC(safeParseBigInt(entry.prizeClaim.amountBaseUnits))} USDC{' '}
                            {entry.prizeClaim.creditStatus === 'credited'
                              ? 'credited'
                              : entry.prizeClaim.creditStatus === 'failed'
                                ? 'credit failed'
                                : entry.prizeClaim.status === 'claimed'
                                  ? 'awaiting credit'
                                  : 'claimable'}
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {entry.squad ? (
                      <div className="border-t border-[var(--color-border)] pt-4">
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--color-text-secondary)]">
                          <span>
                            Locked Snapshot:{' '}
                            <strong className="text-[var(--color-text-primary)]">
                              {entry.squad.name ?? 'Competition Squad'}
                            </strong>
                          </span>
                          <span className="font-mono">{entry.squad.totalFp} FP</span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                          {(entry.squad.coins ?? []).map((coin) => (
                            <div
                              key={coin.coinId}
                              className="rounded-lg bg-[var(--color-bg-secondary)] p-2.5 text-xs"
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-semibold text-[var(--color-text-primary)]">
                                  {coin.symbol}
                                </span>
                                {coin.isCaptain ? (
                                  <span className="text-[10px] font-medium text-[var(--color-warning)]">
                                    Captain 2x
                                  </span>
                                ) : coin.role === 'substitute' ? (
                                  <span className="text-[10px] text-[var(--color-text-tertiary)]">
                                    Reserve
                                  </span>
                                ) : null}
                              </div>
                              <div className="mt-0.5 font-mono text-[11px] text-[var(--color-text-tertiary)]">
                                {coin.tier ? `T${coin.tier} · ` : ''}{coin.fpPriceSnapshot} pts
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

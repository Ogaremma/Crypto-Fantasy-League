'use client';

import { useState } from 'react';
import Link from 'next/link';
import { formatUSDC, formatTimeRemaining } from '@/lib/formatters';
import type { CompetitionRow } from '@backend/competitions/data';
import { AppHeader } from '@/components/app-header';
import { cn } from '@/lib/utils';

type Tab = 'all' | 'daily' | 'weekly' | 'open' | 'live' | 'upcoming';

function statusBadge(status: CompetitionRow['status']) {
  switch (status) {
    case 'registration_open': return <span className="badge-success">Open</span>;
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

export default function CompetitionsListClient({
  competitions,
  configured,
  loadError,
  authenticated,
  hasReadySquad,
  squadError,
}: {
  competitions: CompetitionRow[];
  configured: boolean;
  loadError: string | null;
  authenticated: boolean;
  hasReadySquad: boolean;
  squadError: string | null;
}) {
  const [activeTab, setActiveTab] = useState<Tab>('all');

  const filtered = competitions.filter((comp) => {
    if (activeTab === 'all') return true;
    if (activeTab === 'daily') return comp.frequency === 'daily';
    if (activeTab === 'weekly') return comp.frequency === 'weekly';
    if (activeTab === 'open') return comp.status === 'registration_open';
    if (activeTab === 'live') return comp.status === 'in_progress';
    if (activeTab === 'upcoming') return comp.status === 'upcoming' || comp.status === 'registration_closed';
    return true;
  });

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader active="competitions" />

      <main className="py-6 sm:pt-8 sm:pb-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-6 sm:mb-8">
            <h1 className="page-title">Competitions</h1>
            <p className="page-subtitle">Published competitions from the database. Free-entry joins lock your current draft squad snapshot; paid USDC entry is not enabled.</p>
          </div>

          {loadError && <div className="card-glass mb-6 border-[var(--color-negative)] p-4 text-sm text-[var(--color-negative)]">{loadError}</div>}
          {!configured && <div className="card-glass mb-6 p-4 text-sm text-[var(--color-text-secondary)]">Supabase is not configured, so no live competitions can be shown.</div>}

          {!authenticated && configured && !loadError && (
            <div className="card-glass mb-6 border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-4 sm:mb-8">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--color-text-primary)]">Browse competitions without an account</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--color-text-secondary)]">
                    Saved squads and entries require an account. You can preview the squad builder first.
                  </p>
                </div>
                <div className="flex shrink-0 flex-col gap-2 sm:ml-auto sm:flex-row">
                  <Link href={`/login?next=${encodeURIComponent('/competitions')}`} className="btn-outline btn-sm w-full sm:w-auto">Log in</Link>
                  <Link href={`/signup?next=${encodeURIComponent('/competitions')}`} className="btn-primary btn-sm w-full sm:w-auto">Create free account</Link>
                </div>
              </div>
            </div>
          )}

          {authenticated && !hasReadySquad && configured && !loadError && (
            <div className="card-glass mb-6 border-[var(--color-warning)] bg-[var(--color-warning-bg)] p-4 sm:mb-8">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div className="flex items-start gap-3 sm:items-center">
                  <svg className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-warning)] sm:mt-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[var(--color-text-primary)]">No ready five-tier team found</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--color-text-secondary)]">{squadError ?? 'Build and save a valid five-tier team (5 coins, one per tier, ≤ 500 points + captain) before joining.'}</p>
                  </div>
                </div>
                <Link href="/build-squad" className="btn-primary btn-sm w-full shrink-0 sm:ml-auto sm:w-auto">Build Squad</Link>
              </div>
            </div>
          )}

          <section id="tour-competitions">
          <div className="mb-6 flex flex-wrap gap-2">
            {(['all', 'open', 'live', 'upcoming', 'daily', 'weekly'] as Tab[]).map((tab) => (
              <button key={tab} onClick={() => setActiveTab(tab)} className={cn('min-h-[38px] rounded-lg px-3.5 py-2 text-sm font-medium transition-colors sm:px-4', activeTab === tab ? 'bg-[var(--color-text-primary)] text-[var(--color-bg-primary)]' : 'bg-[var(--color-bg-tertiary)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]')}>
                {tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </div>

          <div className="grid gap-4">
            {filtered.map((comp) => {
              const isOpen = comp.status === 'registration_open';
              return (
                <div key={comp.id} className="card-glass card-hover p-4 sm:p-6">
                  <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between lg:gap-6">
                    <div className="min-w-0 flex-1">
                      <div className="mb-2 flex flex-wrap items-center gap-2.5">
                        <span className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-tertiary)]">{comp.frequency}</span>
                        {statusBadge(comp.status)}
                      </div>
                      <h3 className="mb-1.5 break-words text-lg font-semibold leading-snug text-[var(--color-text-primary)] sm:text-xl">{comp.name}</h3>
                      {comp.description && <p className="mb-1.5 break-words text-sm leading-relaxed text-[var(--color-text-secondary)]">{comp.description}</p>}
                      <p className="text-sm leading-relaxed text-[var(--color-text-secondary)]">
                        {isOpen ? `Registration closes in ${formatTimeRemaining(new Date(comp.registration_closes_at))}` : comp.status === 'upcoming' ? `Starts ${formatTimeRemaining(new Date(comp.competition_starts_at))}` : comp.status === 'in_progress' ? `Ends in ${formatTimeRemaining(new Date(comp.competition_ends_at))}` : `Status: ${comp.status.replaceAll('_', ' ')}`}
                      </p>
                    </div>
                    <div className="flex flex-col gap-4 border-t border-[var(--color-border)] pt-4 lg:flex-row lg:items-center lg:gap-8 lg:border-t-0 lg:pt-0">
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-6 lg:flex lg:items-center lg:gap-8">
                        <div className="lg:text-center">
                          <div className="mb-1 text-xs text-[var(--color-text-tertiary)]">Entry Fee</div>
                          <div className="font-mono text-base font-semibold text-[var(--color-text-primary)] sm:text-lg">{formatUSDC(BigInt(comp.entry_fee || '0'))} <span className="text-xs text-[var(--color-text-tertiary)] sm:text-sm">USDC</span></div>
                        </div>
                        <div className="lg:text-center">
                          <div className="mb-1 text-xs text-[var(--color-text-tertiary)]">Participants</div>
                          <div className="font-mono text-base font-semibold text-[var(--color-text-primary)] sm:text-lg">{comp.current_participants}{comp.max_participants ? <span className="text-xs text-[var(--color-text-tertiary)] sm:text-sm">/{comp.max_participants}</span> : null}</div>
                        </div>
                        <div className="col-span-2 sm:col-span-1 lg:max-w-[180px] lg:text-center">
                          <div className="mb-1 text-xs text-[var(--color-text-tertiary)]">Prize Pool</div>
                          <div className="text-xs font-semibold leading-snug text-[var(--color-warning)] sm:text-sm">Unfunded · Not available yet</div>
                        </div>
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <Link href={`/competitions/${comp.id}`} className="btn-secondary w-full sm:w-auto">View</Link>
                        {isOpen && <Link href={`/competitions/${comp.id}`} className="btn-primary w-full sm:w-auto">{!authenticated ? 'Sign in to join' : hasReadySquad ? 'Join' : 'Build Squad'}</Link>}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {configured && !loadError && filtered.length === 0 && (
            <div className="card-glass p-8 text-center sm:p-12">
              <p className="mb-4 text-sm text-[var(--color-text-secondary)]">No published competitions found for this filter.</p>
              <button onClick={() => setActiveTab('all')} className="btn-secondary">View All Competitions</button>
            </div>
          )}
          </section>
        </div>
      </main>
    </div>
  );
}

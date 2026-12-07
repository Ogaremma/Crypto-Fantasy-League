'use client';

import { useState } from 'react';
import Link from 'next/link';
import { formatUSDC, formatTimeRemaining } from '@/lib/demo-fixtures';
import type { Competition } from '@/types';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
import { cn } from '@/lib/utils';

type Tab = 'all' | 'daily' | 'weekly' | 'open' | 'live' | 'upcoming';

export default function CompetitionsListClient({ competitions, hasReadySquad, squadError }: { competitions: Competition[]; hasReadySquad: boolean; squadError: string | null; }) {
  const [activeTab, setActiveTab] = useState<Tab>('all');

  const filteredComps = competitions.filter((comp) => {
    if (activeTab === 'all') return true;
    if (activeTab === 'daily') return comp.frequency === 'daily';
    if (activeTab === 'weekly') return comp.frequency === 'weekly';
    if (activeTab === 'open') return comp.status === 'registration_open';
    if (activeTab === 'live') return comp.status === 'in_progress';
    if (activeTab === 'upcoming') return comp.status === 'upcoming';
    return true;
  });

  const getStatusBadge = (status: Competition['status']) => {
    switch (status) {
      case 'registration_open': return <span className="badge-success">Open</span>;
      case 'in_progress': return <span className="badge-warning">Live</span>;
      case 'upcoming': return <span className="badge-accent">Upcoming</span>;
      case 'completed': return <span className="badge-default">Completed</span>;
      case 'settled': return <span className="badge-default">Settled</span>;
      case 'cancelled': return <span className="badge-destructive">Cancelled</span>;
      default: return null;
    }
  };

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
              <AccountNav />
            </div>
          </div>
        </div>
      </header>

      <main className="pt-8 pb-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-8">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-text-primary)] mb-2">Competitions</h1>
            <p className="text-[var(--color-text-secondary)]">Enter competitions with your saved draft squad. Entry/payment settlement is not wired in this milestone.</p>
          </div>

          {!hasReadySquad && (
            <div className="card-glass p-4 mb-8 border-[var(--color-warning)] bg-[var(--color-warning-bg)]">
              <div className="flex items-center gap-3">
                <svg className="h-5 w-5 text-[var(--color-warning)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                <div>
                  <p className="text-sm font-medium text-[var(--color-text-primary)]">No ready saved squad found</p>
                  <p className="text-xs text-[var(--color-text-secondary)]">{squadError ?? 'Build and save a squad (within 700 FP budget) with a captain before entering a competition.'}</p>
                </div>
                <Link href="/build-squad" className="btn-primary btn-sm ml-auto">Build Squad</Link>
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2 mb-6">
            {(['all', 'open', 'live', 'upcoming', 'daily', 'weekly'] as Tab[]).map((tab) => (
              <button key={tab} onClick={() => setActiveTab(tab)} className={cn('px-4 py-2 rounded-lg text-sm font-medium transition-colors', activeTab === tab ? 'bg-[var(--color-text-primary)] text-[var(--color-bg-primary)]' : 'bg-[var(--color-bg-tertiary)] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]')}>
                {tab.charAt(0).toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </div>

          <div className="grid gap-4">
            {filteredComps.map((comp) => {
              const isOpen = comp.status === 'registration_open';
              return (
                <div key={comp.id} className="card-glass card-hover p-6">
                  <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                    <div className="flex-1">
                      <div className="flex items-center gap-3 mb-2">
                        <span className="text-xs font-medium text-[var(--color-text-tertiary)] uppercase tracking-wide">{comp.frequency}</span>
                        {getStatusBadge(comp.status)}
                      </div>
                      <h3 className="text-xl font-semibold text-[var(--color-text-primary)] mb-1">{comp.name}</h3>
                      <p className="text-sm text-[var(--color-text-secondary)]">
                        {isOpen ? `Registration closes in ${formatTimeRemaining(comp.registrationClosesAt)}` : comp.status === 'upcoming' ? `Starts ${formatTimeRemaining(comp.competitionStartsAt)}` : comp.status === 'in_progress' ? `Ends in ${formatTimeRemaining(comp.competitionEndsAt)}` : 'Competition ended'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-6 lg:gap-8">
                      <div className="text-center"><div className="text-xs text-[var(--color-text-tertiary)] mb-1">Entry Fee</div><div className="text-lg font-semibold font-mono text-[var(--color-text-primary)]">{formatUSDC(comp.entryFee)} <span className="text-sm text-[var(--color-text-tertiary)]">USDC</span></div></div>
                      <div className="text-center"><div className="text-xs text-[var(--color-text-tertiary)] mb-1">Prize Pool</div><div className="text-lg font-semibold font-mono text-[var(--color-positive)]">{formatUSDC(comp.prizePool)} <span className="text-sm text-[var(--color-text-tertiary)]">USDC</span></div></div>
                      <div className="text-center"><div className="text-xs text-[var(--color-text-tertiary)] mb-1">Participants</div><div className="text-lg font-semibold font-mono text-[var(--color-text-primary)]">{comp.currentParticipants ?? 0}{comp.maxParticipants ? <span className="text-sm text-[var(--color-text-tertiary)]">/{comp.maxParticipants}</span> : null}</div></div>
                      <div className="flex gap-2">
                        <Link href={`/competitions/${comp.id}`} className="btn-secondary">View</Link>
                        {isOpen && <Link href={hasReadySquad ? `/competitions/${comp.id}` : '/build-squad'} className="btn-primary">{hasReadySquad ? 'Enter' : 'Build Squad'}</Link>}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {filteredComps.length === 0 && (
            <div className="card-glass p-12 text-center">
              <p className="text-[var(--color-text-secondary)] mb-4">No competitions found for this filter.</p>
              <button onClick={() => setActiveTab('all')} className="btn-secondary">View All Competitions</button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

'use client';

import { useState } from 'react';
import Link from 'next/link';
import { formatUSDC, formatTimeRemaining } from '@/lib/demo-fixtures';
import type { Competition, Coin } from '@/types';
import type { DraftSquadRecord } from '@backend/squad/data';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';

export default function CompetitionDetailClient({ competition, hasReadySquad, squadError, draftSquad, coins }: { competition: Competition; hasReadySquad: boolean; squadError: string | null; draftSquad: DraftSquadRecord | null; coins: Coin[]; }) {
  const [confirming, setConfirming] = useState(false);
  const isOpen = competition.status === 'registration_open';
  const isLive = competition.status === 'in_progress';
  const isUpcoming = competition.status === 'upcoming';

  const getStatusBadge = () => {
    switch (competition.status) {
      case 'registration_open': return <span className="badge-success">Open for Entry</span>;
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
              <svg className="h-9 w-9" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><circle cx="16" cy="16" r="14" stroke="currentColor" strokeWidth="2"/><path d="M16 8L22 14V22L16 28L10 22V14L16 8Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/><path d="M16 14V22" stroke="currentColor" strokeWidth="2"/><path d="M10 14L16 22" stroke="currentColor" strokeWidth="2"/><path d="M22 14L16 22" stroke="currentColor" strokeWidth="2"/></svg>
              <span className="font-bold text-xl tracking-tight">Crypto Fantasy League</span>
            </Link>
            <nav className="hidden md:flex items-center gap-6">
              <Link href="/dashboard" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Dashboard</Link>
              <Link href="/competitions" className="text-sm font-medium text-[var(--color-text-primary)] font-semibold">Competitions</Link>
              <Link href="/build-squad" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Build Squad</Link>
            </nav>
            <div className="flex items-center gap-3"><ThemeToggleCompact /><AccountNav /></div>
          </div>
        </div>
      </header>

      <main className="pt-8 pb-16">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          <Link href="/competitions" className="inline-flex items-center gap-2 text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] mb-6">
            <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            Back to Competitions
          </Link>

          <div className="card-glass p-6 sm:p-8 mb-6">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-6">
              <div>
                <div className="flex items-center gap-3 mb-2"><span className="text-xs font-medium text-[var(--color-text-tertiary)] uppercase tracking-wide">{competition.frequency}</span>{getStatusBadge()}</div>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--color-text-primary)]">{competition.name}</h1>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 mb-8">
              <div><div className="text-xs text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">Entry Fee</div><div className="text-2xl font-bold font-mono text-[var(--color-text-primary)]">{formatUSDC(competition.entryFee)} <span className="text-sm font-normal text-[var(--color-text-tertiary)]">USDC</span></div></div>
              <div><div className="text-xs text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">Prize Pool</div><div className="text-2xl font-bold font-mono text-[var(--color-positive)]">{formatUSDC(competition.prizePool)} <span className="text-sm font-normal text-[var(--color-text-tertiary)]">USDC</span></div></div>
              <div><div className="text-xs text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">Participants</div><div className="text-2xl font-bold font-mono text-[var(--color-text-primary)]">{competition.currentParticipants ?? 0}{competition.maxParticipants && <span className="text-sm font-normal text-[var(--color-text-tertiary)]">/{competition.maxParticipants}</span>}</div></div>
              <div><div className="text-xs text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">{isOpen ? 'Closes In' : isLive ? 'Ends In' : isUpcoming ? 'Starts In' : 'Status'}</div><div className="text-2xl font-bold text-[var(--color-text-primary)]">{isOpen ? formatTimeRemaining(competition.registrationClosesAt) : isLive ? formatTimeRemaining(competition.competitionEndsAt) : isUpcoming ? formatTimeRemaining(competition.competitionStartsAt) : 'Ended'}</div></div>
            </div>

            <div className="border-t border-[var(--color-border)] pt-6">
              <h2 className="text-sm font-semibold text-[var(--color-text-primary)] mb-4">Competition Timeline</h2>
              <div className="grid sm:grid-cols-3 gap-4 text-sm">
                <div><div className="text-[var(--color-text-tertiary)] mb-1">Registration Closes</div><div className="text-[var(--color-text-primary)] font-medium">{competition.registrationClosesAt.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div></div>
                <div><div className="text-[var(--color-text-tertiary)] mb-1">Competition Starts</div><div className="text-[var(--color-text-primary)] font-medium">{competition.competitionStartsAt.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div></div>
                <div><div className="text-[var(--color-text-tertiary)] mb-1">Competition Ends</div><div className="text-[var(--color-text-primary)] font-medium">{competition.competitionEndsAt.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div></div>
              </div>
            </div>
          </div>

          <div className="card-glass p-6 sm:p-8">
            <h2 className="text-lg font-semibold text-[var(--color-text-primary)] mb-4">Your Entry</h2>
            {squadError && <p className="text-sm text-[var(--color-warning)] mb-4">{squadError}</p>}
            {hasReadySquad && draftSquad ? (
              <div>
                <div className="flex items-center gap-2 mb-4"><div className="w-2 h-2 rounded-full bg-[var(--color-positive)]" /><span className="text-sm text-[var(--color-positive)] font-medium">Saved draft squad ready</span></div>
                <div className="grid grid-cols-5 gap-2 mb-4">
                  {draftSquad.coins.map((pick) => {
                    const coin = coins.find(c => c.id === pick.coinId);
                    return (
                      <div key={pick.coinId} className="p-3 rounded-lg text-center bg-[var(--color-bg-secondary)]">
                        <div className="text-[10px] text-[var(--color-text-tertiary)] uppercase mb-1">{pick.category}</div>
                        <div className="font-semibold text-sm text-[var(--color-text-primary)]">{coin?.symbol ?? 'Unknown'}</div>
                        {pick.isCaptain && <div className="text-[9px] text-[var(--color-warning)] mt-0.5">Captain</div>}
                      </div>
                    );
                  })}
                </div>
                <p className="text-sm text-[var(--color-text-secondary)] mb-4">Total FP: <span className="font-mono font-medium text-[var(--color-text-primary)]">{draftSquad.totalFP}</span> / 700</p>

                {isOpen && !confirming && (
                  <button onClick={() => setConfirming(true)} className="btn-primary w-full sm:w-auto">Enter Competition — {formatUSDC(competition.entryFee)} USDC</button>
                )}
                {isOpen && confirming && (
                  <div className="p-4 rounded-xl bg-[var(--color-bg-secondary)] border border-[var(--color-border)]">
                    <p className="text-sm text-[var(--color-text-secondary)] mb-4">Entry confirmation/payment is not wired in this milestone. No funds will be moved and no on-chain entry will be submitted.</p>
                    <div className="flex gap-3">
                      <button onClick={() => setConfirming(false)} className="btn-secondary">Close</button>
                      <Link href="/build-squad" className="btn-outline">Review Squad</Link>
                    </div>
                  </div>
                )}
                {isLive && <div className="p-4 rounded-xl bg-[var(--color-warning-bg)] border border-[var(--color-warning)]"><p className="text-sm text-[var(--color-warning)] font-medium">This competition is live. Scoring/settlement wiring is outside this milestone.</p></div>}
                {isUpcoming && <div className="p-4 rounded-xl bg-[var(--color-accent-muted)] border border-[var(--color-accent)]"><p className="text-sm text-[var(--color-accent)] font-medium">Registration opens soon.</p></div>}
              </div>
            ) : (
              <div className="text-center py-6">
                <p className="text-[var(--color-text-secondary)] mb-4">You need a saved draft squad before entering.</p>
                <Link href="/build-squad" className="btn-primary">Build Squad</Link>
              </div>
            )}
          </div>

          <p className="text-xs text-[var(--color-text-muted)] mt-6 text-center">Demo competition data. Real entry/payment/scoring/settlement remains unimplemented in this milestone.</p>
        </div>
      </main>
    </div>
  );
}

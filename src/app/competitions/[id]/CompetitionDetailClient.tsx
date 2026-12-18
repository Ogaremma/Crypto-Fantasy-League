'use client';

import { useState } from 'react';
import { useFormState, useFormStatus } from 'react-dom';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { formatUSDC, formatTimeRemaining, formatUtcTimestamp } from '@/lib/formatters';
import {
  confirmPendingAuthorizationOnce,
  signBroadcastAndPollParticipantTx,
  type ParticipantTxLifecycleStatus,
} from '@/lib/participant-wallet-client';
import type {
  CompetitionRow,
  CompetitionEntryRow,
  VerifiedAdminContributionRow,
} from '@backend/competitions/data';
import type { DraftSquadRecord } from '@backend/squad/data';
import type { Coin } from '@/types';
import type { LeaderboardLoadResult } from '@backend/leaderboard/data';
import { AppHeader } from '@/components/app-header';
import { joinCompetitionAction, leaveCompetitionAction, type JoinCompetitionState } from '../actions';

const initialJoinState: JoinCompetitionState = { status: 'idle' };

function SubmitButton({
  idleLabel,
  pendingLabel,
  className,
}: {
  idleLabel: string;
  pendingLabel: string;
  className: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className={`${className} ${pending ? 'cursor-not-allowed opacity-60' : ''}`}
    >
      {pending ? pendingLabel : idleLabel}
    </button>
  );
}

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
  adminContributions = [],
  paidEntryEnabled = false,
  participantTxEnabled = false,
  availableUsdcBaseUnitsStr = '0',
  activePasskeyId = null,
  walletAddress = null,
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
  adminContributions?: VerifiedAdminContributionRow[];
  paidEntryEnabled?: boolean;
  participantTxEnabled?: boolean;
  availableUsdcBaseUnitsStr?: string;
  activePasskeyId?: string | null;
  walletAddress?: string | null;
}) {
  const router = useRouter();
  const [joinState, joinAction] = useFormState(joinCompetitionAction, initialJoinState);
  const [leaveState, leaveAction] = useFormState(leaveCompetitionAction, initialJoinState);
  const [paidStepState, setPaidStepState] = useState<{
    status: ParticipantTxLifecycleStatus;
    step: 'idle' | 'reserve' | 'approve' | 'enter';
    message: string | null;
    txHash: string | null;
    authorizationId: string | null;
  }>({ status: 'idle', step: 'idle', message: null, txHash: null, authorizationId: null });
  const [stakeInputUsdc, setStakeInputUsdc] = useState('');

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
  const regClosesAtMs = new Date(competition.registration_closes_at).getTime();
  const canLeaveBeforeLock =
    Boolean(myEntry) &&
    isOpen &&
    Number.isFinite(regClosesAtMs) &&
    Date.now() < regClosesAtMs &&
    BigInt(competition.entry_fee || '0') === 0n;
  const entryFee = BigInt(competition.entry_fee || '0');
  const minStake = Number(competition.min_entry_stake ?? 0);
  const maxStake = Number(competition.max_entry_stake ?? 0);
  const hasFlexibleStake = maxStake > minStake && maxStake > 0;
  const availableUsdcBaseUnits = BigInt(availableUsdcBaseUnitsStr || '0');
  const minStakeBaseUnits = hasFlexibleStake ? BigInt(Math.round(minStake * 1_000_000)) : entryFee;
  const maxStakeBaseUnits = hasFlexibleStake ? BigInt(Math.round(maxStake * 1_000_000)) : entryFee;

  function parseDesiredStakeBaseUnits(): bigint | null {
    if (!hasFlexibleStake) return entryFee;
    const raw = stakeInputUsdc.trim() || String(minStake);
    const m = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(raw);
    if (!m) return null;
    return BigInt(m[1]) * 1_000_000n + BigInt((m[2] ?? '').padEnd(6, '0'));
  }

  const desiredStakeBaseUnits = parseDesiredStakeBaseUnits();
  const hasSufficientUsdc =
    desiredStakeBaseUnits !== null &&
    desiredStakeBaseUnits > 0n &&
    desiredStakeBaseUnits >= minStakeBaseUnits &&
    desiredStakeBaseUnits <= maxStakeBaseUnits &&
    availableUsdcBaseUnits >= desiredStakeBaseUnits;
  const canExecutePaidEntry =
    paidEntryEnabled &&
    participantTxEnabled &&
    Boolean(competition.escrow_competition_id) &&
    Boolean(walletAddress) &&
    Boolean(activePasskeyId);

  const runPaidEntryFlow = async (skipReserve: boolean) => {
    if (!activePasskeyId) {
      setPaidStepState({
        status: 'failed',
        step: 'idle',
        message: 'Register a passkey on /wallet before entering a paid competition.',
        txHash: null,
        authorizationId: null,
      });
      return;
    }
    try {
      if (!skipReserve) {
        if (!desiredStakeBaseUnits || !hasSufficientUsdc) {
          setPaidStepState({
            status: 'failed',
            step: 'reserve',
            message: `Insufficient confirmed USDC. Available: ${formatUSDC(availableUsdcBaseUnits)} USDC.`,
            txHash: null,
            authorizationId: null,
          });
          return;
        }
        setPaidStepState({
          status: 'pending',
          step: 'reserve',
          message: 'Reserving stake and locking 5-tier squad snapshot...',
          txHash: null,
          authorizationId: null,
        });
        const res = await fetch(`/api/competitions/${encodeURIComponent(competition.id)}/paid-entry`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ stakeBaseUnits: desiredStakeBaseUnits.toString() }),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.ok) {
          throw new Error(json?.error || 'Unable to reserve paid competition entry.');
        }
      }

      const approveRes = await signBroadcastAndPollParticipantTx({
        passkeyId: activePasskeyId,
        operation: { kind: 'approveEntry', competitionId: competition.id },
        onUpdate: (u) =>
          setPaidStepState((prev) => ({
            status: u.status,
            step: 'approve',
            message: `Step 1/2 (Approve USDC): ${u.message}`,
            txHash: u.txHash ?? prev.txHash,
            authorizationId: prev.authorizationId,
          })),
      });
      if (approveRes.status !== 'confirmed') {
        setPaidStepState({
          status: 'pending',
          step: 'approve',
          txHash: approveRes.txHash,
          authorizationId: approveRes.authorizationId,
          message: `USDC approval still pending (${approveRes.confirmations}/${approveRes.required} confirmations). Refresh status before continuing.`,
        });
        return;
      }

      const enterRes = await signBroadcastAndPollParticipantTx({
        passkeyId: activePasskeyId,
        operation: { kind: 'enter', competitionId: competition.id },
        onUpdate: (u) =>
          setPaidStepState((prev) => ({
            status: u.status,
            step: 'enter',
            message: `Step 2/2 (Enter Escrow): ${u.message}`,
            txHash: u.txHash ?? prev.txHash,
            authorizationId: prev.authorizationId,
          })),
      });
      setPaidStepState({
        status: enterRes.status,
        step: 'enter',
        txHash: enterRes.txHash,
        authorizationId: enterRes.authorizationId,
        message:
          enterRes.status === 'confirmed'
            ? `Entry confirmed on Base Sepolia (${enterRes.confirmations}/${enterRes.required} confirmations).`
            : `Escrow entry broadcasted; waiting for finality (${enterRes.confirmations}/${enterRes.required} confirmations).`,
      });
      router.refresh();
    } catch (err) {
      setPaidStepState((prev) => ({
        status: 'failed',
        step: prev.step,
        txHash: prev.txHash,
        authorizationId: prev.authorizationId,
        message: err instanceof Error ? err.message : 'Paid competition entry failed.',
      }));
    }
  };

  const handleRecheckPaidEntry = async () => {
    if (!paidStepState.authorizationId) return;
    setPaidStepState((prev) => ({ ...prev, status: 'pending', message: 'Checking Base Sepolia confirmations...' }));
    try {
      const res = await confirmPendingAuthorizationOnce(paidStepState.authorizationId);
      setPaidStepState((prev) => ({
        ...prev,
        status: res.status,
        txHash: res.txHash,
        message:
          res.status === 'confirmed'
            ? `Confirmed (${res.confirmations}/${res.required} confirmations).`
            : `Pending (${res.confirmations}/${res.required} confirmations).`,
      }));
      if (res.status === 'confirmed') router.refresh();
    } catch (err) {
      setPaidStepState((prev) => ({
        ...prev,
        status: 'failed',
        message: err instanceof Error ? err.message : 'Confirmation check failed.',
      }));
    }
  };
  const verifiedAdminBaseUnits = adminContributions
    .filter((c) => c.verification_status === 'verified_onchain')
    .reduce((sum, c) => sum + BigInt(c.amount_base_units || '0'), 0n);
  const storedPrizePoolBaseUnits = BigInt(competition.prize_pool || '0');
  const computedNetPrizePoolBaseUnits =
    storedPrizePoolBaseUnits > 0n
      ? storedPrizePoolBaseUnits
      : verifiedAdminBaseUnits > 0n
        ? (verifiedAdminBaseUnits * 9500n) / 10000n
        : 0n;
  const myEntryCoins = (myEntry?.squad?.coins ?? []) as Array<{ coinId: string; symbol: string; category: string; tier?: number | null; isCaptain: boolean; role?: 'starter' | 'substitute'; fpPriceSnapshot: number }>;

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
              <div>
                <div className="mb-1 text-[11px] uppercase tracking-wide text-[var(--color-text-tertiary)] sm:text-xs">Entry Fee</div>
                <div className="stat-value text-[var(--color-text-primary)]">
                  {hasFlexibleStake ? (
                    <>
                      {minStake}–{maxStake} <span className="text-xs font-normal text-[var(--color-text-tertiary)] sm:text-sm">USDC (Flex)</span>
                    </>
                  ) : entryFee === 0n ? (
                    'Free'
                  ) : (
                    <>
                      {formatUSDC(entryFee)} <span className="text-xs font-normal text-[var(--color-text-tertiary)] sm:text-sm">USDC</span>
                    </>
                  )}
                </div>
              </div>
              <div><div className="mb-1 text-[11px] uppercase tracking-wide text-[var(--color-text-tertiary)] sm:text-xs">Participants</div><div className="stat-value text-[var(--color-text-primary)]">{competition.current_participants}{competition.max_participants && <span className="text-xs font-normal text-[var(--color-text-tertiary)] sm:text-sm">/{competition.max_participants}</span>}</div></div>
              <div><div className="mb-1 text-[11px] uppercase tracking-wide text-[var(--color-text-tertiary)] sm:text-xs">{isOpen ? 'Closes In' : isLive ? 'Ends In' : isUpcoming ? 'Starts In' : 'Status'}</div><div className="text-lg font-bold capitalize leading-snug text-[var(--color-text-primary)] sm:text-2xl">{isOpen ? formatTimeRemaining(new Date(competition.registration_closes_at)) : isLive ? formatTimeRemaining(new Date(competition.competition_ends_at)) : isUpcoming ? formatTimeRemaining(new Date(competition.competition_starts_at)) : competition.status.replaceAll('_', ' ')}</div></div>
              <div className="col-span-2 sm:col-span-1">
                <div className="mb-1 text-[11px] uppercase tracking-wide text-[var(--color-text-tertiary)] sm:text-xs">Net Prize Pool (95%)</div>
                {computedNetPrizePoolBaseUnits > 0n ? (
                  <div>
                    <div className="stat-value text-[var(--color-positive)]">
                      {formatUSDC(computedNetPrizePoolBaseUnits)}{' '}
                      <span className="text-xs font-normal text-[var(--color-text-tertiary)] sm:text-sm">USDC</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--color-text-tertiary)]">
                      5% fee on combined gross · 100% refund on cancel
                    </div>
                  </div>
                ) : (
                  <div className="text-sm font-semibold leading-snug text-[var(--color-text-secondary)] sm:text-base">
                    Unfunded · Free play
                  </div>
                )}
              </div>
            </div>

            <div className="border-t border-[var(--color-border)] pt-5 sm:pt-6">
              <h2 className="mb-3.5 text-sm font-semibold leading-snug text-[var(--color-text-primary)] sm:mb-4">Competition Timeline (UTC)</h2>
              <div className="grid gap-3.5 text-sm sm:grid-cols-2 sm:gap-4 lg:grid-cols-4">
                <div><div className="mb-0.5 text-xs text-[var(--color-text-tertiary)] sm:mb-1 sm:text-sm">Registration Opens</div><div className="font-medium text-[var(--color-text-primary)]">{formatUtcTimestamp(competition.registration_opens_at)}</div></div>
                <div><div className="mb-0.5 text-xs text-[var(--color-text-tertiary)] sm:mb-1 sm:text-sm">Registration Closes</div><div className="font-medium text-[var(--color-text-primary)]">{formatUtcTimestamp(competition.registration_closes_at)}</div></div>
                <div><div className="mb-0.5 text-xs text-[var(--color-text-tertiary)] sm:mb-1 sm:text-sm">Competition Starts</div><div className="font-medium text-[var(--color-text-primary)]">{formatUtcTimestamp(competition.competition_starts_at)}</div></div>
                <div><div className="mb-0.5 text-xs text-[var(--color-text-tertiary)] sm:mb-1 sm:text-sm">Competition Ends</div><div className="font-medium text-[var(--color-text-primary)]">{formatUtcTimestamp(competition.competition_ends_at)}</div></div>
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
                        <div className="mb-1 text-[10px] uppercase text-[var(--color-text-tertiary)]">
                          {pick.tier ? `Tier ${pick.tier}` : pick.category}
                        </div>
                        <div className="truncate text-sm font-semibold text-[var(--color-text-primary)]">{pick.symbol}</div>
                        <div className="mt-1 text-[10px] text-[var(--color-text-tertiary)]">{pick.fpPriceSnapshot} pts</div>
                        {pick.isCaptain && <div className="mt-0.5 text-[10px] font-medium text-[var(--color-warning)]">Captain 2×</div>}
                        {pick.role === 'substitute' && <div className="mt-0.5 text-[10px] font-medium text-[var(--color-text-tertiary)]">Reserve</div>}
                      </div>
                    ))}
                  </div>
                  {myEntry.status === 'pending' && (
                    <div className="space-y-2 rounded-xl border border-[var(--color-warning)] bg-[var(--color-warning-bg)] p-3 text-xs leading-relaxed text-[var(--color-text-primary)]">
                      <div>
                        Pending entry: stake is reserved, but on-chain CompetitionEscrow confirmation (&ge;12 confirmations) is still required.
                      </div>
                      {isOpen && canExecutePaidEntry ? (
                        <button
                          type="button"
                          disabled={paidStepState.status === 'pending'}
                          onClick={() => runPaidEntryFlow(true)}
                          className="btn-primary btn-sm"
                        >
                          {paidStepState.status === 'pending' ? 'Processing...' : 'Complete Escrow Approval & Entry (Passkey)'}
                        </button>
                      ) : !paidEntryEnabled ? (
                        <div className="text-[var(--color-text-secondary)]">Paid USDC verification is not enabled on this environment.</div>
                      ) : null}
                    </div>
                  )}
                  {paidStepState.status !== 'idle' && paidStepState.message && myEntry && (
                    <div
                      className={`mt-3 rounded-xl border p-3 text-xs ${
                        paidStepState.status === 'confirmed'
                          ? 'border-[var(--color-positive)] text-[var(--color-positive)]'
                          : paidStepState.status === 'failed'
                            ? 'border-[var(--color-negative)] text-[var(--color-negative)]'
                            : 'border-[var(--color-warning)] text-[var(--color-warning)]'
                      }`}
                    >
                      <span className="font-semibold uppercase">Status: {paidStepState.status}</span> — {paidStepState.message}
                      {paidStepState.txHash ? (
                        <>
                          {' '}
                          <a
                            href={`https://sepolia.basescan.org/tx/${paidStepState.txHash}`}
                            target="_blank"
                            rel="noreferrer"
                            className="font-mono underline"
                          >
                            {paidStepState.txHash.slice(0, 10)}…
                          </a>
                        </>
                      ) : null}
                      {paidStepState.status === 'pending' && paidStepState.authorizationId ? (
                        <button type="button" onClick={handleRecheckPaidEntry} className="ml-3 underline">
                          Refresh Status
                        </button>
                      ) : null}
                    </div>
                  )}
                  {canLeaveBeforeLock && (
                    <form action={leaveAction} className="mt-4 space-y-2 border-t border-[var(--color-border)] pt-4">
                      <input type="hidden" name="competitionId" value={competition.id} />
                      <SubmitButton
                        idleLabel="Leave Competition (Before Registration Closes)"
                        pendingLabel="Leaving..."
                        className="btn-outline btn-sm text-[var(--color-negative)]"
                      />
                      {leaveState.status !== 'idle' && (
                        <p className={`text-xs ${leaveState.status === 'error' ? 'text-[var(--color-negative)]' : 'text-[var(--color-positive)]'}`}>
                          {leaveState.message}
                        </p>
                      )}
                    </form>
                  )}
                </div>
              ) : hasReadySquad && draftSquad ? (
                <div>
                  <div className="mb-4 flex items-center gap-2"><div className="h-2 w-2 shrink-0 rounded-full bg-[var(--color-positive)]" /><span className="text-sm font-medium text-[var(--color-positive)]">Five-tier team ready</span></div>
                  <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {draftSquad.coins.map((pick) => {
                      const coin = coins.find(c => c.id === pick.coinId);
                      const tier = coin?.tier ?? pick.tier;
                      return (
                        <div key={pick.coinId} className="min-w-0 rounded-lg bg-[var(--color-bg-secondary)] p-3 text-center">
                          <div className="mb-1 text-[10px] uppercase text-[var(--color-text-tertiary)]">
                            {tier ? `Tier ${tier}` : pick.category}
                          </div>
                          <div className="truncate text-sm font-semibold text-[var(--color-text-primary)]">{coin?.symbol ?? 'Unknown'}</div>
                          <div className="mt-1 text-[10px] text-[var(--color-text-tertiary)]">{coin?.fpPrice ?? pick.fpPriceSnapshot} pts</div>
                          {pick.isCaptain && <div className="mt-0.5 text-[10px] font-medium text-[var(--color-warning)]">Captain 2×</div>}
                        </div>
                      );
                    })}
                  </div>
                  <p className="mb-4 text-sm text-[var(--color-text-secondary)]">Total salary: <span className="font-mono font-medium text-[var(--color-text-primary)]">{draftSquad.totalFP} / 500</span></p>
                  {!authenticated && <p className="mb-3 text-sm text-[var(--color-text-secondary)]">Sign in to join this competition.</p>}
                  {isOpen && entryFee > 0n && (
                    !paidEntryEnabled || !participantTxEnabled ? (
                      <div className="rounded-xl border border-[var(--color-warning)] bg-[var(--color-warning-bg)] p-4 text-sm leading-relaxed">
                        Paid USDC entry is not enabled yet. No payment will be taken and no paid entry can be confirmed.
                      </div>
                    ) : !competition.escrow_competition_id ? (
                      <div className="rounded-xl border border-[var(--color-warning)] bg-[var(--color-warning-bg)] p-4 text-sm leading-relaxed">
                        This competition is not linked to CompetitionEscrow on Base Sepolia yet.
                      </div>
                    ) : !walletAddress || !activePasskeyId ? (
                      <div className="rounded-xl border border-[var(--color-warning)] bg-[var(--color-warning-bg)] p-4 text-sm leading-relaxed">
                        <p>
                          {!walletAddress
                            ? 'Provision your Base Sepolia in-app wallet first.'
                            : 'Register a Turnkey passkey on your wallet before entering a paid competition.'}
                        </p>
                        <Link href="/wallet" className="btn-outline btn-sm mt-2 inline-flex">
                          Go to Wallet Setup
                        </Link>
                      </div>
                    ) : (
                      <div className="space-y-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-4 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[var(--color-text-secondary)]">Confirmed Available USDC</span>
                          <span className="font-mono font-semibold text-[var(--color-text-primary)]">
                            {formatUSDC(availableUsdcBaseUnits)} USDC
                          </span>
                        </div>
                        {hasFlexibleStake ? (
                          <div className="space-y-1">
                            <label className="block text-[var(--color-text-secondary)]">
                              Stake Amount ({minStake}–{maxStake} USDC)
                            </label>
                            <input
                              value={stakeInputUsdc}
                              onChange={(e) => setStakeInputUsdc(e.target.value)}
                              placeholder={String(minStake)}
                              inputMode="decimal"
                              className="input w-full text-xs font-mono"
                              disabled={paidStepState.status === 'pending'}
                            />
                          </div>
                        ) : null}
                        {!hasSufficientUsdc ? (
                          <div className="text-[var(--color-negative)]">
                            Insufficient confirmed USDC ({formatUSDC(availableUsdcBaseUnits)} available; need{' '}
                            {formatUSDC(desiredStakeBaseUnits ?? minStakeBaseUnits)} USDC).{' '}
                            <Link href="/wallet" className="underline">
                              Deposit USDC on Wallet
                            </Link>
                          </div>
                        ) : null}
                        <button
                          type="button"
                          disabled={!hasSufficientUsdc || paidStepState.status === 'pending'}
                          onClick={() => runPaidEntryFlow(false)}
                          className="btn-primary w-full disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                        >
                          {paidStepState.status === 'pending'
                            ? 'Processing...'
                            : `Enter Paid Competition (${formatUSDC(desiredStakeBaseUnits ?? entryFee)} USDC)`}
                        </button>
                        {paidStepState.status !== 'idle' && paidStepState.message ? (
                          <div
                            className={`rounded-lg border p-2.5 ${
                              paidStepState.status === 'confirmed'
                                ? 'border-[var(--color-positive)] text-[var(--color-positive)]'
                                : paidStepState.status === 'failed'
                                  ? 'border-[var(--color-negative)] text-[var(--color-negative)]'
                                  : 'border-[var(--color-warning)] text-[var(--color-warning)]'
                            }`}
                          >
                            <span className="font-semibold uppercase">Status: {paidStepState.status}</span> — {paidStepState.message}
                            {paidStepState.txHash ? (
                              <>
                                {' '}
                                <a
                                  href={`https://sepolia.basescan.org/tx/${paidStepState.txHash}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="font-mono underline"
                                >
                                  {paidStepState.txHash.slice(0, 10)}…
                                </a>
                              </>
                            ) : null}
                            {paidStepState.status === 'pending' && paidStepState.authorizationId ? (
                              <button type="button" onClick={handleRecheckPaidEntry} className="ml-3 underline">
                                Refresh Status
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    )
                  )}
                  {isOpen && entryFee === 0n && (
                    <form action={joinAction} className="space-y-3">
                      <input type="hidden" name="competitionId" value={competition.id} />
                      <SubmitButton
                        idleLabel="Join Free Competition (Locks Team Snapshot)"
                        pendingLabel="Joining & locking team..."
                        className="btn-primary w-full sm:w-auto"
                      />
                      {joinState.status !== 'idle' && <p className={`text-sm leading-relaxed ${joinState.status === 'error' ? 'text-[var(--color-negative)]' : 'text-[var(--color-positive)]'}`}>{joinState.message}</p>}
                    </form>
                  )}
                  {!isOpen && <p className="text-sm text-[var(--color-text-secondary)]">Registration is not open.</p>}
                </div>
              ) : !authenticated ? (
                <div className="py-6 text-center">
                  <p className="mb-2 text-sm leading-relaxed text-[var(--color-text-secondary)]">
                    Public competition details are browsable without an account. Log in or create a free account to save a squad and join.
                  </p>
                  <p className="mb-4 text-xs leading-relaxed text-[var(--color-text-tertiary)]">
                    You can also preview the squad builder as a guest; nothing is saved.
                  </p>
                  <div className="flex flex-col justify-center gap-2 sm:flex-row">
                    <Link href={`/build-squad?competitionId=${encodeURIComponent(competition.id)}`} className="btn-primary w-full sm:w-auto">Build Squad &amp; Join</Link>
                    <Link href={`/login?next=${encodeURIComponent(`/competitions/${competition.id}`)}`} className="btn-outline w-full sm:w-auto">Log in</Link>
                    <Link href={`/signup?next=${encodeURIComponent(`/competitions/${competition.id}`)}`} className="btn-secondary w-full sm:w-auto">Create free account</Link>
                  </div>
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

          {adminContributions.length > 0 && (
            <div className="card-glass mt-5 p-4 sm:mt-6 sm:p-8">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-semibold text-[var(--color-text-primary)]">Verified Admin Prize Funding (Base Sepolia)</h2>
                <span className="badge-success">{adminContributions.length} Verified On-Chain</span>
              </div>
              <p className="mb-4 text-xs text-[var(--color-text-secondary)]">
                All admin prize contributions are verified on Base Sepolia (chainId 84532, &ge;12 confirmations). The 5% platform fee applies to total gross funding (entries + admin funding); 95% goes to winners and 100% is refundable on cancellation.
              </p>
              <div className="space-y-2">
                {adminContributions.map((c) => (
                  <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] px-3 py-2 text-xs">
                    <div>
                      <span className="font-mono font-semibold text-[var(--color-positive)]">
                        {formatUSDC(BigInt(c.amount_base_units))} USDC
                      </span>{' '}
                      <span className="text-[var(--color-text-tertiary)]">
                        from {c.admin_wallet_address.slice(0, 8)}…{c.admin_wallet_address.slice(-6)} · {c.confirmations} confs
                      </span>
                    </div>
                    <a
                      href={`https://sepolia.basescan.org/tx/${c.tx_hash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono text-[var(--color-accent)] hover:underline"
                    >
                      {c.tx_hash.slice(0, 10)}…{c.tx_hash.slice(-6)} ↗
                    </a>
                  </div>
                ))}
              </div>
            </div>
          )}

          <p className="mt-6 text-center text-xs leading-relaxed text-[var(--color-text-muted)]">
            Base Sepolia testnet (chainId 84532). Platform fee: 5% of combined gross funding (95% prize pool; 0% deposit fee; 100% refund on cancellation).
          </p>
        </div>
      </main>
    </div>
  );
}

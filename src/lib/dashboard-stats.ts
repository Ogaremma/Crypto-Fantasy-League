/**
 * Pure, user-scoped dashboard metric computation.
 *
 * Strict data honesty rules:
 * - Never fabricate USDC balances or treat FP as USDC.
 * - Never count unsettled, estimated, or ongoing rewards as Total Winnings.
 * - Never count ongoing competitions as Competitions Won.
 * - Strictly scope user metrics to `authenticatedUserId` (defense-in-depth).
 * - Open competitions must satisfy status === 'registration_open' AND be within
 *   the [registrationOpensAt, registrationClosesAt] window.
 */

export interface DashboardWalletInput {
  userId: string;
  address: string | null;
  status: 'not_configured' | 'pending' | 'ready' | 'failed' | 'disabled' | string;
  /** Only populated when an actual verified on-chain USDC balance source exists. */
  verifiedOnChainUsdcBaseUnits?: bigint | null;
}

export interface DashboardEntryInput {
  id: string;
  userId: string;
  competitionId: string;
  status: 'pending' | 'confirmed' | 'failed' | 'refunded' | string;
  finalRank: number | null;
  competitionStatus: string;
}

export interface DashboardPayoutInput {
  id: string;
  userId: string;
  competitionId: string;
  amountUsdcBaseUnits: bigint;
  competitionStatus: string;
  isSettled: boolean;
  verifiedOnChain: boolean;
}

export interface DashboardCompetitionInput {
  id: string;
  name: string;
  frequency: 'daily' | 'weekly' | string;
  status: string;
  entryFee: string; // USDC base units
  maxParticipants: number;
  currentParticipants: number;
  registrationOpensAt: string;
  registrationClosesAt: string;
  competitionStartsAt: string;
  competitionEndsAt: string;
  isPublished: boolean;
}

export interface DashboardMetrics {
  usdcBalanceDisplay: string;
  usdcBalanceSubtext: string | null;
  walletConnected: boolean;
  totalWinningsUsdcBaseUnits: bigint;
  totalWinningsDisplay: string;
  competitionsEntered: number;
  competitionsWon: number;
  openCompetitions: DashboardCompetitionInput[];
  liveCompetitions: DashboardCompetitionInput[];
  featuredCompetitions: DashboardCompetitionInput[];
}

export function formatUsdcBaseUnits(amount: bigint, decimals = 6): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const divisor = 10n ** BigInt(decimals);
  const whole = abs / divisor;
  const fraction = abs % divisor;
  const prefix = negative ? '-' : '';
  if (fraction === 0n) return `${prefix}${whole.toString()} USDC`;
  const fractionStr = fraction.toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${prefix}${whole.toString()}.${fractionStr} USDC`;
}

export function isCompetitionCurrentlyOpen(
  comp: Pick<
    DashboardCompetitionInput,
    'status' | 'isPublished' | 'registrationOpensAt' | 'registrationClosesAt'
  >,
  nowMs: number = Date.now()
): boolean {
  if (!comp.isPublished) return false;
  if (comp.status !== 'registration_open') return false;
  const opensMs = Date.parse(comp.registrationOpensAt);
  const closesMs = Date.parse(comp.registrationClosesAt);
  if (!Number.isFinite(opensMs) || !Number.isFinite(closesMs)) return false;
  return nowMs >= opensMs && nowMs <= closesMs;
}

export function isCompetitionCurrentlyLive(
  comp: Pick<DashboardCompetitionInput, 'status' | 'isPublished'>
): boolean {
  return comp.isPublished && comp.status === 'in_progress';
}

export function computeDashboardMetrics(input: {
  authenticatedUserId: string;
  wallet: DashboardWalletInput | null;
  entries: readonly DashboardEntryInput[];
  payouts?: readonly DashboardPayoutInput[];
  competitions: readonly DashboardCompetitionInput[];
  nowMs?: number;
}): DashboardMetrics {
  const nowMs = input.nowMs ?? Date.now();
  const uid = input.authenticatedUserId;

  // 1) USDC Balance — strictly scoped to authenticated user, never fabricated
  const ownWallet = input.wallet && input.wallet.userId === uid ? input.wallet : null;
  const walletConnected = Boolean(
    ownWallet && ownWallet.status === 'ready' && ownWallet.address && ownWallet.address.trim().length > 0
  );

  let usdcBalanceDisplay: string;
  let usdcBalanceSubtext: string | null = null;
  if (!walletConnected) {
    usdcBalanceDisplay = 'Wallet not connected';
    usdcBalanceSubtext = 'Connect a wallet to view USDC';
  } else if (
    ownWallet?.verifiedOnChainUsdcBaseUnits !== null &&
    ownWallet?.verifiedOnChainUsdcBaseUnits !== undefined
  ) {
    usdcBalanceDisplay = formatUsdcBaseUnits(ownWallet.verifiedOnChainUsdcBaseUnits);
    usdcBalanceSubtext = 'Verified on-chain balance';
  } else {
    usdcBalanceDisplay = 'Unavailable';
    usdcBalanceSubtext = 'On-chain USDC balance sync not enabled';
  }

  // 2) Total Winnings — ONLY settled, verified on-chain payouts belonging to authenticated user
  let totalWinningsUsdcBaseUnits = 0n;
  for (const payout of input.payouts ?? []) {
    if (payout.userId !== uid) continue;
    if (payout.competitionStatus !== 'settled') continue;
    if (!payout.isSettled || !payout.verifiedOnChain) continue;
    if (payout.amountUsdcBaseUnits > 0n) {
      totalWinningsUsdcBaseUnits += payout.amountUsdcBaseUnits;
    }
  }

  // 3) Competitions Entered & Won — strictly scoped to authenticated user's confirmed entries
  const enteredCompetitionIds = new Set<string>();
  const wonCompetitionIds = new Set<string>();
  for (const entry of input.entries) {
    if (entry.userId !== uid) continue;
    if (entry.status !== 'confirmed') continue;
    enteredCompetitionIds.add(entry.competitionId);

    const isFinalizedCompetition =
      entry.competitionStatus === 'completed' || entry.competitionStatus === 'settled';
    if (isFinalizedCompetition && entry.finalRank === 1) {
      wonCompetitionIds.add(entry.competitionId);
    }
  }

  // 4) Public Competitions — filter open, live, and featured lists
  const visibleCompetitions = input.competitions.filter(
    (c) => c.isPublished && c.status !== 'cancelled' && c.status !== 'paused'
  );
  const openCompetitions = visibleCompetitions.filter((c) => isCompetitionCurrentlyOpen(c, nowMs));
  const liveCompetitions = visibleCompetitions.filter((c) => isCompetitionCurrentlyLive(c));

  const seenIds = new Set<string>();
  const featuredCompetitions: DashboardCompetitionInput[] = [];
  for (const list of [
    openCompetitions,
    liveCompetitions,
    visibleCompetitions.filter((c) => c.status === 'upcoming'),
  ]) {
    for (const c of list) {
      if (seenIds.has(c.id)) continue;
      seenIds.add(c.id);
      featuredCompetitions.push(c);
      if (featuredCompetitions.length >= 4) break;
    }
    if (featuredCompetitions.length >= 4) break;
  }

  return {
    usdcBalanceDisplay,
    usdcBalanceSubtext,
    walletConnected,
    totalWinningsUsdcBaseUnits,
    totalWinningsDisplay: formatUsdcBaseUnits(totalWinningsUsdcBaseUnits),
    competitionsEntered: enteredCompetitionIds.size,
    competitionsWon: wonCompetitionIds.size,
    openCompetitions,
    liveCompetitions,
    featuredCompetitions,
  };
}

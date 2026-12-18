import Link from 'next/link';
import { redirect } from 'next/navigation';
import { isSupabaseConfigured } from '@/lib/config';
import { loadDashboardDataForCurrentUser } from '@backend/dashboard/data';
import { isFiveTierDraftReady } from '@backend/squad/data';
import { formatUsdcBaseUnits } from '@/lib/dashboard-stats';
import { formatCompetitionStatus } from '@/lib/competitions/lifecycle';
import { TEAM_BUDGET, TEAM_SIZE, TIERS } from '@/lib/tiers';
import { AppHeader } from '@/components/app-header';
import { MarketPulse, type PulseAsset } from '@/components/market-pulse';
import { markAllNotificationsReadAction, markNotificationReadAction } from './actions';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

function formatTimeRemaining(isoDate: string | null): string {
  if (!isoDate) return '—';
  const targetMs = Date.parse(isoDate);
  if (!Number.isFinite(targetMs)) return '—';
  const diff = targetMs - Date.now();
  if (diff <= 0) return 'Closed';
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export default async function DashboardPage() {
  if (!isSupabaseConfigured()) {
    return (
      <Shell>
        <div className="card-glass border-[var(--color-negative)] p-6 text-[var(--color-negative)]">
          Supabase is not configured. Real dashboard data is unavailable.
        </div>
      </Shell>
    );
  }

  const data = await loadDashboardDataForCurrentUser();
  if (!data.userId || !data.metrics) {
    redirect('/login?next=/dashboard');
  }

  const {
    squad: result,
    pointsWallet,
    custodialUsdc,
    metrics,
    joinedCompetitions,
    rankSummary,
    squadPerformance,
    marketPulse,
    notifications,
    unreadNotificationsCount,
    dataErrors,
  } = data;

  const draft = result.draftSquad;
  const budgetCap = TEAM_BUDGET;
  const coinById = new Map(result.coins.map((c) => [c.id, c]));
  const squadComplete = isFiveTierDraftReady(draft, result.coins);
  const needsFiveTierRebuild = Boolean(draft) && !squadComplete && !result.schemaMissing;
  const squadFP = draft?.totalFP ?? 0;
  const remainingFP = budgetCap - squadFP;
  const isNewUser = !draft && joinedCompetitions.length === 0 && rankSummary.scoredCompetitionsCount === 0;

  const reservedUsdc =
    custodialUsdc && custodialUsdc.schemaAvailable
      ? custodialUsdc.reservedBaseUnits
      : 0n;

  const pulseInitialAssets: PulseAsset[] = marketPulse.assets.map((a) => ({
    providerAssetId: a.providerAssetId,
    symbol: a.symbol,
    name: a.name,
    currentPriceUsd: a.currentPriceUsd,
    marketCapUsd: a.marketCapUsd,
    volume24hUsd: a.volume24hUsd,
    change24hPct: a.change24hPct,
    fpPrice: a.fpPrice,
    tier: a.tier,
    eligibility: { eligible: a.eligibility.eligible },
  }));

  const pickByTier = new Map<number, NonNullable<typeof draft>['coins'][number]>();
  for (const pick of draft?.coins ?? []) {
    const liveTier = coinById.get(pick.coinId)?.tier ?? pick.tier;
    if (liveTier != null && !pickByTier.has(liveTier)) {
      pickByTier.set(liveTier, pick);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader active="dashboard" />

      <main className="py-6 sm:pt-8 sm:pb-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h1 className="page-title mb-1">Welcome back</h1>
              <p className="break-all text-sm text-[var(--color-text-secondary)]">{data.userEmail}</p>
              {result.mode === 'test' && (
                <p className="mt-2 text-xs leading-relaxed text-[var(--color-warning)]">
                  Development test catalogue is active (dev-only tier salaries).
                </p>
              )}
              {result.error && (
                <p className="mt-2 text-xs leading-relaxed text-[var(--color-negative)]">{result.error}</p>
              )}
              {pointsWallet.error && (
                <p className="mt-2 text-xs leading-relaxed text-[var(--color-warning)]">
                  Points wallet: {pointsWallet.error}
                </p>
              )}
              {dataErrors.length > 0 && (
                <p className="mt-2 text-xs leading-relaxed text-[var(--color-warning)]">
                  {dataErrors.join(' · ')}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2.5 sm:items-center sm:gap-3">
              <Link href="/build-squad" id="tour-build-squad" className="btn-primary flex-1 sm:flex-none">
                {draft ? 'Edit Team' : 'Build Team'}
              </Link>
              <Link href="/competitions" className="btn-outline flex-1 sm:flex-none">
                Browse Competitions
              </Link>
              <Link href="/wallet" className="btn-outline flex-1 sm:flex-none">
                Wallet
              </Link>
            </div>
          </div>

          {isNewUser && (
            <div className="card-glass mb-6 border-[var(--color-accent)]/40 bg-[var(--color-accent-muted)]/30 p-5 sm:mb-8">
              <h2 className="text-base font-semibold text-[var(--color-text-primary)]">Getting Started</h2>
              <p className="mt-1 text-sm text-[var(--color-text-secondary)]">
                Every team uses the same fixed <strong>{budgetCap}-point</strong> budget across five market-cap tiers. Follow these steps to enter your first contest:
              </p>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <Link href="/build-squad" className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-3.5 transition-colors hover:border-[var(--color-accent)]">
                  <div className="text-xs font-semibold uppercase text-[var(--color-accent)]">Step 1</div>
                  <div className="mt-1 text-sm font-semibold text-[var(--color-text-primary)]">Build your 5-tier team</div>
                  <div className="mt-0.5 text-xs text-[var(--color-text-tertiary)]">Pick 1 coin per tier within {budgetCap} points + 2× Captain</div>
                </Link>
                <Link href="/competitions" className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-3.5 transition-colors hover:border-[var(--color-accent)]">
                  <div className="text-xs font-semibold uppercase text-[var(--color-accent)]">Step 2</div>
                  <div className="mt-1 text-sm font-semibold text-[var(--color-text-primary)]">Join an open competition</div>
                  <div className="mt-0.5 text-xs text-[var(--color-text-tertiary)]">Lock your team snapshot before registration closes</div>
                </Link>
                <Link href="/wallet" className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-3.5 transition-colors hover:border-[var(--color-accent)]">
                  <div className="text-xs font-semibold uppercase text-[var(--color-accent)]">Step 3</div>
                  <div className="mt-1 text-sm font-semibold text-[var(--color-text-primary)]">Inspect your Base Sepolia wallet</div>
                  <div className="mt-0.5 text-xs text-[var(--color-text-tertiary)]">View deposit address, USDC ledger, and Performance Points</div>
                </Link>
              </div>
            </div>
          )}

          {/* Core Stats Row */}
          <div className="mb-6 grid grid-cols-2 gap-3 sm:mb-8 sm:gap-4 lg:grid-cols-6">
            <StatCard
              label="USDC Balance"
              value={metrics.usdcBalanceDisplay}
              subtext={
                reservedUsdc > 0n
                  ? `${formatUsdcBaseUnits(reservedUsdc)} reserved`
                  : metrics.usdcBalanceSubtext
              }
              muted={!metrics.walletConnected}
              href="/wallet"
            />
            <StatCard
              label="Current Rank"
              value={rankSummary.latestRank !== null ? `#${rankSummary.latestRank}` : 'Unranked'}
              subtext={
                rankSummary.rankDelta !== null
                  ? rankSummary.rankDelta > 0
                    ? `▲ Up ${rankSummary.rankDelta} vs prior`
                    : rankSummary.rankDelta < 0
                      ? `▼ Down ${Math.abs(rankSummary.rankDelta)} vs prior`
                      : 'No change vs prior'
                  : rankSummary.bestRank !== null
                    ? `Best: #${rankSummary.bestRank}`
                    : 'Enter & complete a contest'
              }
              positive={rankSummary.rankDelta !== null && rankSummary.rankDelta > 0}
              href="/leaderboard"
            />
            <StatCard
              label="Team 24h Move"
              value={
                squadPerformance.available && squadPerformance.weightedChange24hPct !== null
                  ? `${squadPerformance.weightedChange24hPct >= 0 ? '+' : ''}${squadPerformance.weightedChange24hPct.toFixed(2)}%`
                  : '—'
              }
              subtext={
                squadPerformance.available
                  ? `${squadPerformance.pricedCoinCount}/${squadPerformance.totalCoinCount} priced${squadPerformance.isStale ? ' (cached)' : ''}`
                  : draft
                    ? 'Live prices unavailable'
                    : 'No saved team yet'
              }
              positive={
                squadPerformance.available &&
                squadPerformance.weightedChange24hPct !== null &&
                squadPerformance.weightedChange24hPct > 0
              }
              href="/build-squad"
            />
            <StatCard
              label="Captain (2×)"
              value={
                squadPerformance.captainBoostedChange24hPct !== null
                  ? `${squadPerformance.captainBoostedChange24hPct >= 0 ? '+' : ''}${squadPerformance.captainBoostedChange24hPct.toFixed(2)}%`
                  : squadPerformance.captainSymbol ?? 'None'
              }
              subtext={
                squadPerformance.captainSymbol && squadPerformance.captainChange24hPct !== null
                  ? `${squadPerformance.captainSymbol} (${squadPerformance.captainChange24hPct >= 0 ? '+' : ''}${squadPerformance.captainChange24hPct.toFixed(1)}% × 2)`
                  : squadPerformance.captainSymbol
                    ? `${squadPerformance.captainSymbol} · 2× boost`
                    : 'Pick a captain'
              }
              positive={
                squadPerformance.captainBoostedChange24hPct !== null &&
                squadPerformance.captainBoostedChange24hPct > 0
              }
              href="/build-squad"
            />
            <StatCard
              label="Competitions"
              value={`${metrics.competitionsEntered} / ${metrics.competitionsWon}W`}
              subtext="Entered / Won"
              positive={metrics.competitionsWon > 0}
              href="/entries"
            />
            <StatCard
              label="Performance Points"
              value={pointsWallet.balance.toLocaleString()}
              subtext="Competition results"
              positive={pointsWallet.balance > 0}
              muted={!pointsWallet.configured || Boolean(pointsWallet.error)}
              href="/wallet"
            />
          </div>

          {/* Your Five-Tier Team + Live 24h Performance */}
          <div className="mb-6 sm:mb-8">
            <div className="mb-3.5 flex items-center justify-between gap-3 sm:mb-4">
              <h2 className="section-title">Your Five-Tier Team</h2>
              <Link href="/build-squad" className="btn-outline btn-sm shrink-0">
                {draft ? 'Edit Team' : 'Build Team'}
              </Link>
            </div>

            {needsFiveTierRebuild && (
              <div className="card-glass mb-4 border-[var(--color-warning)] bg-[var(--color-warning-bg)] p-4 text-sm text-[var(--color-warning)]">
                Your saved draft does not match the current five-tier rules (5 coins, one per tier, ≤ {budgetCap} points). Open the Team Builder to update it before entering a competition.
              </div>
            )}

            {draft ? (
              <div className="card-glass p-4 sm:p-6">
                <div className="mb-4 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-[var(--color-text-secondary)]">
                  <span>
                    <span className="font-medium text-[var(--color-text-primary)]">{pickByTier.size} / {TEAM_SIZE}</span> tiers filled
                  </span>
                  <span>•</span>
                  <span>
                    Captain:{' '}
                    <span className="font-medium text-[var(--color-text-primary)]">
                      {coinById.get(draft.captainCoinId ?? '')?.symbol ?? 'Set'}
                    </span>
                  </span>
                  {squadPerformance.available && squadPerformance.weightedChange24hPct !== null && (
                    <>
                      <span>•</span>
                      <span>
                        Weighted 24h (all 5 score, 2× C):{' '}
                        <strong
                          className={cn(
                            'font-mono',
                            squadPerformance.weightedChange24hPct >= 0
                              ? 'text-[var(--color-positive)]'
                              : 'text-[var(--color-negative)]'
                          )}
                        >
                          {squadPerformance.weightedChange24hPct >= 0 ? '+' : ''}
                          {squadPerformance.weightedChange24hPct.toFixed(2)}%
                        </strong>
                      </span>
                    </>
                  )}
                </div>

                <div className="mb-5 grid gap-3 sm:mb-6 sm:grid-cols-2 lg:grid-cols-5">
                  {TIERS.map((tierDef) => {
                    const pick = pickByTier.get(tierDef.tier);
                    const coin = pick ? coinById.get(pick.coinId) : undefined;
                    const livePerf = pick ? squadPerformance.byCoinId[pick.coinId] : undefined;
                    return (
                      <div
                        key={tierDef.tier}
                        className={cn(
                          'min-w-0 rounded-xl p-3.5 sm:p-4',
                          pick
                            ? 'bg-[var(--color-bg-secondary)]'
                            : 'border border-dashed border-[var(--color-border)] bg-[var(--color-bg-secondary)]/40'
                        )}
                      >
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <div className="text-[11px] font-medium uppercase tracking-wide text-[var(--color-text-tertiary)]">
                            Tier {tierDef.tier}
                          </div>
                          {pick?.isCaptain ? (
                            <div className="shrink-0 text-xs font-medium text-[var(--color-warning)]">Captain 2×</div>
                          ) : null}
                        </div>
                        {pick ? (
                          <>
                            <div className="truncate font-semibold text-[var(--color-text-primary)]">
                              {coin?.symbol ?? 'Unknown'}
                            </div>
                            <div className="truncate text-xs text-[var(--color-text-tertiary)]">
                              {coin?.name ?? pick.coinId}
                            </div>
                            <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-xs">
                              <span className="text-[var(--color-text-secondary)]">{coin?.fpPrice ?? pick.fpPriceSnapshot} pts</span>
                              {livePerf?.change24hPct !== null && livePerf?.change24hPct !== undefined ? (
                                <span
                                  className={
                                    livePerf.change24hPct >= 0
                                      ? 'text-[var(--color-positive)]'
                                      : 'text-[var(--color-negative)]'
                                  }
                                >
                                  {livePerf.change24hPct >= 0 ? '+' : ''}
                                  {livePerf.change24hPct.toFixed(1)}%
                                </span>
                              ) : null}
                            </div>
                          </>
                        ) : (
                          <div className="mt-2 text-xs text-[var(--color-text-muted)]">
                            Empty · Ranks {tierDef.minRank}–{tierDef.maxRank}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-col gap-4 border-t border-[var(--color-border)] pt-4 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="text-sm text-[var(--color-text-tertiary)]">Team Salary Budget</div>
                    <div className="font-mono text-xl font-bold text-[var(--color-text-primary)] sm:text-2xl">
                      {draft.totalFP} / {budgetCap}
                    </div>
                    <div className="mt-1 text-xs text-[var(--color-text-muted)]">
                      Saved in Supabase {new Date(draft.updatedAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:gap-3">
                    <Link href="/competitions" className="btn-primary w-full sm:w-auto">
                      Enter Competition
                    </Link>
                    <Link href="/build-squad" className="btn-outline w-full sm:w-auto">
                      Edit Team
                    </Link>
                  </div>
                </div>
              </div>
            ) : (
              <div className="card-glass p-6 text-center sm:p-8">
                <h3 className="mb-2 text-lg font-semibold text-[var(--color-text-primary)]">No saved five-tier team</h3>
                <p className="mx-auto mb-6 max-w-lg text-sm leading-relaxed text-[var(--color-text-secondary)]">
                  Pick one coin from each of the five tiers within the fixed {budgetCap}-point budget, choose a 2× captain, and save. Your team reloads across sessions.
                </p>
                <Link href="/build-squad" className="btn-primary w-full sm:w-auto">
                  Build Your Team
                </Link>
              </div>
            )}
          </div>

          {/* Fixed Team Budget Progress */}
          <div className="card-glass mb-6 p-4 sm:mb-8 sm:p-6">
            <div className="mb-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <h2 className="section-title">Team Salary Budget ({budgetCap} pts)</h2>
                <p className="mt-1 text-xs leading-relaxed text-[var(--color-text-muted)]">
                  Fixed {budgetCap}-point salary cap for every player and competition. Separate from Performance Points and Base Sepolia USDC.
                </p>
              </div>
              <span
                className={cn(
                  'badge self-start font-mono sm:self-auto',
                  remainingFP >= 0 ? 'badge-success' : 'badge-destructive'
                )}
              >
                {remainingFP >= 0 ? '+' : ''}
                {remainingFP} pts remaining
              </span>
            </div>
            <div className="mb-2 h-3 overflow-hidden rounded-full bg-[var(--color-bg-tertiary)]">
              <div
                className={cn(
                  'h-full rounded-full transition-all duration-500',
                  remainingFP >= 0
                    ? 'bg-gradient-to-r from-emerald-500 to-emerald-600'
                    : 'bg-gradient-to-r from-red-500 to-red-600'
                )}
                style={{ width: `${Math.min(100, budgetCap > 0 ? (squadFP / budgetCap) * 100 : 0)}%` }}
              />
            </div>
            <div className="flex flex-wrap justify-between gap-2 text-xs text-[var(--color-text-tertiary)] sm:text-sm">
              <span>0</span>
              <span>{squadFP} used</span>
              <span>{budgetCap} budget cap</span>
            </div>
          </div>

          {/* Joined Competitions & Notifications */}
          <div className="mb-6 grid gap-5 sm:mb-8 lg:grid-cols-2">
            <section className="card-glass p-4 sm:p-6">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="section-title">Your Joined Competitions</h2>
                <Link href="/entries" className="text-xs font-medium text-[var(--color-accent)] hover:underline">
                  All entries →
                </Link>
              </div>
              {joinedCompetitions.length === 0 ? (
                <div className="py-4 text-sm text-[var(--color-text-secondary)]">
                  You have not joined any competitions yet.{' '}
                  <Link href="/competitions" className="font-medium text-[var(--color-accent)] hover:underline">
                    Browse open competitions
                  </Link>{' '}
                  once your five-tier team is saved.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {joinedCompetitions.map((item) => (
                    <Link
                      key={item.entryId}
                      href={`/competitions/${item.competitionId}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-3.5 transition-colors hover:border-[var(--color-border-strong)]"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-[var(--color-text-primary)]">
                          {item.competitionName}
                        </div>
                        <div className="mt-0.5 text-xs text-[var(--color-text-tertiary)]">
                          {item.frequency} · {formatCompetitionStatus(item.competitionStatus)}
                          {item.competitionStatus === 'registration_open' && item.registrationClosesAt
                            ? ` · locks in ${formatTimeRemaining(item.registrationClosesAt)}`
                            : item.competitionStatus === 'in_progress' && item.competitionEndsAt
                              ? ` · ends in ${formatTimeRemaining(item.competitionEndsAt)}`
                              : ''}
                        </div>
                      </div>
                      <div className="shrink-0 text-right text-xs">
                        {item.finalRank !== null ? (
                          <div className="font-mono font-semibold text-[var(--color-text-primary)]">
                            Rank #{item.finalRank}
                            {item.finalScore !== null ? ` (${item.finalScore.toFixed(2)})` : ''}
                          </div>
                        ) : (
                          <span className="badge-neutral">{item.entryStatus}</span>
                        )}
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </section>

            <section className="card-glass p-4 sm:p-6">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <h2 className="section-title">Notifications</h2>
                  {unreadNotificationsCount > 0 && (
                    <span className="badge-accent text-[11px]">{unreadNotificationsCount} unread</span>
                  )}
                </div>
                {unreadNotificationsCount > 0 && (
                  <form action={markAllNotificationsReadAction}>
                    <button type="submit" className="text-xs font-medium text-[var(--color-accent)] hover:underline">
                      Mark all read
                    </button>
                  </form>
                )}
              </div>
              {notifications.length === 0 ? (
                <p className="py-4 text-sm text-[var(--color-text-secondary)]">
                  You&apos;re all caught up. Competition entries, scoring results, and wallet confirmations appear here.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {notifications.slice(0, 6).map((n) => (
                    <div
                      key={n.id}
                      className={cn(
                        'rounded-xl border p-3 text-sm',
                        n.readAt
                          ? 'border-[var(--color-border)] bg-[var(--color-bg-secondary)]/60'
                          : 'border-[var(--color-accent)]/40 bg-[var(--color-accent-muted)]/30'
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-[var(--color-text-primary)]">{n.title}</div>
                          <p className="mt-0.5 text-xs leading-relaxed text-[var(--color-text-secondary)]">{n.body}</p>
                        </div>
                        {!n.readAt && (
                          <form action={markNotificationReadAction}>
                            <input type="hidden" name="notificationId" value={n.id} />
                            <button type="submit" className="shrink-0 text-[11px] text-[var(--color-accent)] hover:underline">
                              Mark read
                            </button>
                          </form>
                        )}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--color-text-muted)]">
                        <span>{new Date(n.createdAt).toLocaleString()}</span>
                        {n.actionUrl && (
                          <Link href={n.actionUrl} className="text-[var(--color-accent)] hover:underline">
                            View →
                          </Link>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Recent Activity & Scored Results */}
          {(rankSummary.recentScores.length > 0 || pointsWallet.entries.length > 0) && (
            <div className="mb-6 grid gap-5 sm:mb-8 lg:grid-cols-2">
              <section className="card-glass p-4 sm:p-6">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h2 className="section-title">Recent Competition Results</h2>
                  <Link href="/leaderboard" className="text-xs font-medium text-[var(--color-accent)] hover:underline">
                    Leaderboard →
                  </Link>
                </div>
                {rankSummary.recentScores.length === 0 ? (
                  <p className="text-sm text-[var(--color-text-secondary)]">No scored results yet.</p>
                ) : (
                  <div className="space-y-2">
                    {rankSummary.recentScores.map((s) => (
                      <Link
                        key={s.competitionId}
                        href={`/leaderboard?competitionId=${s.competitionId}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] px-3 py-2.5 text-sm hover:bg-[var(--color-bg-secondary)]"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium text-[var(--color-text-primary)]">{s.competitionName}</div>
                          <div className="text-xs text-[var(--color-text-muted)]">{new Date(s.scoredAt).toLocaleDateString()}</div>
                        </div>
                        <div className="shrink-0 text-right font-mono text-xs">
                          <div className="font-semibold text-[var(--color-text-primary)]">
                            {s.rank !== null ? `#${s.rank}` : 'Scored'}
                          </div>
                          <div className={s.totalScore >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]'}>
                            {s.totalScore >= 0 ? '+' : ''}
                            {s.totalScore.toFixed(2)} pts
                          </div>
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </section>

              <section className="card-glass p-4 sm:p-6">
                <div className="mb-4 flex items-center justify-between gap-3">
                  <h2 className="section-title">Recent Points Activity</h2>
                  <Link href="/wallet" className="text-xs font-medium text-[var(--color-accent)] hover:underline">
                    Full ledger →
                  </Link>
                </div>
                {pointsWallet.entries.length === 0 ? (
                  <p className="text-sm text-[var(--color-text-secondary)]">No points ledger entries yet.</p>
                ) : (
                  <div className="space-y-2">
                    {pointsWallet.entries.slice(0, 6).map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[var(--color-border)] px-3 py-2 text-sm"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium text-[var(--color-text-primary)]">{entry.reason}</div>
                          <div className="text-xs text-[var(--color-text-muted)]">
                            {new Date(entry.createdAt).toLocaleString()}
                          </div>
                        </div>
                        <span
                          className={cn(
                            'shrink-0 font-mono text-xs font-semibold',
                            entry.delta >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]'
                          )}
                        >
                          {entry.delta >= 0 ? '+' : ''}
                          {entry.delta}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* Quick Status Cards */}
          <div className="mb-6 grid gap-3 sm:mb-8 sm:grid-cols-3 sm:gap-4">
            <QuickStatCard
              label="Open Competitions"
              value={metrics.openCompetitions.length}
              description="Open for registration now"
              href="/competitions"
            />
            <QuickStatCard
              label="Live Competitions"
              value={metrics.liveCompetitions.length}
              description="Currently running"
              href="/competitions"
            />
            <QuickStatCard
              label="Five-Tier Team"
              value={squadComplete ? 'Ready' : draft ? 'Needs update' : 'Not ready'}
              description={
                squadComplete
                  ? 'Valid 5-tier team saved'
                  : draft
                    ? 'Update to 5 coins (1 per tier)'
                    : 'Build and save your team'
              }
              href="/build-squad"
              positive={squadComplete}
            />
          </div>

          <MarketPulse
            initialAssets={pulseInitialAssets}
            initialIsStale={marketPulse.isStale}
            initialObservedAt={marketPulse.fetchedAt}
          />

          <section className="mb-8">
            <div className="mb-3.5 flex items-center justify-between gap-3 sm:mb-4">
              <h2 className="section-title">Upcoming &amp; Open Competitions</h2>
              <Link
                href="/competitions"
                className="shrink-0 text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
              >
                View all →
              </Link>
            </div>
            {metrics.featuredCompetitions.length === 0 ? (
              <div className="card-glass p-6 text-center sm:p-8">
                <p className="text-sm leading-relaxed text-[var(--color-text-secondary)]">
                  No published competitions are currently open or live. Check back soon or browse all competitions.
                </p>
                <Link href="/competitions" className="btn-outline mt-4 inline-flex">
                  View Competitions
                </Link>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
                {metrics.featuredCompetitions.map((comp) => {
                  const fee = BigInt(comp.entryFee || '0');
                  return (
                    <Link
                      key={comp.id}
                      href={`/competitions/${comp.id}`}
                      className="card-glass block p-4 transition-colors hover:border-[var(--color-border-strong)] sm:p-5"
                    >
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[var(--color-text-primary)]">{comp.name}</span>
                        <span className="text-xs capitalize text-[var(--color-text-tertiary)]">
                          {formatCompetitionStatus(comp.status)}
                        </span>
                      </div>
                      <div className="text-sm leading-relaxed text-[var(--color-text-secondary)]">
                        {fee === 0n ? 'Free entry' : `Entry ${formatUsdcBaseUnits(fee)}`} •{' '}
                        {comp.currentParticipants}/{comp.maxParticipants} players •{' '}
                        {comp.status === 'registration_open'
                          ? `closes in ${formatTimeRemaining(comp.registrationClosesAt)}`
                          : comp.status === 'in_progress'
                            ? `ends in ${formatTimeRemaining(comp.competitionEndsAt)}`
                            : `starts in ${formatTimeRemaining(comp.competitionStartsAt)}`}
                      </div>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-[var(--color-bg-primary)] p-4 sm:p-8">{children}</div>;
}

function StatCard({
  label,
  value,
  subtext,
  positive,
  muted,
  href,
}: {
  label: string;
  value: string;
  subtext?: string | null;
  positive?: boolean;
  muted?: boolean;
  href?: string;
}) {
  const inner = (
    <>
      <div className="mb-1.5 text-[11px] uppercase leading-snug tracking-wide text-[var(--color-text-tertiary)] sm:mb-2 sm:text-xs">
        {label}
      </div>
      <div
        className={cn(
          'truncate text-lg font-bold sm:text-2xl',
          positive
            ? 'text-[var(--color-positive)]'
            : muted
              ? 'text-[var(--color-text-secondary)]'
              : 'text-[var(--color-text-primary)]'
        )}
      >
        {value}
      </div>
      {subtext ? <div className="mt-1 truncate text-xs text-[var(--color-text-muted)]">{subtext}</div> : null}
    </>
  );
  if (href) {
    return (
      <Link href={href} className="card-glass block min-w-0 p-4 transition-colors hover:border-[var(--color-border-strong)] sm:p-5">
        {inner}
      </Link>
    );
  }
  return <div className="card-glass min-w-0 p-4 sm:p-5">{inner}</div>;
}

function QuickStatCard({
  label,
  value,
  description,
  href,
  positive,
}: {
  label: string;
  value: string | number;
  description: string;
  href: string;
  positive?: boolean;
}) {
  return (
    <Link
      href={href}
      className="card-glass block p-4 transition-colors hover:border-[var(--color-border-strong)] sm:p-5"
    >
      <div className="mb-1.5 text-[11px] uppercase tracking-wide text-[var(--color-text-tertiary)] sm:mb-2 sm:text-xs">
        {label}
      </div>
      <div
        className={cn(
          'text-xl font-bold sm:text-2xl',
          positive ? 'text-[var(--color-positive)]' : 'text-[var(--color-text-primary)]'
        )}
      >
        {value}
      </div>
      <div className="mt-1 text-sm leading-relaxed text-[var(--color-text-secondary)]">{description}</div>
    </Link>
  );
}

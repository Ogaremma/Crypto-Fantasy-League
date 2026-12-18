import Link from 'next/link';
import { AppHeader } from '@/components/app-header';
import { MarketPulse, type PulseAsset } from '@/components/market-pulse';
import {
  getCoreCharactersMarketData,
  getTierBoard,
  getTrendingEligibleAssets,
  type CatalogueAsset,
  type TierBoardEntry,
} from '@backend/market-data/catalogue';
import { listPublicCompetitions, type CompetitionRow } from '@backend/competitions/data';
import { loadLeaderboard } from '@backend/leaderboard/data';
import { formatTimeRemaining, formatUSDC } from '@/lib/formatters';
import { TEAM_BUDGET, TEAM_SIZE, TIERS, type TierNumber } from '@/lib/tiers';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

const HOW_TO_PLAY_STEPS = [
  {
    step: '01',
    title: 'Pick 5 Coins — One Per Tier',
    description:
      'The top 100 eligible coins (stablecoins and wrapped duplicates excluded) are split into five market-cap tiers. Pick exactly one coin from each tier — try it immediately as a guest.',
  },
  {
    step: '02',
    title: 'Balance the 500-Point Budget',
    description:
      'Every player gets the exact same 500-point budget. Taking the top coin in every tier costs 525 (cheapest costs 475), forcing real trade-offs. Choose one of your 5 as 2× Captain.',
  },
  {
    step: '03',
    title: 'Enter Any Competition',
    description:
      'The same five-tier rules apply to every competition length. Joining locks an immutable blind-draft snapshot of your coins, tiers, and salaries so later ranking shifts never invalidate your entry.',
  },
  {
    step: '04',
    title: 'All 5 Score & Climb Rankings',
    description:
      'There are no substitutes — all five coins score from verified opening and closing market snapshots (captain 2×). Top 50% finishers win under tie-aware payout rules.',
  },
] as const;

function formatUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: value >= 1 ? 2 : 6,
  }).format(value);
}

function competitionStatusBadge(status: CompetitionRow['status']) {
  switch (status) {
    case 'registration_open':
      return <span className="badge-success">Open for Entry</span>;
    case 'in_progress':
      return <span className="badge-warning">Live</span>;
    case 'upcoming':
      return <span className="badge-accent">Upcoming</span>;
    case 'registration_closed':
      return <span className="badge-default">Locked</span>;
    case 'completed':
    case 'settled':
      return <span className="badge-default">Completed</span>;
    default:
      return <span className="badge-neutral">{status.replaceAll('_', ' ')}</span>;
  }
}

/**
 * Selects a real, valid five-tier sample lineup (one coin per tier, total <= 500)
 * from the live CoinGecko tier board without fabricating any prices or salaries.
 */
function pickValidSampleFiveTierLineup(entries: readonly TierBoardEntry[]): TierBoardEntry[] {
  const byTier = new Map<TierNumber, TierBoardEntry[]>();
  for (const t of TIERS) byTier.set(t.tier, []);
  for (const e of entries) byTier.get(e.tier)?.push(e);

  // Start with the cheapest coin per tier (475 total), then upgrade selectively within the 500 budget.
  const selected: TierBoardEntry[] = [];
  for (const t of TIERS) {
    const bucket = byTier.get(t.tier) ?? [];
    if (bucket.length === 0) continue;
    selected.push(bucket[bucket.length - 1]);
  }
  if (selected.length !== TEAM_SIZE) return selected;

  let total = selected.reduce((sum, e) => sum + e.salary, 0);
  // Upgrade Tier 1 & Tier 2 toward the top of their tiers while keeping total <= 500.
  for (let idx = 0; idx < selected.length; idx++) {
    const tier = selected[idx].tier;
    const bucket = byTier.get(tier) ?? [];
    const targetIndex = idx === 0 ? Math.min(1, bucket.length - 1) : Math.floor(bucket.length / 2);
    const candidate = bucket[targetIndex];
    if (candidate && total - selected[idx].salary + candidate.salary <= TEAM_BUDGET) {
      total = total - selected[idx].salary + candidate.salary;
      selected[idx] = candidate;
    }
  }
  return selected;
}

async function loadLandingMarketBundle(): Promise<{
  previewEntries: TierBoardEntry[];
  previewIsStale: boolean;
  previewError: string | null;
  coreAssets: CatalogueAsset[];
  coreIsStale: boolean;
  coreError: string | null;
  trendingAssets: PulseAsset[];
  trendingFetchedAt: string | null;
  trendingIsStale: boolean;
}> {
  // All three functions share the single cached & deduplicated 250-coin market universe snapshot.
  const [boardRes, coreRes, trendingRes] = await Promise.all([
    getTierBoard()
      .then((board) => ({
        entries: pickValidSampleFiveTierLineup(board.entries),
        isStale: board.isStale === true,
        error: null as string | null,
      }))
      .catch(() => ({
        entries: [] as TierBoardEntry[],
        isStale: false,
        error: 'Live tier catalogue is temporarily unavailable. No placeholder prices are shown.',
      })),
    getCoreCharactersMarketData()
      .then((data) => ({ assets: data.assets, isStale: data.isStale, error: null as string | null }))
      .catch(() => ({
        assets: [] as CatalogueAsset[],
        isStale: false,
        error: 'Core asset prices are temporarily unavailable from the upstream market provider.',
      })),
    getTrendingEligibleAssets(6)
      .then((data) => ({
        assets: data.assets.map(
          (a): PulseAsset => ({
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
          })
        ),
        fetchedAt: data.fetchedAt,
        isStale: data.isStale,
      }))
      .catch(() => ({ assets: [] as PulseAsset[], fetchedAt: null as string | null, isStale: false })),
  ]);

  return {
    previewEntries: boardRes.entries,
    previewIsStale: boardRes.isStale,
    previewError: boardRes.error,
    coreAssets: coreRes.assets,
    coreIsStale: coreRes.isStale,
    coreError: coreRes.error,
    trendingAssets: trendingRes.assets,
    trendingFetchedAt: trendingRes.fetchedAt,
    trendingIsStale: trendingRes.isStale,
  };
}

export default async function HomePage() {
  const [market, competitionsRes, leaderboardRes] = await Promise.all([
    loadLandingMarketBundle(),
    listPublicCompetitions(),
    loadLeaderboard(),
  ]);

  const previewTotal = market.previewEntries.reduce((sum, entry) => sum + entry.salary, 0);

  const allCompetitions = competitionsRes.competitions;
  const openComps = allCompetitions.filter((c) => c.status === 'registration_open');
  const liveComps = allCompetitions.filter((c) => c.status === 'in_progress' || c.status === 'registration_closed');
  const upcomingComps = allCompetitions.filter((c) => c.status === 'upcoming');
  const completedComps = allCompetitions.filter((c) => c.status === 'completed' || c.status === 'settled');
  const featuredCompetitions = [...openComps, ...liveComps, ...upcomingComps, ...completedComps].slice(0, 6);

  const selectedLeaderboardComp = leaderboardRes.competitions.find(
    (c) => c.id === leaderboardRes.selectedCompetitionId
  );

  return (
    <main className="min-h-screen bg-[var(--color-bg-primary)] text-[var(--color-text-primary)]">
      <AppHeader variant="landing" />
      <MarketPulse
        compact
        initialAssets={market.trendingAssets}
        initialIsStale={market.trendingIsStale}
        initialObservedAt={market.trendingFetchedAt}
      />

      {/* 1. Hero & Live Five-Tier Team Preview */}
      <section className="relative overflow-hidden border-b border-white/10">
        <div
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.06),transparent_55%)]"
          aria-hidden="true"
        />
        <div className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:gap-14 sm:px-6 sm:py-20 lg:grid-cols-[1.02fr_0.98fr] lg:items-end lg:gap-16 lg:px-8 lg:py-24">
          <div className="max-w-2xl min-w-0 motion-safe:animate-[fadeUp_700ms_ease-out_both]">
            <p className="mb-5 inline-flex max-w-full items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3.5 py-1.5 text-[11px] font-medium leading-snug tracking-wide text-[var(--color-text-secondary)] sm:mb-6 sm:px-4 sm:text-xs">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400/80" aria-hidden="true" />
              <span>Five-tier fantasy crypto, scored by real market performance</span>
            </p>
            <h1 className="text-[2.125rem] font-semibold leading-[1.08] tracking-tight sm:text-5xl sm:leading-[1.05] lg:text-7xl">
              Build a team.
              <span className="mt-1.5 block text-[var(--color-text-secondary)] sm:mt-2">Play the market.</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-[var(--color-text-secondary)] sm:mt-7 sm:text-lg">
              Pick {TEAM_SIZE} eligible cryptocurrencies — one from each of five market-cap tiers — within a fixed {TEAM_BUDGET}-point budget. Name a 2× Captain, lock your blind-draft snapshot, and compete on real market snapshots. Explore everything first; sign in only when you are ready to save and join.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:mt-10 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
              <Link
                href="/build-squad"
                className="btn-primary btn-lg w-full justify-center shadow-[0_0_0_1px_rgba(255,255,255,0.06)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_10px_30px_rgba(0,0,0,0.25)] active:translate-y-0 sm:w-auto sm:min-w-[175px]"
              >
                Build a team
              </Link>
              <Link
                href="/competitions"
                className="btn-outline btn-lg w-full justify-center transition-all duration-300 hover:-translate-y-0.5 hover:bg-white/[0.04] active:translate-y-0 sm:w-auto sm:min-w-[165px]"
              >
                Explore competitions
              </Link>
              <a
                href="#how-it-works"
                className="btn-ghost btn-lg w-full justify-center sm:w-auto"
              >
                Five-tier rules
              </a>
            </div>
            <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2.5 text-sm text-[var(--color-text-muted)] sm:mt-12 sm:gap-x-8 sm:gap-y-3">
              <span className="flex items-center gap-2">
                <span className="font-medium text-[var(--color-text-primary)]">{TEAM_SIZE} coins</span> (1 per tier)
              </span>
              <span className="flex items-center gap-2">
                <span className="font-medium text-[var(--color-text-primary)]">{TEAM_BUDGET}-point</span> fixed budget
              </span>
              <span className="flex items-center gap-2">
                <span className="font-medium text-[var(--color-text-primary)]">2×</span> captain · all 5 score
              </span>
              <span className="flex items-center gap-2">
                <span className="font-medium text-[var(--color-text-primary)]">Top 50%</span> payout rules
              </span>
            </div>
          </div>

          <div id="preview" className="min-w-0 scroll-mt-24 motion-safe:animate-[fadeUp_700ms_ease-out_120ms_both] sm:scroll-mt-28">
            <div className="rounded-[24px] border border-white/10 bg-white/[0.03] p-4 shadow-[0_20px_80px_rgba(0,0,0,0.35)] backdrop-blur-md sm:rounded-[28px] sm:p-7">
              <div className="mb-5 flex flex-col gap-4 border-b border-white/10 pb-5 sm:mb-6 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-[var(--color-text-muted)] sm:text-xs">
                      Live five-tier board
                    </p>
                    {market.previewIsStale && <span className="badge-warning text-[10px]">Stale cache</span>}
                  </div>
                  <h2 className="mt-1.5 text-xl font-semibold tracking-tight sm:mt-2 sm:text-2xl">
                    Live 500-point sample team
                  </h2>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--color-text-tertiary)]">
                    One eligible coin per tier from live CoinGecko rankings &amp; tier salaries.
                  </p>
                </div>
                <div className="self-start rounded-2xl border border-white/10 bg-black/20 px-4 py-2.5 sm:px-4 sm:py-3 sm:text-right">
                  <p className="text-[11px] uppercase tracking-wider text-[var(--color-text-muted)]">Budget used</p>
                  <p className="mt-1 font-mono text-base font-semibold sm:text-lg">
                    {market.previewEntries.length > 0 ? previewTotal : '—'}{' '}
                    <span className="text-[var(--color-text-muted)]">/ {TEAM_BUDGET}</span>
                  </p>
                </div>
              </div>

              <div className="space-y-2.5 sm:space-y-3">
                {market.previewEntries.length > 0 ? (
                  market.previewEntries.map((entry, index) => (
                    <div
                      key={entry.asset.providerAssetId}
                      className="group flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[var(--color-bg-primary)]/40 px-3.5 py-3.5 transition-all duration-300 hover:-translate-y-0.5 hover:border-white/20 hover:bg-white/[0.04] sm:gap-4 sm:px-4 sm:py-4"
                    >
                      <div className="flex min-w-0 items-center gap-3 sm:gap-4">
                        <span className="w-14 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-[var(--color-text-muted)] sm:w-16 sm:text-[11px]">
                          Tier {entry.tier} · #{entry.gameRank}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                            <span className="truncate text-sm font-medium text-[var(--color-text-primary)]">{entry.asset.name}</span>
                            {index === 0 && (
                              <span className="shrink-0 whitespace-nowrap rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--color-text-primary)]">
                                Captain 2×
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                            {entry.asset.symbol} · {formatUsd(entry.asset.currentPriceUsd)}
                            {entry.asset.change24hPct !== null ? (
                              <span
                                className={cn(
                                  'ml-1.5 font-mono',
                                  entry.asset.change24hPct >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]'
                                )}
                              >
                                {entry.asset.change24hPct >= 0 ? '+' : ''}
                                {entry.asset.change24hPct.toFixed(1)}%
                              </span>
                            ) : null}
                          </p>
                        </div>
                      </div>
                      <div className="shrink-0 text-right">
                        <span className="font-mono text-xs text-[var(--color-text-secondary)] sm:text-sm">
                          {entry.salary} pts
                        </span>
                      </div>
                    </div>
                  ))
                ) : (
                  <div className="rounded-2xl border border-white/[0.08] bg-[var(--color-bg-primary)]/40 px-4 py-6 text-sm leading-relaxed text-[var(--color-text-secondary)]">
                    {market.previewError ?? 'Live tier board data is temporarily unavailable. No placeholder prices are shown.'}
                  </div>
                )}
              </div>

              <div className="mt-5 flex flex-col gap-3 border-t border-white/10 pt-5 text-sm sm:mt-6 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <p className="text-[var(--color-text-muted)]">No fake prices. No fabricated stats.</p>
                <Link
                  href="/build-squad"
                  className="inline-flex items-center gap-2 font-medium text-[var(--color-text-primary)] transition-all duration-200 hover:gap-3"
                >
                  Open guest team builder
                  <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M17 8l4 4m0 0l-4 4m4-4H3" />
                  </svg>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Real Public Competitions & Events */}
      <section id="competitions" className="scroll-mt-20 border-b border-white/10 sm:scroll-mt-24">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
          <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="section-label">Public Competitions &amp; Events</p>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
                Open, upcoming, live &amp; completed contests
              </h2>
              <p className="mt-2 max-w-2xl text-sm text-[var(--color-text-secondary)]">
                Live competition schedule directly from the database. Inspect deadlines, rules, and verified prize pools before signing up.
              </p>
            </div>
            <Link href="/competitions" className="btn-outline btn-sm self-start sm:self-auto">
              View all competitions →
            </Link>
          </div>

          <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="card-glass p-4">
              <div className="text-xs uppercase tracking-wider text-[var(--color-text-muted)]">Open</div>
              <div className="mt-1 font-mono text-2xl font-bold text-[var(--color-positive)]">{openComps.length}</div>
            </div>
            <div className="card-glass p-4">
              <div className="text-xs uppercase tracking-wider text-[var(--color-text-muted)]">Live / Locked</div>
              <div className="mt-1 font-mono text-2xl font-bold text-[var(--color-warning)]">{liveComps.length}</div>
            </div>
            <div className="card-glass p-4">
              <div className="text-xs uppercase tracking-wider text-[var(--color-text-muted)]">Upcoming</div>
              <div className="mt-1 font-mono text-2xl font-bold text-[var(--color-accent)]">{upcomingComps.length}</div>
            </div>
            <div className="card-glass p-4">
              <div className="text-xs uppercase tracking-wider text-[var(--color-text-muted)]">Completed</div>
              <div className="mt-1 font-mono text-2xl font-bold text-[var(--color-text-primary)]">{completedComps.length}</div>
            </div>
          </div>

          {competitionsRes.error ? (
            <div className="card-glass border-[var(--color-warning)]/40 p-6 text-sm text-[var(--color-text-secondary)]">
              Unable to load live competitions right now: {competitionsRes.error}
            </div>
          ) : featuredCompetitions.length === 0 ? (
            <div className="card-glass p-8 text-center">
              <h3 className="text-base font-semibold text-[var(--color-text-primary)]">No public competitions published yet</h3>
              <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
                You can still build and test your 5-coin, {TEAM_BUDGET}-point team now so you are ready when the next contest opens.
              </p>
              <Link href="/build-squad" className="btn-primary btn-sm mt-4 inline-flex">
                Try Guest Team Builder
              </Link>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {featuredCompetitions.map((comp) => {
                const entryFee = BigInt(comp.entry_fee || '0');
                const deadlineLabel =
                  comp.status === 'registration_open'
                    ? `Closes in ${formatTimeRemaining(new Date(comp.registration_closes_at))}`
                    : comp.status === 'in_progress'
                      ? `Ends in ${formatTimeRemaining(new Date(comp.competition_ends_at))}`
                      : comp.status === 'upcoming'
                        ? `Starts in ${formatTimeRemaining(new Date(comp.competition_starts_at))}`
                        : `Ended ${new Date(comp.competition_ends_at).toLocaleDateString()}`;
                return (
                  <Link
                    key={comp.id}
                    href={`/competitions/${comp.id}`}
                    className="card-glass group flex flex-col justify-between p-5 transition-all hover:border-[var(--color-border-strong)]"
                  >
                    <div>
                      <div className="mb-2.5 flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">
                          {comp.frequency}
                        </span>
                        {competitionStatusBadge(comp.status)}
                      </div>
                      <h3 className="text-base font-semibold text-[var(--color-text-primary)] group-hover:text-[var(--color-accent)]">
                        {comp.name}
                      </h3>
                      {comp.description && (
                        <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[var(--color-text-secondary)]">
                          {comp.description}
                        </p>
                      )}
                    </div>
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--color-border)] pt-3 text-xs text-[var(--color-text-tertiary)]">
                      <span>
                        Entry:{' '}
                        <strong className="font-mono text-[var(--color-text-primary)]">
                          {entryFee === 0n ? 'Free' : `${formatUSDC(entryFee)} USDC`}
                        </strong>
                      </span>
                      <span>
                        {comp.current_participants}/{comp.max_participants} players
                      </span>
                      <span className="w-full text-[11px] text-[var(--color-text-muted)]">{deadlineLabel}</span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 3. Eligible Top Coins & Trending Movers */}
      <section className="border-b border-white/10">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
          <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="section-label">Eligible Fantasy Coins</p>
                {market.coreIsStale && <span className="badge-warning text-[10px]">Stale cache</span>}
              </div>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
                Featured market prices, tiers &amp; 24h movement
              </h2>
              <p className="mt-2 max-w-2xl text-sm text-[var(--color-text-secondary)]">
                Live CoinGecko market data for featured eligible coins (USDC is the Base Sepolia settlement currency and excluded from selectable fantasy assets).
              </p>
            </div>
            <Link href="/build-squad" className="btn-outline btn-sm self-start sm:self-auto">
              Browse all 100 tiered coins →
            </Link>
          </div>

          {market.coreAssets.length > 0 ? (
            <div className="mb-10 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {market.coreAssets.map((asset) => {
                const pct = asset.change24hPct ?? 0;
                return (
                  <Link
                    key={asset.providerAssetId}
                    href="/build-squad"
                    className="card-glass flex items-center justify-between gap-3 p-4 transition-colors hover:border-[var(--color-border-strong)]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[var(--color-text-primary)]">{asset.symbol}</span>
                        <span className="rounded bg-[var(--color-bg-tertiary)] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[var(--color-text-tertiary)]">
                          {asset.tier ? `Tier ${asset.tier}` : (asset.category ?? 'Crypto')}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-xs text-[var(--color-text-muted)]">{asset.name}</div>
                      <div className="mt-1.5 font-mono text-sm text-[var(--color-text-secondary)]">
                        {formatUsd(asset.currentPriceUsd)}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <span
                        className={cn(
                          'inline-block rounded-full px-2 py-0.5 font-mono text-xs font-semibold',
                          pct >= 0
                            ? 'bg-[var(--color-positive-bg)] text-[var(--color-positive)]'
                            : 'bg-[var(--color-negative-bg)] text-[var(--color-negative)]'
                        )}
                      >
                        {pct >= 0 ? '+' : ''}
                        {pct.toFixed(2)}%
                      </span>
                      <div className="mt-1.5 font-mono text-xs text-[var(--color-text-secondary)]">
                        {asset.fpPrice !== null ? `${asset.fpPrice} pts` : 'Outside top 100'}
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          ) : (
            <div className="card-glass mb-10 p-5 text-sm text-[var(--color-text-secondary)]">
              {market.coreError ?? 'Live market data is temporarily unavailable. No fallback prices are fabricated.'}
            </div>
          )}

          <MarketPulse
            title="Trending Eligible Coins (Top 24h Movers)"
            initialAssets={market.trendingAssets}
            initialIsStale={market.trendingIsStale}
            initialObservedAt={market.trendingFetchedAt}
          />
        </div>
      </section>

      {/* 4. Public Leaderboard & Rankings */}
      <section id="leaderboard-preview" className="border-b border-white/10">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
          <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="section-label">Public Leaderboard</p>
              <h2 className="mt-2 text-2xl font-semibold tracking-tight sm:text-3xl">
                {selectedLeaderboardComp ? `Rankings · ${selectedLeaderboardComp.name}` : 'Verified Competition Rankings'}
              </h2>
              <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
                Real rankings computed from verified opening and closing market snapshots.
              </p>
            </div>
            <Link href="/leaderboard" className="btn-outline btn-sm self-start sm:self-auto">
              Full leaderboard →
            </Link>
          </div>

          {leaderboardRes.error ? (
            <div className="card-glass p-6 text-sm text-[var(--color-text-secondary)]">
              Leaderboard unavailable: {leaderboardRes.error}
            </div>
          ) : leaderboardRes.entries.length === 0 ? (
            <div className="card-glass p-8 text-center">
              <h3 className="text-base font-semibold text-[var(--color-text-primary)]">No scored rankings yet</h3>
              <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
                Public rankings appear automatically as soon as the first competition finishes and closing snapshots are scored.
              </p>
            </div>
          ) : (
            <div className="card-glass overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead>
                  <tr className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)] text-left text-xs uppercase tracking-wider text-[var(--color-text-tertiary)]">
                    <th className="px-4 py-3">Rank</th>
                    <th className="px-4 py-3">Player</th>
                    <th className="px-4 py-3">Captain</th>
                    <th className="px-4 py-3 text-right">Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border)]">
                  {leaderboardRes.entries.slice(0, 10).map((entry) => (
                    <tr key={entry.userId} className="hover:bg-[var(--color-bg-secondary)]/60">
                      <td className="px-4 py-3 font-mono font-semibold">#{entry.rank ?? '—'}</td>
                      <td className="px-4 py-3 font-medium text-[var(--color-text-primary)]">
                        {entry.username ? (
                          <Link href={`/profile/${encodeURIComponent(entry.username)}`} className="hover:underline">
                            @{entry.username}
                          </Link>
                        ) : (
                          `Player ${entry.userId.slice(0, 6)}`
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-[var(--color-warning)]">
                        {entry.captainSymbol ? `${entry.captainSymbol} (2×)` : '—'}
                      </td>
                      <td
                        className={cn(
                          'px-4 py-3 text-right font-mono font-semibold',
                          entry.totalScore >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]'
                        )}
                      >
                        {entry.totalScore >= 0 ? '+' : ''}
                        {entry.totalScore.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* 5. Five-Tier Structure, How to Play & Onboarding Guide */}
      <section id="how-it-works" className="scroll-mt-20 border-b border-white/10 sm:scroll-mt-24">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
          <div className="mb-10 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-2xl">
              <p className="section-label">Five-Tier Team Structure &amp; Onboarding Guide</p>
              <h2 className="mt-2 text-2xl font-semibold leading-tight tracking-tight sm:text-4xl">
                Five coins. Five tiers. 500-point budget.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[var(--color-text-secondary)] sm:text-base">
                New players also receive an interactive 6-step onboarding guide inside the app after registration.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Link href="/help" className="btn-outline btn-sm">
                Full Rules &amp; FAQ
              </Link>
              <Link href="/prize-calculator" className="btn-outline btn-sm">
                Prize Calculator
              </Link>
            </div>
          </div>

          {/* Tier breakdown strip */}
          <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-5">
            {TIERS.map((t) => (
              <div key={t.tier} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
                <p className="text-xs font-semibold uppercase tracking-wider text-[var(--color-accent)]">
                  Tier {t.tier}
                </p>
                <p className="mt-1 font-mono text-sm font-semibold text-[var(--color-text-primary)]">
                  Ranks {t.minRank}–{t.maxRank}
                </p>
                <p className="mt-1 text-xs text-[var(--color-text-tertiary)]">
                  Salary {t.minSalary}–{t.maxSalary} pts
                </p>
              </div>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {HOW_TO_PLAY_STEPS.map((item) => (
              <div
                key={item.step}
                className="group relative rounded-[22px] border border-white/10 bg-white/[0.02] p-5 transition-all duration-300 hover:-translate-y-1 hover:border-white/20 hover:bg-white/[0.04] sm:p-6"
              >
                <div className="mb-5 flex items-center justify-between">
                  <span className="font-mono text-sm text-[var(--color-text-muted)]">{item.step}</span>
                  <span className="h-px w-10 bg-white/10 transition-all duration-300 group-hover:w-14 group-hover:bg-white/30" aria-hidden="true" />
                </div>
                <h3 className="text-base font-semibold tracking-tight sm:text-lg">{item.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--color-text-secondary)]">{item.description}</p>
              </div>
            ))}
          </div>

          <div className="mt-8 grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
              <p className="text-lg font-semibold text-[var(--color-text-primary)]">0% Deposit Fee</p>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-text-tertiary)]">
                No fee to deposit Base Sepolia USDC and no extra entry surcharge charged on top of participant entries.
              </p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
              <p className="text-lg font-semibold text-[var(--color-text-primary)]">5% Combined Gross Fee</p>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-text-tertiary)]">
                5% applies to total gross competition funding (entries + admin prize contributions), leaving 95% for top-50% winners.
              </p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
              <p className="text-lg font-semibold text-[var(--color-text-primary)]">100% Cancel Refunds</p>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-text-tertiary)]">
                If a competition is cancelled, participants and admins receive 100% of their gross contributions back (0% fee retained).
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 6. Explore-First Bottom CTA */}
      <section className="border-b border-white/10">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-6 rounded-[24px] border border-white/10 bg-[linear-gradient(180deg,rgba(255,255,255,0.05),rgba(255,255,255,0.02))] p-6 sm:gap-8 sm:rounded-[28px] sm:p-10 lg:flex-row lg:items-center lg:p-12">
            <div className="max-w-xl">
              <p className="section-label">Start Playing</p>
              <h2 className="mt-2 text-2xl font-semibold leading-tight tracking-tight sm:text-4xl">
                Draft your five-tier team right now.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[var(--color-text-secondary)] sm:text-base">
                Test combinations within the {TEAM_BUDGET}-point budget as a guest. When you save your team, your picks carry across signup and are verified on the server.
              </p>
            </div>
            <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
              <Link href="/build-squad" className="btn-primary btn-lg w-full justify-center sm:w-auto sm:min-w-[170px]">
                Build a team
              </Link>
              <Link href="/login" className="btn-outline btn-lg w-full justify-center sm:w-auto sm:min-w-[140px]">
                Sign in
              </Link>
            </div>
          </div>
        </div>
      </section>

      <footer className="px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-col gap-5 border-t border-white/10 pt-7 md:flex-row md:items-center md:justify-between md:pt-8">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[var(--color-text-secondary)]">
            <span className="font-medium text-[var(--color-text-primary)]">Crypto Fantasy League</span>
            <span className="text-[var(--color-text-muted)]">·</span>
            <span className="text-[var(--color-text-muted)]">Base Sepolia Testnet (84532)</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-[var(--color-text-muted)]">
            <Link href="/help" className="transition-colors hover:text-[var(--color-text-primary)]">Rules &amp; Help</Link>
            <Link href="/prize-calculator" className="transition-colors hover:text-[var(--color-text-primary)]">Prize Calculator</Link>
            <Link href="/terms" className="transition-colors hover:text-[var(--color-text-primary)]">Terms</Link>
            <Link href="/privacy" className="transition-colors hover:text-[var(--color-text-primary)]">Privacy</Link>
            <Link href="/disclaimer" className="transition-colors hover:text-[var(--color-text-primary)]">Disclaimer</Link>
          </div>
        </div>
      </footer>
    </main>
  );
}

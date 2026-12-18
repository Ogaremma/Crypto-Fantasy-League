'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useFormState } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { Coin } from '@/types';
import { validateSquad, calculateSquadFP, isSquadComplete } from '@/lib/squad-validation';
import { TEAM_BUDGET, TEAM_SIZE, TIERS, TIER_SALARY_VERSION, type TierNumber } from '@/lib/tiers';
import { AUTOMATED_SCREENING_DISCLAIMER } from '@/lib/asset-screening';
import {
  buildGuestReturnPath,
  clearGuestSquadDraft,
  loadGuestSquadDraft,
  saveGuestSquadDraft,
} from '@/lib/guest-squad-storage';
import { AppHeader } from '@/components/app-header';
import { cn } from '@/lib/utils';
import { saveDraftSquadAction, type SaveDraftSquadState } from './actions';
import type { DraftSquadRecord, SquadCatalogueMode } from '@backend/squad/data';

const initialState: SaveDraftSquadState = { ok: false, message: '' };

type TierPicks = Partial<Record<TierNumber, string>>;

function initialPicks(draft: DraftSquadRecord | null, coins: Coin[]): { picks: TierPicks; dropped: string[] } {
  const byId = new Map(coins.map((c) => [c.id, c]));
  const picks: TierPicks = {};
  const dropped: string[] = [];
  for (const saved of draft?.coins ?? []) {
    const coin = byId.get(saved.coinId);
    // Use the coin's current tier: rankings may have moved since the team was saved.
    if (!coin || coin.tier == null || picks[coin.tier]) {
      dropped.push(coin?.symbol ?? saved.coinId);
      continue;
    }
    picks[coin.tier] = coin.id;
  }
  return { picks, dropped };
}

export default function BuildSquadClient({
  authenticated,
  initialConfigured,
  initialMode,
  initialCoins,
  initialDraftSquad,
  initialAvailableFp = TEAM_BUDGET,
  initialError,
  initialWarning = null,
  schemaMissing = false,
  targetCompetitionId = null,
  restoreGuestDraft = false,
}: {
  authenticated: boolean;
  initialConfigured: boolean;
  initialMode: SquadCatalogueMode;
  initialCoins: Coin[];
  initialDraftSquad: DraftSquadRecord | null;
  initialAvailableFp?: number;
  initialError: string | null;
  initialWarning?: string | null;
  schemaMissing?: boolean;
  targetCompetitionId?: string | null;
  restoreGuestDraft?: boolean;
}) {
  const router = useRouter();
  const budgetFp = initialAvailableFp;
  const coins = initialCoins;
  const coinById = useMemo(() => new Map(coins.map((c) => [c.id, c])), [coins]);
  const coinByProviderId = useMemo(() => new Map(coins.map((c) => [c.coingeckoId, c])), [coins]);
  const coinsByTier = useMemo(() => {
    const map = new Map<TierNumber, Coin[]>();
    for (const t of TIERS) map.set(t.tier, []);
    for (const c of coins) if (c.tier != null) map.get(c.tier)?.push(c);
    for (const list of map.values()) list.sort((a, b) => (a.gameRank ?? 999) - (b.gameRank ?? 999));
    return map;
  }, [coins]);

  const [{ picks: startPicks, dropped }] = useState(() => initialPicks(initialDraftSquad, coins));
  const [picks, setPicks] = useState<TierPicks>(startPicks);
  const [captainCoinId, setCaptainCoinId] = useState<string | null>(() => {
    const saved = initialDraftSquad?.captainCoinId ?? null;
    return saved && Object.values(startPicks).includes(saved) ? saved : null;
  });
  const [activeTier, setActiveTier] = useState<TierNumber>(() => TIERS.find((t) => !startPicks[t.tier])?.tier ?? 1);
  const [squadId, setSquadId] = useState<string | null>(initialDraftSquad?.id ?? null);
  const [search, setSearch] = useState('');
  const [state, formAction] = useFormState(saveDraftSquadAction, initialState);
  const [isPending, startTransition] = useTransition();
  const [localError, setLocalError] = useState<string | null>(null);
  const [restorationNotice, setRestorationNotice] = useState<string | null>(null);
  const [activeCompetitionId, setActiveCompetitionId] = useState<string | null>(targetCompetitionId);
  const restoredOnceRef = useRef(false);

  // Restore saved guest picks from browser storage and map them onto the live five-tier catalogue.
  useEffect(() => {
    if (restoredOnceRef.current || coins.length === 0) return;
    const saved = loadGuestSquadDraft();
    // Restoration is a mount-time operation, not a reaction to the user's own
    // newly persisted edits or refreshed catalogue props.
    restoredOnceRef.current = true;
    if (!saved || saved.picks.length === 0) return;

    const shouldRestore = !authenticated || restoreGuestDraft || !initialDraftSquad;
    if (!shouldRestore) return;

    if (saved.targetCompetitionId && !activeCompetitionId) {
      setActiveCompetitionId(saved.targetCompetitionId);
    }

    const nextPicks: TierPicks = {};
    let nextCaptain: string | null = null;
    const skipped: string[] = [];

    for (const pick of saved.picks) {
      const coin = coinByProviderId.get(pick.providerAssetId);
      if (!coin || coin.tier == null || nextPicks[coin.tier]) {
        skipped.push(pick.symbol);
        continue;
      }
      nextPicks[coin.tier] = coin.id;
      if (pick.isCaptain) nextCaptain = coin.id;
    }

    const restoredIds = Object.values(nextPicks).filter((id): id is string => Boolean(id));
    if (restoredIds.length === 0) return;
    if (!nextCaptain || !restoredIds.includes(nextCaptain)) {
      nextCaptain = restoredIds[0];
    }

    setPicks(nextPicks);
    setCaptainCoinId(nextCaptain);
    setActiveTier(TIERS.find((t) => !nextPicks[t.tier])?.tier ?? 1);

    const skippedNote = skipped.length > 0 ? ` Skipped untiered/conflicting: ${skipped.join(', ')}.` : '';
    if (authenticated) {
      setRestorationNotice(
        `Restored ${restoredIds.length} guest pick${restoredIds.length === 1 ? '' : 's'} with current server-verified tiers and salaries.${skippedNote} Click "${squadId ? 'Update Team' : 'Save Team'}" to persist.`
      );
    } else {
      setRestorationNotice(
        `Loaded your ${restoredIds.length} guest preview pick${restoredIds.length === 1 ? '' : 's'} from this browser.${skippedNote}`
      );
    }
  }, [authenticated, restoreGuestDraft, initialDraftSquad, activeCompetitionId, coins.length, coinByProviderId, squadId]);

  const selectedCoinIds = useMemo(
    () => TIERS.map((t) => picks[t.tier]).filter((id): id is string => !!id),
    [picks]
  );

  // Persist guest draft picks safely in browser storage (never touches DB or trusts client salaries).
  useEffect(() => {
    if (authenticated) return;
    if (selectedCoinIds.length === 0) {
      clearGuestSquadDraft();
      return;
    }
    const guestPicks = selectedCoinIds
      .map((id) => coinById.get(id))
      .filter((c): c is Coin => Boolean(c && c.coingeckoId))
      .map((c) => ({
        providerAssetId: c.coingeckoId,
        symbol: c.symbol,
        name: c.name,
        category: c.category,
        isStarter: true,
        isCaptain: captainCoinId === c.id,
      }));
    if (guestPicks.length > 0) {
      saveGuestSquadDraft({
        picks: guestPicks,
        intendedAction: activeCompetitionId ? 'join_competition' : 'save_squad',
        targetCompetitionId: activeCompetitionId,
      });
    }
  }, [authenticated, selectedCoinIds, captainCoinId, coinById, activeCompetitionId]);

  useEffect(() => {
    if (state.ok && state.squadId) {
      setSquadId(state.squadId);
      setLocalError(null);
      clearGuestSquadDraft();
      setRestorationNotice(null);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('cfl-squad-saved', { detail: { squadId: state.squadId } }));
      }
    }
  }, [state]);

  const validation = useMemo(
    () => validateSquad({ selectedCoinIds, captainCoinId, availableCoins: coins, budgetFp }),
    [selectedCoinIds, captainCoinId, coins, budgetFp]
  );
  const totalFP = useMemo(() => calculateSquadFP(selectedCoinIds, coins), [selectedCoinIds, coins]);
  const isComplete = isSquadComplete(selectedCoinIds, captainCoinId);
  const remainingFP = budgetFp - totalFP;
  const guestReturnPath = useMemo(() => buildGuestReturnPath(activeCompetitionId), [activeCompetitionId]);

  const visibleCoins = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return coinsByTier.get(activeTier) ?? [];
    return coins
      .filter((c) => c.tier != null && (c.symbol.toLowerCase().includes(q) || c.name.toLowerCase().includes(q)))
      .sort((a, b) => (a.gameRank ?? 999) - (b.gameRank ?? 999));
  }, [coins, coinsByTier, activeTier, search]);

  /** Total after putting `coin` in its tier, replacing whatever is there now. */
  const totalIfPicked = (coin: Coin) => {
    if (coin.tier == null) return totalFP;
    const current = picks[coin.tier] ? coinById.get(picks[coin.tier]!) : undefined;
    return totalFP - (current?.fpPrice ?? 0) + coin.fpPrice;
  };

  const pickCoin = (coin: Coin) => {
    setLocalError(null);
    if (coin.tier == null) return;
    const tier = coin.tier;
    if (picks[tier] === coin.id) return;
    const nextTotal = totalIfPicked(coin);
    if (nextTotal > budgetFp) {
      setLocalError(`${coin.symbol} costs ${coin.fpPrice}. That would put your team at ${nextTotal} / ${budgetFp}. Choose cheaper coins in other tiers first.`);
      return;
    }
    const replaced = picks[tier];
    setPicks((prev) => ({ ...prev, [tier]: coin.id }));
    if (!captainCoinId || captainCoinId === replaced) setCaptainCoinId(coin.id);
    const nextEmpty = TIERS.find((t) => t.tier !== tier && !picks[t.tier]);
    if (nextEmpty && !search.trim()) setActiveTier(nextEmpty.tier);
  };

  const removeTier = (tier: TierNumber) => {
    setLocalError(null);
    const removed = picks[tier];
    setPicks((prev) => {
      const next = { ...prev };
      delete next[tier];
      return next;
    });
    if (removed && captainCoinId === removed) {
      const fallback = TIERS.map((t) => picks[t.tier]).find((id) => id && id !== removed) ?? null;
      setCaptainCoinId(fallback);
    }
    setActiveTier(tier);
  };

  const onSave = () => {
    if (isPending) return;
    setLocalError(null);

    if (!authenticated) {
      const guestPicks = selectedCoinIds
        .map((id) => coinById.get(id))
        .filter((c): c is Coin => Boolean(c && c.coingeckoId))
        .map((c) => ({
          providerAssetId: c.coingeckoId,
          symbol: c.symbol,
          name: c.name,
          category: c.category,
          isStarter: true,
          isCaptain: captainCoinId === c.id,
        }));
      if (guestPicks.length > 0) {
        saveGuestSquadDraft({
          picks: guestPicks,
          intendedAction: activeCompetitionId ? 'join_competition' : 'save_squad',
          targetCompetitionId: activeCompetitionId,
        });
      }
      router.push(`/signup?next=${encodeURIComponent(guestReturnPath)}`);
      return;
    }

    if (!validation.isValid) {
      setLocalError(validation.errors[0]?.message ?? 'Team is not valid.');
      return;
    }
    const fd = new FormData();
    if (squadId) fd.set('squadId', squadId);
    fd.set('captainCoinId', captainCoinId!);
    for (const id of selectedCoinIds) fd.append('coinIds', id);
    startTransition(() => formAction(fd));
  };

  const canSave =
    !isPending &&
    (authenticated
      ? initialConfigured && !initialError && !schemaMissing && coins.length > 0
      : selectedCoinIds.length > 0);
  const showErrors = !validation.isValid && selectedCoinIds.length > 0;
  const blockingErrors = validation.errors.filter((e) => e.code !== 'MISSING_TIER' && e.code !== 'INVALID_SQUAD_SIZE');

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader active="build-squad" />

      <main className="py-6 sm:pt-8 sm:pb-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="mb-6 sm:mb-8">
            <h1 className="page-title">Build Your Team</h1>
            <p className="page-subtitle">
              Pick {TEAM_SIZE} coins, exactly one from each tier, within the {budgetFp}-point budget. Choose one as captain for 2× points. All five coins score — no substitutes — and the same rules apply to every competition.
            </p>
            {!authenticated && (
              <div className="mt-4 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-3.5 text-sm leading-relaxed text-[var(--color-text-secondary)]">
                <span className="font-medium text-[var(--color-text-primary)]">Guest team builder.</span>{' '}
                Test five-tier combinations within {budgetFp} points before signing up. Your picks stay in this browser and are re-verified on the server after you{' '}
                <Link
                  href={`/login?next=${encodeURIComponent(guestReturnPath)}`}
                  className="font-semibold text-[var(--color-text-primary)] underline-offset-4 hover:underline"
                >
                  log in
                </Link>{' '}
                or{' '}
                <Link
                  href={`/signup?next=${encodeURIComponent(guestReturnPath)}`}
                  className="font-semibold text-[var(--color-text-primary)] underline-offset-4 hover:underline"
                >
                  create a free account
                </Link>
                .
              </div>
            )}
            {restorationNotice && (
              <div className="mt-3 rounded-xl border border-[var(--color-accent)]/40 bg-[var(--color-accent-muted)] p-3.5 text-sm text-[var(--color-text-primary)]" role="status">
                {restorationNotice}
              </div>
            )}
            {state.ok && activeCompetitionId && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--color-positive)] bg-[var(--color-positive-bg)] p-3.5 text-sm text-[var(--color-text-primary)]">
                <span>Team saved! Return to your competition to lock your entry.</span>
                <Link href={`/competitions/${activeCompetitionId}`} className="btn-primary btn-sm">
                  Continue to Competition →
                </Link>
              </div>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              {initialMode === 'test' && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-warning-bg)] px-3 py-1 text-xs font-medium text-[var(--color-warning)]">
                  DEVELOPMENT TEST CATALOGUE - salaries are dev-only, not production values
                </span>
              )}
              {squadId && <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-bg-tertiary)] px-3 py-1 text-xs font-medium text-[var(--color-text-secondary)]">Saved team loaded</span>}
            </div>
          </div>

          {initialError && (
            <div className="card-glass mb-6 border-[var(--color-negative)] p-4" role="alert">
              <p className="text-sm font-semibold text-[var(--color-negative)]">
                {schemaMissing ? 'Database migration pending for five-tier coin catalogue' : 'Coin catalogue unavailable'}
              </p>
              <p className="mt-1 text-sm leading-relaxed text-[var(--color-text-secondary)]">{initialError}</p>
            </div>
          )}
          {initialWarning && !initialError && (
            <div className="card-glass mb-6 border-[var(--color-warning)] p-4 text-sm leading-relaxed text-[var(--color-warning)]" role="status">
              {initialWarning}
            </div>
          )}
          {dropped.length > 0 && (
            <div className="card-glass mb-6 border-[var(--color-warning)] p-4 text-sm leading-relaxed text-[var(--color-warning)]" role="status">
              Rankings have changed since you saved, so {dropped.join(', ')} {dropped.length === 1 ? 'no longer fits' : 'no longer fit'} your team. Fill the empty tiers and save again.
            </div>
          )}
          {state.message && (
            <div
              className={cn(
                'card-glass mb-6 p-4 text-sm leading-relaxed',
                state.ok ? 'border-[var(--color-positive)] text-[var(--color-positive)]' : 'border-[var(--color-negative)] text-[var(--color-negative)]'
              )}
              role="status"
            >
              {state.message}
              {state.ok && state.savedAt ? (
                <span className="text-[var(--color-text-tertiary)]"> (saved {new Date(state.savedAt).toLocaleString()})</span>
              ) : null}
            </div>
          )}
          {localError && (
            <div className="card-glass mb-6 border-[var(--color-negative)] p-4 text-sm leading-relaxed text-[var(--color-negative)]" role="alert">
              {localError}
            </div>
          )}

          <div id="tour-budget" className="card-glass mb-6 p-4 sm:p-5">
            <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium text-[var(--color-text-primary)]">Team budget</span>
                  <span className="font-mono font-semibold text-[var(--color-text-primary)]">{totalFP} / {budgetFp}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="text-[var(--color-text-tertiary)]">
                    Remaining{' '}
                    <span className={cn('font-mono', remainingFP >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]')}>
                      {remainingFP}
                    </span>
                  </span>
                  <span className="text-[var(--color-text-tertiary)]">
                    Tiers filled{' '}
                    <span className="font-mono text-[var(--color-text-primary)]">
                      {selectedCoinIds.length} / {TEAM_SIZE}
                    </span>
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={onSave}
                disabled={!canSave}
                className={cn('btn-primary w-full sm:w-auto', !canSave && 'cursor-not-allowed opacity-60')}
              >
                {isPending ? 'Saving...' : !authenticated ? 'Create account to save' : squadId ? 'Update Team' : 'Save Team'}
              </button>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--color-bg-tertiary)]">
              <div
                className={cn(
                  'h-full rounded-full transition-all duration-300',
                  remainingFP >= 0 ? 'bg-gradient-to-r from-emerald-500 to-emerald-600' : 'bg-gradient-to-r from-red-500 to-red-600'
                )}
                style={{ width: `${Math.min(100, budgetFp > 0 ? (totalFP / budgetFp) * 100 : 0)}%` }}
              />
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-[var(--color-text-muted)]">
              Every player gets the same {budgetFp} points for every team. Taking the top coin in every tier costs 525 (cheapest valid team costs 475), so you have to trade off. Performance points and USDC are tracked separately.
            </p>
          </div>

          {showErrors && blockingErrors.length > 0 && (
            <div className="card-glass mb-6 border-[var(--color-negative)] p-4" role="alert">
              <h3 className="mb-2 font-semibold text-[var(--color-negative)]">Team check</h3>
              <ul className="space-y-1 text-sm leading-relaxed text-[var(--color-text-secondary)]">
                {blockingErrors.map((e, i) => (
                  <li key={i}>- {e.message}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
            <div className="min-w-0">
              <div id="tour-categories" className="card-glass mb-6 p-4 sm:p-5">
                <div className="grid grid-cols-5 gap-1.5 sm:gap-2" role="tablist" aria-label="Tiers">
                  {TIERS.map((t) => {
                    const picked = picks[t.tier] ? coinById.get(picks[t.tier]!) : undefined;
                    const active = activeTier === t.tier && !search.trim();
                    return (
                      <button
                        key={t.tier}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          setSearch('');
                          setActiveTier(t.tier);
                        }}
                        className={cn(
                          'rounded-xl border px-1.5 py-2 text-center transition-colors sm:px-2.5',
                          active
                            ? 'border-[var(--color-accent)] bg-[var(--color-accent-muted)]'
                            : 'border-[var(--color-border)] bg-[var(--color-bg-secondary)] hover:border-[var(--color-border-strong)]'
                        )}
                      >
                        <div className="text-xs font-semibold text-[var(--color-text-primary)] sm:text-sm">Tier {t.tier}</div>
                        <div className="hidden text-[11px] text-[var(--color-text-tertiary)] sm:block">
                          Ranks {t.minRank}–{t.maxRank}
                        </div>
                        <div className={cn('mt-0.5 truncate text-[11px] font-medium', picked ? 'text-[var(--color-positive)]' : 'text-[var(--color-text-muted)]')}>
                          {picked ? `✓ ${picked.symbol}` : 'Empty'}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-4">
                  <label className="mb-2 block text-sm font-medium text-[var(--color-text-primary)]" htmlFor="coin-search">
                    Search all tiers
                  </label>
                  <input
                    id="coin-search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by name or symbol"
                    className="input w-full"
                  />
                </div>

                {!search.trim() && (() => {
                  const def = TIERS.find((t) => t.tier === activeTier)!;
                  return (
                    <p className="mt-3 text-sm text-[var(--color-text-secondary)]">
                      <span className="font-medium text-[var(--color-text-primary)]">Tier {def.tier}</span> · market-cap ranks {def.minRank}–{def.maxRank} · salaries {def.minSalary}–{def.maxSalary}
                    </p>
                  );
                })()}

                {coins.length === 0 && !initialError && (
                  <div className="mt-4 rounded-xl border border-[var(--color-border)] p-4 text-sm leading-relaxed text-[var(--color-text-secondary)]">
                    No tiered coins are available yet. Rankings load from live market data; in local development, load the dev test catalogue seed and enable the draft test catalogue flag.
                  </div>
                )}

                <div className="mt-3.5 grid gap-2.5 sm:grid-cols-2">
                  {visibleCoins.map((coin) => {
                    const selected = coin.tier != null && picks[coin.tier] === coin.id;
                    const tierTaken = coin.tier != null && !!picks[coin.tier] && !selected;
                    const affordable = selected || totalIfPicked(coin) <= budgetFp;
                    return (
                      <div
                        key={coin.id}
                        className={cn(
                          'flex items-center justify-between gap-3 rounded-xl border p-3 transition-colors sm:p-3.5',
                          selected ? 'border-[var(--color-accent)] bg-[var(--color-accent-muted)]' : 'border-[var(--color-border)] bg-[var(--color-bg-secondary)]',
                          !affordable && 'opacity-60'
                        )}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          {coin.iconUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={coin.iconUrl} alt="" className="h-8 w-8 shrink-0 rounded-full bg-white/5" loading="lazy" />
                          ) : (
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--color-bg-tertiary)] text-[10px] text-[var(--color-text-tertiary)]">
                              {coin.symbol.slice(0, 3)}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="truncate font-medium text-[var(--color-text-primary)]">
                              {coin.symbol} <span className="font-normal text-[var(--color-text-tertiary)]">{coin.name}</span>
                            </div>
                            <div className="mt-0.5 text-xs text-[var(--color-text-tertiary)]">
                              #{coin.gameRank ?? '—'} · Tier {coin.tier} · <span className="font-mono text-[var(--color-text-primary)]">{coin.fpPrice}</span>
                              {coin.isTest ? <span className="text-[var(--color-warning)]"> (DEV)</span> : null}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          className={cn('btn-sm shrink-0', selected ? 'btn-primary' : 'btn-outline', !affordable && 'cursor-not-allowed')}
                          disabled={selected || !affordable}
                          onClick={() => pickCoin(coin)}
                          aria-label={`${tierTaken ? 'Swap in' : 'Pick'} ${coin.symbol} for Tier ${coin.tier}`}
                        >
                          {selected ? 'Picked' : !affordable ? 'Over budget' : tierTaken ? 'Swap in' : 'Pick'}
                        </button>
                      </div>
                    );
                  })}
                  {search.trim() && visibleCoins.length === 0 && (
                    <p className="text-sm text-[var(--color-text-secondary)]">No coin in the top 100 matches “{search.trim()}”.</p>
                  )}
                </div>
                <p className="mt-4 text-xs leading-relaxed text-[var(--color-text-muted)]">
                  Tiers use market-cap rank among eligible coins (stablecoins and wrapped duplicates excluded) and refresh with live market data. A competition entry keeps the tiers and salaries it had when you joined. Salary model: {TIER_SALARY_VERSION}.
                </p>
                <p className="mt-1 text-xs leading-relaxed text-[var(--color-text-muted)]">{AUTOMATED_SCREENING_DISCLAIMER}</p>
              </div>
            </div>

            <div
              id="tour-review"
              data-squad-count={selectedCoinIds.length}
              data-squad-saved={squadId ? 'true' : 'false'}
              data-squad-valid={isComplete && validation.isValid ? 'true' : 'false'}
              className="card-glass h-fit p-4 sm:p-5 lg:sticky lg:top-24"
            >
              <h2 className="mb-3 font-semibold text-[var(--color-text-primary)]">Your Team</h2>
              <ul id="tour-captain-anchor" className="space-y-2">
                {TIERS.map((t) => {
                  const coin = picks[t.tier] ? coinById.get(picks[t.tier]!) : undefined;
                  const isCaptain = !!coin && captainCoinId === coin.id;
                  return (
                    <li
                      key={t.tier}
                      className={cn(
                        'rounded-lg border px-3 py-2',
                        coin ? 'border-[var(--color-border)]' : 'border-dashed border-[var(--color-border)]'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-medium uppercase tracking-wide text-[var(--color-text-tertiary)]">
                          Tier {t.tier} · {t.minRank}–{t.maxRank}
                        </span>
                        {coin && <span className="font-mono text-xs text-[var(--color-text-secondary)]">{coin.fpPrice}</span>}
                      </div>
                      {coin ? (
                        <div className="mt-1 flex items-center justify-between gap-2 text-sm">
                          <span className="truncate text-[var(--color-text-primary)]">
                            {coin.symbol} {isCaptain && <span className="text-[var(--color-warning)]">(Captain 2×)</span>}
                          </span>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setLocalError(null);
                                setCaptainCoinId(coin.id);
                              }}
                              className={cn(
                                'rounded border px-1.5 py-0.5 text-[11px]',
                                isCaptain ? 'border-[var(--color-warning)] text-[var(--color-warning)]' : 'border-[var(--color-border)] text-[var(--color-text-tertiary)]'
                              )}
                              aria-label={`Set ${coin.symbol} as captain`}
                            >
                              {isCaptain ? 'Captain' : 'Make captain'}
                            </button>
                            <button
                              type="button"
                              onClick={() => removeTier(t.tier)}
                              className="py-1 text-xs text-[var(--color-text-tertiary)] hover:text-[var(--color-negative)]"
                              aria-label={`Remove ${coin.symbol}`}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setSearch('');
                            setActiveTier(t.tier);
                          }}
                          className="mt-1 text-sm text-[var(--color-accent)]"
                        >
                          Pick a Tier {t.tier} coin →
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
              <div className="mt-4 space-y-1.5 border-t border-[var(--color-border)] pt-4 text-sm">
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--color-text-tertiary)]">Total</span>
                  <span className="font-mono text-[var(--color-text-primary)]">{totalFP} / {budgetFp}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--color-text-tertiary)]">Remaining</span>
                  <span className={cn('font-mono', remainingFP >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]')}>
                    {remainingFP}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--color-text-tertiary)]">Captain</span>
                  <span className="truncate text-[var(--color-text-primary)]">
                    {captainCoinId ? coinById.get(captainCoinId)?.symbol ?? 'None' : 'None'}
                  </span>
                </div>
              </div>
              <button
                id="tour-save-squad"
                type="button"
                onClick={onSave}
                disabled={!canSave}
                className={cn('btn-primary mt-4 w-full', !canSave && 'cursor-not-allowed opacity-60')}
              >
                {isPending ? 'Saving...' : !authenticated ? 'Create account to save' : squadId ? 'Update Team' : 'Save Team'}
              </button>
              <p className="mt-3 text-xs leading-relaxed text-[var(--color-text-muted)]">
                {!authenticated
                  ? 'Guest preview only — sign up to save your five-tier team and join competitions.'
                  : isComplete && validation.isValid
                    ? 'Team is valid and ready to save.'
                    : validation.missingTiers.length > 0
                      ? `Still needed: Tier ${validation.missingTiers.join(', ')}.`
                      : 'Choose a captain and stay within budget.'}
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

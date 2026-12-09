'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import { useFormState } from 'react-dom';
import { CATEGORIES, SQUAD_BUDGET_FP, SQUAD_MAX_SIZE, SQUAD_MIN_SIZE, type Coin } from '@/types';
import { validateSquad, calculateSquadFP, isSquadComplete } from '@/lib/squad-validation';
import { FP_PRICING_VERSION } from '@/lib/fp-pricing';
import { AUTOMATED_SCREENING_DISCLAIMER } from '@/lib/asset-screening';
import { AppHeader } from '@/components/app-header';
import { cn } from '@/lib/utils';
import { saveDraftSquadAction, type SaveDraftSquadState } from './actions';
import { ensureCatalogueCoinAction } from './catalogue-actions';
import type { DraftSquadRecord, SquadCatalogueMode } from '@backend/squad/data';

type CatalogueAsset = {
  provider: string;
  providerAssetId: string;
  symbol: string;
  name: string;
  imageUrl?: string | null;
  currentPriceUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  fpPrice: number | null;
  fpPricingVersion: string;
  eligibility: { eligible: boolean; reason: string | null };
};

const initialState: SaveDraftSquadState = { ok: false, message: '' };

export default function BuildSquadClient({
  initialConfigured,
  initialMode,
  initialCoins,
  initialDraftSquad,
  initialAvailableFp = SQUAD_BUDGET_FP,
  initialError,
}: {
  initialConfigured: boolean;
  initialMode: SquadCatalogueMode;
  initialCoins: Coin[];
  initialDraftSquad: DraftSquadRecord | null;
  initialAvailableFp?: number;
  initialError: string | null;
}) {
  const budgetFp = initialAvailableFp;
  const [selectedCoinIds, setSelectedCoinIds] = useState<string[]>(() => (initialDraftSquad?.coins ?? []).map((c) => c.coinId));
  const [substituteCoinIds, setSubstituteCoinIds] = useState<string[]>(() =>
    (initialDraftSquad?.coins ?? []).filter((c) => c.role === 'substitute').map((c) => c.coinId)
  );
  const [captainCoinId, setCaptainCoinId] = useState<string | null>(initialDraftSquad?.captainCoinId ?? null);
  const [squadId, setSquadId] = useState<string | null>(initialDraftSquad?.id ?? null);
  const [search, setSearch] = useState('');
  const [catalogueQuery, setCatalogueQuery] = useState('');
  const [catalogueCategory, setCatalogueCategory] = useState('');
  const [catalogueRankBand, setCatalogueRankBand] = useState('');
  const [cataloguePage, setCataloguePage] = useState(1);
  const [catalogueSort, setCatalogueSort] = useState('market_cap_desc');
  const [catalogue, setCatalogue] = useState<{assets: CatalogueAsset[]; hasMore: boolean; fetchedAt?: string; error?: string; loading: boolean}>({assets: [], hasMore: false, loading: false});
  const [state, formAction] = useFormState(saveDraftSquadAction, initialState);
  const [isPending, startTransition] = useTransition();
  const [localError, setLocalError] = useState<string | null>(null);
  const [coinsState, setCoinsState] = useState<Coin[]>(initialCoins);

  useEffect(() => {
    if (state.ok && state.squadId) {
      setSquadId(state.squadId);
      setLocalError(null);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('cfl-squad-saved', { detail: { squadId: state.squadId } }));
      }
    }
  }, [state]);

  const coins = coinsState;
  const validation = useMemo(
    () => validateSquad({ selectedCoinIds, captainCoinId, substituteCoinIds, availableCoins: coins, budgetFp }),
    [selectedCoinIds, captainCoinId, substituteCoinIds, coins, budgetFp]
  );
  const totalFP = useMemo(() => calculateSquadFP(selectedCoinIds, coins), [selectedCoinIds, coins]);
  const isComplete = isSquadComplete(selectedCoinIds, captainCoinId);
  const remainingFP = budgetFp - totalFP;
  const selectedSet = useMemo(() => new Set(selectedCoinIds), [selectedCoinIds]);
  const substituteSet = useMemo(() => new Set(substituteCoinIds), [substituteCoinIds]);

  const filteredCoins = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return coins;
    return coins.filter((c) => c.symbol.toLowerCase().includes(q) || c.name.toLowerCase().includes(q) || c.category.toLowerCase().includes(q));
  }, [coins, search]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setCatalogue((p) => ({ ...p, loading: true, error: undefined }));
      try {
        const params = new URLSearchParams({ page: String(cataloguePage), perPage: '20', sort: catalogueSort });
        if (catalogueQuery.trim()) params.set('q', catalogueQuery.trim());
        if (catalogueCategory) params.set('category', catalogueCategory);
        if (catalogueRankBand === 'top100') {
          params.set('minRank', '1');
          params.set('maxRank', '100');
        } else if (catalogueRankBand === '101_500') {
          params.set('minRank', '101');
          params.set('maxRank', '500');
        } else if (catalogueRankBand === '500plus') {
          params.set('minRank', '501');
        }
        const res = await fetch(`/api/market/catalogue?${params.toString()}`, { cache: 'no-store' });
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error || 'Failed to load market catalogue');
        if (!cancelled) setCatalogue({ assets: json.assets ?? [], hasMore: !!json.hasMore, fetchedAt: json.fetchedAt, loading: false });
      } catch (e) {
        if (!cancelled) setCatalogue({ assets: [], hasMore: false, loading: false, error: e instanceof Error ? e.message : 'Failed to load market catalogue' });
      }
    };
    load();
    return () => { cancelled = true; };
  }, [cataloguePage, catalogueSort, catalogueQuery, catalogueCategory, catalogueRankBand]);

  const addFromCatalogue = async (asset: CatalogueAsset) => {
    setLocalError(null);
    const existing = coinsState.find((c) => c.coingeckoId === asset.providerAssetId);
    if (existing) { toggleCoin(existing.id); return; }
    const res = await ensureCatalogueCoinAction(asset.providerAssetId);
    if (!res.ok || !res.coin) { setLocalError(res.message); return; }
    const coin: Coin = { ...res.coin, iconUrl: res.coin.iconUrl, fpPrice: res.coin.fpPrice };
    setCoinsState((prev) => prev.some((c) => c.id === coin.id) ? prev : [...prev, coin]);
    setSelectedCoinIds((prev) => {
      if (prev.includes(coin.id)) return prev;
      if (prev.length >= SQUAD_MAX_SIZE) { setLocalError(`Maximum squad size is ${SQUAD_MAX_SIZE} coins.`); return prev; }
      const nextTotal = totalFP + coin.fpPrice;
      if (nextTotal > SQUAD_BUDGET_FP) { setLocalError(`Adding ${coin.symbol} would exceed the ${SQUAD_BUDGET_FP} FP budget.`); return prev; }
      if (!captainCoinId) setCaptainCoinId(coin.id);
      return [...prev, coin.id];
    });
  };

  const toggleCoin = (coinId: string) => {
    setLocalError(null);
    setSelectedCoinIds((prev) => {
      if (prev.includes(coinId)) {
        const next = prev.filter((id) => id !== coinId);
        setSubstituteCoinIds((subs) => subs.filter((id) => id !== coinId));
        if (captainCoinId === coinId) {
          const nextStarter = next.find((id) => !substituteSet.has(id)) ?? next[0] ?? null;
          setCaptainCoinId(nextStarter);
        }
        return next;
      }
      if (prev.length >= SQUAD_MAX_SIZE) {
        setLocalError(`Maximum squad size is ${SQUAD_MAX_SIZE} coins.`);
        return prev;
      }
      const coin = coins.find((c) => c.id === coinId);
      const nextTotal = totalFP + (coin?.fpPrice ?? 0);
      if (nextTotal > SQUAD_BUDGET_FP) {
        setLocalError(`Adding ${coin?.symbol ?? 'this coin'} would exceed the ${SQUAD_BUDGET_FP} FP budget.`);
        return prev;
      }
      const next = [...prev, coinId];
      if (!captainCoinId) setCaptainCoinId(coinId);
      return next;
    });
  };

  const toggleSubstitute = (coinId: string) => {
    setLocalError(null);
    if (captainCoinId === coinId) {
      setLocalError('Your captain must be a starting character. Assign another captain before moving this coin to substitutes.');
      return;
    }
    setSubstituteCoinIds((prev) =>
      prev.includes(coinId) ? prev.filter((id) => id !== coinId) : [...prev, coinId]
    );
  };

  const selectCaptain = (coinId: string) => {
    setLocalError(null);
    setSubstituteCoinIds((prev) => prev.filter((id) => id !== coinId));
    setCaptainCoinId(coinId);
  };

  const onSave = () => {
    setLocalError(null);
    const result = validateSquad({ selectedCoinIds, captainCoinId, substituteCoinIds, availableCoins: coins, budgetFp });
    if (!result.isValid) {
      setLocalError(result.errors[0]?.message ?? 'Squad is not valid.');
      return;
    }
    const fd = new FormData();
    if (squadId) fd.set('squadId', squadId);
    fd.set('captainCoinId', captainCoinId!);
    for (const id of selectedCoinIds) fd.append('coinIds', id);
    for (const id of substituteCoinIds) fd.append('substituteCoinIds', id);
    startTransition(() => formAction(fd));
  };

  const canSave = initialConfigured && !initialError && coins.length > 0 && !isPending;

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader active="build-squad" />

      <main className="py-6 sm:pt-8 sm:pb-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="mb-6 sm:mb-8">
            <h1 className="page-title">Build Your Squad</h1>
            <p className="page-subtitle">
              Pick as many eligible cryptocurrencies as your {SQUAD_BUDGET_FP} FP squad budget allows (min {SQUAD_MIN_SIZE}, max {SQUAD_MAX_SIZE}). Choose one captain for a 2x performance multiplier.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {initialMode === 'test' && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-warning-bg)] px-3 py-1 text-xs font-medium text-[var(--color-warning)]">
                  DEVELOPMENT TEST CATALOGUE - FP values are dev-only, not production prices
                </span>
              )}
              {squadId && <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--color-bg-tertiary)] px-3 py-1 text-xs font-medium text-[var(--color-text-secondary)]">Saved draft loaded</span>}
            </div>
          </div>

          {initialError && <div className="card-glass mb-6 border-[var(--color-negative)] p-4" role="alert"><p className="text-sm font-medium text-[var(--color-negative)]">{initialError}</p></div>}
          {state.message && <div className={cn('card-glass mb-6 p-4 text-sm leading-relaxed', state.ok ? 'border-[var(--color-positive)] text-[var(--color-positive)]' : 'border-[var(--color-negative)] text-[var(--color-negative)]')} role="status">{state.message}{state.ok && state.savedAt ? <span className="text-[var(--color-text-tertiary)]"> (saved {new Date(state.savedAt).toLocaleString()})</span> : null}</div>}
          {localError && <div className="card-glass mb-6 border-[var(--color-negative)] p-4 text-sm leading-relaxed text-[var(--color-negative)]" role="alert">{localError}</div>}

          <div id="tour-budget" className="card-glass mb-6 p-4 sm:p-5">
            <div className="mb-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium text-[var(--color-text-primary)]">Squad Budget (FP)</span>
                  <span className="font-mono font-semibold text-[var(--color-text-primary)]">{totalFP} / {budgetFp} FP</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="text-[var(--color-text-tertiary)]">Remaining <span className={cn('font-mono', remainingFP >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]')}>{remainingFP >= 0 ? '+' : ''}{remainingFP} FP</span></span>
                  <span className="text-[var(--color-text-tertiary)]">Selected <span className="font-mono text-[var(--color-text-primary)]">{selectedCoinIds.length}</span></span>
                </div>
              </div>
              <button type="button" onClick={onSave} disabled={!canSave} className={cn('btn-primary w-full sm:w-auto', (!canSave) && 'opacity-60 cursor-not-allowed')}>{isPending ? 'Saving...' : squadId ? 'Update Squad' : 'Save Squad'}</button>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--color-bg-tertiary)]">
              <div className={cn('h-full rounded-full transition-all duration-300', remainingFP >= 0 ? 'bg-gradient-to-r from-emerald-500 to-emerald-600' : 'bg-gradient-to-r from-red-500 to-red-600')} style={{ width: `${Math.min(100, (totalFP / SQUAD_BUDGET_FP) * 100)}%` }} />
            </div>
            <p className="mt-2.5 text-xs leading-relaxed text-[var(--color-text-muted)]">FP budget is for squad building only. Performance points are tracked separately in your Points Wallet after competitions are scored.</p>
          </div>

          {validation && !validation.isValid && selectedCoinIds.length > 0 && (
            <div className="card-glass mb-6 border-[var(--color-negative)] p-4" role="alert">
              <h3 className="mb-2 font-semibold text-[var(--color-negative)]">Squad validation</h3>
              <ul className="space-y-1 text-sm leading-relaxed text-[var(--color-text-secondary)]">{validation.errors.map((e, i) => <li key={i}>- {e.message}</li>)}</ul>
            </div>
          )}

          <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
            <div className="min-w-0">
              <div id="tour-categories" className="card-glass mb-6 p-4 sm:p-5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                  <div className="min-w-0 flex-1">
                    <label className="mb-2 block text-sm font-medium text-[var(--color-text-primary)]" htmlFor="catalogue-search">Search live market catalogue</label>
                    <input id="catalogue-search" value={catalogueQuery} onChange={(e)=>{ setCataloguePage(1); setCatalogueQuery(e.target.value); }} placeholder="Search by name or symbol (server-side)" className="input w-full" />
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:flex sm:items-end">
                    <div className="sm:min-w-[120px]">
                      <label className="mb-2 block text-sm font-medium text-[var(--color-text-primary)]" htmlFor="catalogue-category">Category</label>
                      <select id="catalogue-category" className="input w-full" value={catalogueCategory} onChange={(e)=>{setCataloguePage(1); setCatalogueCategory(e.target.value);}}>
                        <option value="">All categories</option>
                        {CATEGORIES.map((cat) => (
                          <option key={cat} value={cat}>{cat}</option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:min-w-[130px]">
                      <label className="mb-2 block text-sm font-medium text-[var(--color-text-primary)]" htmlFor="catalogue-rank">MCap Rank</label>
                      <select id="catalogue-rank" className="input w-full" value={catalogueRankBand} onChange={(e)=>{setCataloguePage(1); setCatalogueRankBand(e.target.value);}}>
                        <option value="">All ranks</option>
                        <option value="top100">Top 100</option>
                        <option value="101_500">101 – 500</option>
                        <option value="500plus">500+</option>
                      </select>
                    </div>
                    <div className="col-span-2 sm:col-span-1 sm:min-w-[155px]">
                      <label className="mb-2 block text-sm font-medium text-[var(--color-text-primary)]" htmlFor="catalogue-sort">Sort</label>
                      <select id="catalogue-sort" className="input w-full" value={catalogueSort} onChange={(e)=>{setCataloguePage(1); setCatalogueSort(e.target.value);}}>
                        <option value="market_cap_desc">Market cap ↓</option>
                        <option value="market_cap_asc">Market cap ↑</option>
                        <option value="volume_desc">Volume ↓</option>
                        <option value="change_desc">24h change ↓</option>
                        <option value="change_asc">24h change ↑</option>
                      </select>
                    </div>
                  </div>
                </div>
                <p className="mt-2.5 text-xs leading-relaxed text-[var(--color-text-muted)]">Live/latest available market data via server-side provider. FP cost uses versioned market-cap formula ({FP_PRICING_VERSION}). {catalogue.fetchedAt ? `Fetched: ${new Date(catalogue.fetchedAt).toLocaleString()}` : ''}</p>
                <p className="mt-1 text-xs leading-relaxed text-[var(--color-text-muted)]">{AUTOMATED_SCREENING_DISCLAIMER}</p>
                {catalogue.error && <p className="mt-2 text-xs text-[var(--color-negative)]">{catalogue.error}</p>}
                <div className="mt-3.5 grid gap-2.5 sm:grid-cols-2">
                  {catalogue.loading && <div className="text-sm text-[var(--color-text-secondary)]">Loading market catalogue...</div>}
                  {!catalogue.loading && catalogue.assets.map((asset) => (
                    <div key={asset.providerAssetId} className="flex items-center justify-between gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-3 sm:p-3.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2"><span className="shrink-0 font-semibold text-[var(--color-text-primary)]">{asset.symbol}</span><span className="truncate text-xs text-[var(--color-text-tertiary)]">{asset.name}</span></div>
                        <div className="mt-1 text-xs leading-relaxed text-[var(--color-text-secondary)]">USD {asset.currentPriceUsd?.toLocaleString() ?? '—'} • MCap {asset.marketCapUsd ? `$${(asset.marketCapUsd/1_000_000_000).toFixed(2)}B` : '—'} • 24h {asset.change24hPct?.toFixed(2) ?? '—'}%</div>
                        <div className="mt-1 text-xs"><span className="font-mono text-[var(--color-text-primary)]">{asset.fpPrice ?? '—'} FP</span> {!asset.eligibility.eligible && <span className="text-[var(--color-warning)]">• {asset.eligibility.reason}</span>}</div>
                      </div>
                      <button type="button" className="btn-outline btn-sm shrink-0" disabled={!asset.eligibility.eligible || asset.fpPrice == null} onClick={() => addFromCatalogue(asset)}>Add</button>
                    </div>
                  ))}
                </div>
                <div className="mt-4 flex items-center gap-2.5">
                  <button type="button" className="btn-outline btn-sm" disabled={cataloguePage <= 1 || catalogue.loading} onClick={()=>setCataloguePage(p=>Math.max(1,p-1))}>Prev</button>
                  <span className="text-xs text-[var(--color-text-tertiary)]">Page {cataloguePage}</span>
                  <button type="button" className="btn-outline btn-sm" disabled={!catalogue.hasMore || catalogue.loading} onClick={()=>setCataloguePage(p=>p+1)}>Next</button>
                </div>
              </div>

              <div id="tour-captain-anchor" className="mb-4">
                <label className="mb-2 block text-sm font-medium text-[var(--color-text-primary)]" htmlFor="coin-search">Filter selected/available coins</label>
                <input id="coin-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter by name, symbol, or category" className="input w-full" />
              </div>
              {coins.length === 0 && !initialError && (
                <div className="card-glass p-5 text-sm leading-relaxed text-[var(--color-text-secondary)] sm:p-6">No eligible coins are available. In local development, load the dev test catalogue seed and enable the draft test catalogue flag.</div>
              )}
              <div className="grid gap-3 sm:grid-cols-2">
                {filteredCoins.map((coin) => {
                  const selected = selectedSet.has(coin.id);
                  const isCaptain = captainCoinId === coin.id;
                  const canAfford = selected || (totalFP + coin.fpPrice <= SQUAD_BUDGET_FP && selectedCoinIds.length < SQUAD_MAX_SIZE);
                  return (
                    <div key={coin.id} className={cn('rounded-xl border p-3 transition-colors sm:p-3.5', selected ? 'border-[var(--color-accent)] bg-[var(--color-accent-muted)]' : 'border-[var(--color-border)] bg-[var(--color-bg-secondary)]', !canAfford && !selected && 'opacity-60')}>
                      <div className="flex items-start justify-between gap-2.5 sm:gap-3">
                        <button type="button" onClick={() => toggleCoin(coin.id)} className="flex min-w-0 flex-1 items-center gap-2.5 text-left sm:gap-3">
                          {coin.iconUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={coin.iconUrl} alt="" className="h-9 w-9 shrink-0 rounded-full bg-white/5" loading="lazy" />
                          ) : <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--color-bg-tertiary)] text-xs text-[var(--color-text-tertiary)]">{coin.symbol.slice(0, 3)}</div>}
                          <div className="min-w-0">
                            <div className="truncate font-medium text-[var(--color-text-primary)]">{coin.symbol} <span className="font-normal text-[var(--color-text-tertiary)]">{coin.name}</span></div>
                            <div className="mt-0.5 text-xs text-[var(--color-text-tertiary)]">{coin.category} • <span className="font-mono">{coin.fpPrice} FP</span> {coin.isTest ? <span className="text-[var(--color-warning)]">(DEV)</span> : null}</div>
                          </div>
                        </button>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <span className={cn('whitespace-nowrap rounded-full px-2 py-0.5 text-xs', selected ? 'bg-[var(--color-positive-bg)] text-[var(--color-positive)]' : 'bg-[var(--color-bg-tertiary)] text-[var(--color-text-tertiary)]')}>{selected ? 'Selected' : canAfford ? 'Add' : 'Over budget'}</span>
                          <button type="button" onClick={() => selected && selectCaptain(coin.id)} disabled={!selected} className={cn('min-h-[30px] whitespace-nowrap rounded-lg border px-2 py-1 text-xs', isCaptain ? 'border-[var(--color-warning)] text-[var(--color-warning)]' : 'border-[var(--color-border)] text-[var(--color-text-tertiary)]', !selected && 'opacity-40 cursor-not-allowed')} aria-label={`Set ${coin.symbol} as captain`}>
                            {isCaptain ? 'Captain 2x' : 'Captain'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div
              id="tour-review"
              data-squad-count={selectedCoinIds.length}
              data-squad-saved={squadId ? 'true' : 'false'}
              data-squad-valid={isComplete && validation.isValid ? 'true' : 'false'}
              className="card-glass h-fit p-4 sm:p-5 lg:sticky lg:top-24"
            >
              <h2 className="mb-3 font-semibold text-[var(--color-text-primary)]">Selected Squad</h2>
              {selectedCoinIds.length === 0 ? (
                <p className="text-sm leading-relaxed text-[var(--color-text-secondary)]">No coins selected yet. Add coins until your budget is used how you want.</p>
              ) : (
                <ul className="space-y-2.5">
                  {selectedCoinIds.map((id) => {
                    const coin = coins.find((c) => c.id === id);
                    if (!coin) return null;
                    const isCaptain = captainCoinId === id;
                    const isSub = substituteSet.has(id);
                    return (
                      <li key={id} className="flex items-center justify-between gap-2 text-sm">
                        <div className="min-w-0">
                          <div className="truncate text-[var(--color-text-primary)]">
                            {coin.symbol}{' '}
                            {isCaptain && <span className="text-[var(--color-warning)]">(Captain 2x)</span>}
                            {isSub && <span className="text-xs text-[var(--color-text-tertiary)]">(Reserve)</span>}
                          </div>
                          <div className="font-mono text-xs text-[var(--color-text-tertiary)]">{coin.fpPrice} FP</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => toggleSubstitute(id)}
                            disabled={isCaptain}
                            className={cn(
                              'rounded border px-1.5 py-0.5 text-[11px]',
                              isSub
                                ? 'border-[var(--color-accent)] text-[var(--color-accent)]'
                                : 'border-[var(--color-border)] text-[var(--color-text-tertiary)]',
                              isCaptain && 'opacity-40 cursor-not-allowed'
                            )}
                          >
                            {isSub ? 'Sub' : 'Starter'}
                          </button>
                          <button type="button" onClick={() => toggleCoin(id)} className="py-1 text-xs text-[var(--color-text-tertiary)] hover:text-[var(--color-negative)]">Remove</button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="mt-4 space-y-1.5 border-t border-[var(--color-border)] pt-4 text-sm">
                <div className="flex justify-between gap-2"><span className="text-[var(--color-text-tertiary)]">Total FP</span><span className="font-mono text-[var(--color-text-primary)]">{totalFP}</span></div>
                <div className="flex justify-between gap-2"><span className="text-[var(--color-text-tertiary)]">Remaining</span><span className={cn('font-mono', remainingFP >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]')}>{remainingFP}</span></div>
                <div className="flex justify-between gap-2"><span className="text-[var(--color-text-tertiary)]">Starters / Reserves</span><span className="font-mono text-[var(--color-text-primary)]">{validation.starterCount} / {validation.substituteCount}</span></div>
                <div className="flex justify-between gap-2"><span className="text-[var(--color-text-tertiary)]">Captain</span><span className="truncate text-[var(--color-text-primary)]">{coins.find(c => c.id === captainCoinId)?.symbol ?? 'None'}</span></div>
              </div>
              <button id="tour-save-squad" type="button" onClick={onSave} disabled={!canSave} className={cn('btn-primary mt-4 w-full', (!canSave) && 'opacity-60 cursor-not-allowed')}>{isPending ? 'Saving...' : squadId ? 'Update Squad' : 'Save Squad'}</button>
              <p className="mt-3 text-xs leading-relaxed text-[var(--color-text-muted)]">{isComplete && validation.isValid ? 'Squad is valid and ready to save.' : 'Select coins within budget and choose a captain.'}</p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

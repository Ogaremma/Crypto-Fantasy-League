'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useFormState } from 'react-dom';
import { SQUAD_BUDGET_FP, SQUAD_MAX_SIZE, SQUAD_MIN_SIZE, type Coin } from '@/types';
import { validateSquad, calculateSquadFP, isSquadComplete } from '@/lib/squad-validation';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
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
  initialError,
}: {
  initialConfigured: boolean;
  initialMode: SquadCatalogueMode;
  initialCoins: Coin[];
  initialDraftSquad: DraftSquadRecord | null;
  initialError: string | null;
}) {
  const [selectedCoinIds, setSelectedCoinIds] = useState<string[]>(() => (initialDraftSquad?.coins ?? []).map((c) => c.coinId));
  const [captainCoinId, setCaptainCoinId] = useState<string | null>(initialDraftSquad?.captainCoinId ?? null);
  const [squadId, setSquadId] = useState<string | null>(initialDraftSquad?.id ?? null);
  const [search, setSearch] = useState('');
  const [catalogueQuery, setCatalogueQuery] = useState('');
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
    }
  }, [state]);

  const coins = coinsState;
  const validation = useMemo(() => validateSquad({ selectedCoinIds, captainCoinId, availableCoins: coins }), [selectedCoinIds, captainCoinId, coins]);
  const totalFP = useMemo(() => calculateSquadFP(selectedCoinIds, coins), [selectedCoinIds, coins]);
  const isComplete = isSquadComplete(selectedCoinIds, captainCoinId);
  const remainingFP = SQUAD_BUDGET_FP - totalFP;
  const selectedSet = useMemo(() => new Set(selectedCoinIds), [selectedCoinIds]);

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
  }, [cataloguePage, catalogueSort, catalogueQuery]);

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
        if (captainCoinId === coinId) setCaptainCoinId(next[0] ?? null);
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

  const onSave = () => {
    setLocalError(null);
    const result = validateSquad({ selectedCoinIds, captainCoinId, availableCoins: coins });
    if (!result.isValid) {
      setLocalError(result.errors[0]?.message ?? 'Squad is not valid.');
      return;
    }
    const fd = new FormData();
    if (squadId) fd.set('squadId', squadId);
    fd.set('captainCoinId', captainCoinId!);
    for (const id of selectedCoinIds) fd.append('coinIds', id);
    startTransition(() => formAction(fd));
  };

  const canSave = initialConfigured && !initialError && coins.length > 0 && !isPending;

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <header className="sticky top-0 z-50 glass border-b border-[var(--color-border)]">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between">
            <Link href="/" className="flex items-center gap-3" aria-label="Crypto Fantasy League Home">
              <span className="font-bold text-xl tracking-tight">Crypto Fantasy League</span>
            </Link>
            <nav className="hidden md:flex items-center gap-6">
              <Link href="/dashboard" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Dashboard</Link>
              <Link href="/competitions" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Competitions</Link>
              <Link href="/build-squad" className="text-sm font-medium text-[var(--color-text-primary)] font-semibold">Build Squad</Link>
              <Link href="/leaderboard" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Leaderboard</Link>
            </nav>
            <div className="flex items-center gap-3"><ThemeToggleCompact /><AccountNav /></div>
          </div>
        </div>
      </header>

      <main className="pt-8 pb-16">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="mb-8">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-text-primary)] mb-2">Build Your Squad</h1>
            <p className="text-[var(--color-text-secondary)]">
              Pick as many eligible cryptocurrencies as your {SQUAD_BUDGET_FP} FP squad budget allows (min {SQUAD_MIN_SIZE}, max {SQUAD_MAX_SIZE}). Choose one captain for a 2x performance multiplier.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {initialMode === 'test' && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--color-warning-bg)] text-[var(--color-warning)] text-xs font-medium">
                  DEVELOPMENT TEST CATALOGUE - FP values are dev-only, not production prices
                </span>
              )}
              {squadId && <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--color-bg-tertiary)] text-[var(--color-text-secondary)] text-xs font-medium">Saved draft loaded</span>}
            </div>
          </div>

          {initialError && <div className="card-glass border-[var(--color-negative)] p-4 mb-6" role="alert"><p className="text-sm text-[var(--color-negative)] font-medium">{initialError}</p></div>}
          {state.message && <div className={cn('mb-6 card-glass p-4 text-sm', state.ok ? 'border-[var(--color-positive)] text-[var(--color-positive)]' : 'border-[var(--color-negative)] text-[var(--color-negative)]')} role="status">{state.message}{state.ok && state.savedAt ? <span className="text-[var(--color-text-tertiary)]"> (saved {new Date(state.savedAt).toLocaleString()})</span> : null}</div>}
          {localError && <div className="mb-6 card-glass border-[var(--color-negative)] p-4 text-sm text-[var(--color-negative)]" role="alert">{localError}</div>}

          <div className="card-glass p-4 mb-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-3">
              <div>
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-medium text-[var(--color-text-primary)]">Squad Budget (FP)</span>
                  <span className="font-mono text-[var(--color-text-primary)]">{totalFP} / {SQUAD_BUDGET_FP} FP</span>
                </div>
                <div className="flex items-center gap-3 text-sm mt-1">
                  <span className="text-[var(--color-text-tertiary)]">Remaining <span className={cn('font-mono', remainingFP >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]')}>{remainingFP >= 0 ? '+' : ''}{remainingFP} FP</span></span>
                  <span className="text-[var(--color-text-tertiary)]">Selected <span className="font-mono text-[var(--color-text-primary)]">{selectedCoinIds.length}</span></span>
                </div>
              </div>
              <button type="button" onClick={onSave} disabled={!canSave} className={cn('btn-primary', (!canSave) && 'opacity-60 cursor-not-allowed')}>{isPending ? 'Saving...' : squadId ? 'Update Squad' : 'Save Squad'}</button>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--color-bg-tertiary)] overflow-hidden">
              <div className={cn('h-full rounded-full transition-all duration-300', remainingFP >= 0 ? 'bg-gradient-to-r from-emerald-500 to-emerald-600' : 'bg-gradient-to-r from-red-500 to-red-600')} style={{ width: `${Math.min(100, (totalFP / SQUAD_BUDGET_FP) * 100)}%` }} />
            </div>
            <p className="mt-2 text-xs text-[var(--color-text-muted)]">FP budget is for squad building only. Performance points are tracked separately in your Points Wallet after competitions are scored.</p>
          </div>

          {validation && !validation.isValid && selectedCoinIds.length > 0 && (
            <div className="card-glass border-[var(--color-negative)] p-4 mb-6" role="alert">
              <h3 className="font-semibold text-[var(--color-negative)] mb-2">Squad validation</h3>
              <ul className="space-y-1 text-sm text-[var(--color-text-secondary)]">{validation.errors.map((e, i) => <li key={i}>- {e.message}</li>)}</ul>
            </div>
          )}

          <div className="grid lg:grid-cols-[1fr_320px] gap-6">
            <div>
              <div className="mb-6 card-glass p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                  <div className="flex-1">
                    <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-2" htmlFor="catalogue-search">Search live market catalogue</label>
                    <input id="catalogue-search" value={catalogueQuery} onChange={(e)=>{ setCataloguePage(1); setCatalogueQuery(e.target.value); }} placeholder="Search cryptocurrencies (server-side)" className="input w-full" />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-2" htmlFor="catalogue-sort">Sort</label>
                    <select id="catalogue-sort" className="input" value={catalogueSort} onChange={(e)=>{setCataloguePage(1); setCatalogueSort(e.target.value);}}>
                      <option value="market_cap_desc">Market cap ↓</option>
                      <option value="market_cap_asc">Market cap ↑</option>
                      <option value="volume_desc">Volume ↓</option>
                      <option value="change_desc">24h change ↓</option>
                      <option value="change_asc">24h change ↑</option>
                    </select>
                  </div>
                </div>
                <p className="text-xs text-[var(--color-text-muted)] mt-2">Live/latest available market data via server-side provider. FP cost uses versioned market-cap formula ({'{'}mcap_log_v1{'}'}). {catalogue.fetchedAt ? `Fetched: ${new Date(catalogue.fetchedAt).toLocaleString()}` : ''}</p>
                {catalogue.error && <p className="text-xs text-[var(--color-negative)] mt-2">{catalogue.error}</p>}
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {catalogue.loading && <div className="text-sm text-[var(--color-text-secondary)]">Loading market catalogue...</div>}
                  {!catalogue.loading && catalogue.assets.map((asset) => (
                    <div key={asset.providerAssetId} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2"><span className="font-semibold text-[var(--color-text-primary)]">{asset.symbol}</span><span className="text-xs text-[var(--color-text-tertiary)] truncate">{asset.name}</span></div>
                        <div className="text-xs text-[var(--color-text-secondary)] mt-1">USD {asset.currentPriceUsd?.toLocaleString() ?? '—'} • MCap {asset.marketCapUsd ? `$${(asset.marketCapUsd/1_000_000_000).toFixed(2)}B` : '—'} • 24h {asset.change24hPct?.toFixed(2) ?? '—'}%</div>
                        <div className="text-xs mt-1"><span className="font-mono text-[var(--color-text-primary)]">{asset.fpPrice ?? '—'} FP</span> {!asset.eligibility.eligible && <span className="text-[var(--color-warning)]">• {asset.eligibility.reason}</span>}</div>
                      </div>
                      <button type="button" className="btn-outline btn-sm" disabled={!asset.eligibility.eligible || asset.fpPrice == null} onClick={() => addFromCatalogue(asset)}>Add</button>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <button type="button" className="btn-outline btn-sm" disabled={cataloguePage <= 1 || catalogue.loading} onClick={()=>setCataloguePage(p=>Math.max(1,p-1))}>Prev</button>
                  <span className="text-xs text-[var(--color-text-tertiary)]">Page {cataloguePage}</span>
                  <button type="button" className="btn-outline btn-sm" disabled={!catalogue.hasMore || catalogue.loading} onClick={()=>setCataloguePage(p=>p+1)}>Next</button>
                </div>
              </div>

              <div className="mb-4">
                <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-2" htmlFor="coin-search">Filter selected/available coins</label>
                <input id="coin-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter by name, symbol, or category" className="input w-full" />
              </div>
              {coins.length === 0 && !initialError && (
                <div className="card-glass p-6 text-sm text-[var(--color-text-secondary)]">No eligible coins are available. In local development, load the dev test catalogue seed and enable the draft test catalogue flag.</div>
              )}
              <div className="grid sm:grid-cols-2 gap-3">
                {filteredCoins.map((coin) => {
                  const selected = selectedSet.has(coin.id);
                  const isCaptain = captainCoinId === coin.id;
                  const canAfford = selected || (totalFP + coin.fpPrice <= SQUAD_BUDGET_FP && selectedCoinIds.length < SQUAD_MAX_SIZE);
                  return (
                    <div key={coin.id} className={cn('rounded-xl border p-3 transition-colors', selected ? 'border-[var(--color-accent)] bg-[var(--color-accent-muted)]' : 'border-[var(--color-border)] bg-[var(--color-bg-secondary)]', !canAfford && !selected && 'opacity-60')}>
                      <div className="flex items-start justify-between gap-3">
                        <button type="button" onClick={() => toggleCoin(coin.id)} className="flex items-center gap-3 text-left min-w-0 flex-1">
                          {coin.iconUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={coin.iconUrl} alt="" className="w-9 h-9 rounded-full bg-white/5" loading="lazy" />
                          ) : <div className="w-9 h-9 rounded-full bg-[var(--color-bg-tertiary)] flex items-center justify-center text-xs text-[var(--color-text-tertiary)]">{coin.symbol.slice(0, 3)}</div>}
                          <div className="min-w-0">
                            <div className="font-medium text-[var(--color-text-primary)] truncate">{coin.symbol} <span className="text-[var(--color-text-tertiary)] font-normal">{coin.name}</span></div>
                            <div className="text-xs text-[var(--color-text-tertiary)]">{coin.category} • <span className="font-mono">{coin.fpPrice} FP</span> {coin.isTest ? <span className="text-[var(--color-warning)]">(DEV)</span> : null}</div>
                          </div>
                        </button>
                        <div className="flex flex-col items-end gap-2">
                          <span className={cn('text-xs px-2 py-1 rounded-full', selected ? 'bg-[var(--color-positive-bg)] text-[var(--color-positive)]' : 'bg-[var(--color-bg-tertiary)] text-[var(--color-text-tertiary)]')}>{selected ? 'Selected' : canAfford ? 'Add' : 'Over budget'}</span>
                          <button type="button" onClick={() => selected && setCaptainCoinId(coin.id)} disabled={!selected} className={cn('text-xs px-2 py-1 rounded-lg border', isCaptain ? 'border-[var(--color-warning)] text-[var(--color-warning)]' : 'border-[var(--color-border)] text-[var(--color-text-tertiary)]', !selected && 'opacity-40 cursor-not-allowed')} aria-label={`Set ${coin.symbol} as captain`}>
                            {isCaptain ? 'Captain 2x' : 'Captain'}
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="card-glass p-5 h-fit">
              <h2 className="font-semibold text-[var(--color-text-primary)] mb-3">Selected Squad</h2>
              {selectedCoinIds.length === 0 ? (
                <p className="text-sm text-[var(--color-text-secondary)]">No coins selected yet. Add coins until your budget is used how you want.</p>
              ) : (
                <ul className="space-y-2">
                  {selectedCoinIds.map((id) => {
                    const coin = coins.find((c) => c.id === id);
                    if (!coin) return null;
                    const isCaptain = captainCoinId === id;
                    return (
                      <li key={id} className="flex items-center justify-between gap-2 text-sm">
                        <div className="min-w-0">
                          <div className="text-[var(--color-text-primary)] truncate">{coin.symbol} {isCaptain && <span className="text-[var(--color-warning)]">(Captain)</span>}</div>
                          <div className="text-xs text-[var(--color-text-tertiary)] font-mono">{coin.fpPrice} FP</div>
                        </div>
                        <button type="button" onClick={() => toggleCoin(id)} className="text-xs text-[var(--color-text-tertiary)] hover:text-[var(--color-negative)]">Remove</button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <div className="mt-4 pt-4 border-t border-[var(--color-border)] text-sm space-y-1">
                <div className="flex justify-between"><span className="text-[var(--color-text-tertiary)]">Total FP</span><span className="font-mono text-[var(--color-text-primary)]">{totalFP}</span></div>
                <div className="flex justify-between"><span className="text-[var(--color-text-tertiary)]">Remaining</span><span className={cn('font-mono', remainingFP >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]')}>{remainingFP}</span></div>
                <div className="flex justify-between"><span className="text-[var(--color-text-tertiary)]">Captain</span><span className="text-[var(--color-text-primary)]">{coins.find(c => c.id === captainCoinId)?.symbol ?? 'None'}</span></div>
              </div>
              <button type="button" onClick={onSave} disabled={!canSave} className={cn('btn-primary w-full mt-4', (!canSave) && 'opacity-60 cursor-not-allowed')}>{isPending ? 'Saving...' : squadId ? 'Update Squad' : 'Save Squad'}</button>
              <p className="mt-3 text-xs text-[var(--color-text-muted)]">{isComplete && validation.isValid ? 'Squad is valid and ready to save.' : 'Select coins within budget and choose a captain.'}</p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

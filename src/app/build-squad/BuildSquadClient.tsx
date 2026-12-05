'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useFormState } from 'react-dom';
import { CATEGORIES, SQUAD_BUDGET_FP, type Coin, type CoinCategory } from '@/types';
import { validateSquad, calculateSquadFP, isSquadComplete } from '@/lib/squad-validation';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
import { cn } from '@/lib/utils';
import { saveDraftSquadAction, type SaveDraftSquadState } from './actions';
import type { DraftSquadRecord, SquadCatalogueMode } from '@backend/squad/data';

const CATEGORY_INFO: Record<CoinCategory, { icon: React.ReactNode; description: string }> = {
  L1: { icon: <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" /></svg>, description: 'Base layer blockchains' },
  L2: { icon: <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>, description: 'Scaling solutions' },
  DeFi: { icon: <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>, description: 'Decentralized finance protocols' },
  Gaming: { icon: <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 15l-2 5L9 9l11 4-5 2zm0 0l5 5M7.188 2.239l.777 2.897M5.136 7.965l-2.898-.777M13.95 4.05l-2.122 2.122m-5.657 5.656l-2.12 2.122" /></svg>, description: 'Blockchain gaming & metaverse' },
  RWA: { icon: <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /></svg>, description: 'Real world asset tokenization' },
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
  const [selectedCoins, setSelectedCoins] = useState<Map<CoinCategory, string>>(() => {
    const m = new Map<CoinCategory, string>();
    for (const c of initialDraftSquad?.coins ?? []) m.set(c.category, c.coinId);
    return m;
  });
  const [captainCoinId, setCaptainCoinId] = useState<string | null>(initialDraftSquad?.captainCoinId ?? null);
  const [squadId, setSquadId] = useState<string | null>(initialDraftSquad?.id ?? null);
  const [state, formAction] = useFormState(saveDraftSquadAction, initialState);
  const [isPending, startTransition] = useTransition();
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (state.ok && state.squadId) {
      setSquadId(state.squadId);
      setLocalError(null);
    }
  }, [state]);

  const coins = initialCoins;
  const validation = useMemo(() => validateSquad({ selectedCoins, captainCoinId, availableCoins: coins }), [selectedCoins, captainCoinId, coins]);
  const totalFP = useMemo(() => calculateSquadFP(selectedCoins, coins), [selectedCoins, coins]);
  const isComplete = isSquadComplete(selectedCoins, captainCoinId);
  const remainingFP = SQUAD_BUDGET_FP - totalFP;

  const handleCoinSelect = (category: CoinCategory, coinId: string) => {
    const next = new Map(selectedCoins);
    next.set(category, coinId);
    if (captainCoinId === coinId) setCaptainCoinId(null);
    if (captainCoinId && !Array.from(next.values()).includes(captainCoinId)) setCaptainCoinId(null);
    setSelectedCoins(next);
  };

  const handleCaptainSelect = (coinId: string) => {
    if (Array.from(selectedCoins.values()).includes(coinId)) setCaptainCoinId(coinId);
  };

  const onSave = () => {
    setLocalError(null);
    const result = validateSquad({ selectedCoins, captainCoinId, availableCoins: coins });
    if (!result.isValid) {
      setLocalError(result.errors[0]?.message ?? 'Squad is not valid.');
      return;
    }
    const fd = new FormData();
    if (squadId) fd.set('squadId', squadId);
    fd.set('captainCoinId', captainCoinId!);
    for (const id of Array.from(selectedCoins.values())) fd.append('coinIds', id);
    startTransition(() => formAction(fd));
  };

  const canSave = initialConfigured && !initialError && coins.length > 0 && !isPending;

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
              <Link href="/competitions" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Competitions</Link>
              <Link href="/build-squad" className="text-sm font-medium text-[var(--color-text-primary)] font-semibold">Build Squad</Link>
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
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <div className="mb-8">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-text-primary)] mb-2">Build Your Squad</h1>
            <p className="text-[var(--color-text-secondary)]">Select exactly one coin from each category. Total budget: 700 FP. Choose a captain for 2x score.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {initialMode === 'test' && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--color-warning-bg)] text-[var(--color-warning)] text-xs font-medium">
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-warning)]" aria-hidden="true"></span>
                  DEVELOPMENT TEST CATALOGUE - FP values are dev-only, not production prices
                </span>
              )}
              {initialMode === 'production' && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--color-accent-muted)] text-[var(--color-accent)] text-xs font-medium">Production catalogue</span>
              )}
              {squadId && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--color-bg-tertiary)] text-[var(--color-text-secondary)] text-xs font-medium">Saved draft loaded</span>
              )}
            </div>
          </div>

          {initialError && (
            <div className="card-glass border-[var(--color-negative)] p-4 mb-6" role="alert">
              <p className="text-sm text-[var(--color-negative)] font-medium">{initialError}</p>
            </div>
          )}

          {state.message && (
            <div className={cn('mb-6 card-glass p-4 text-sm', state.ok ? 'border-[var(--color-positive)] text-[var(--color-positive)]' : 'border-[var(--color-negative)] text-[var(--color-negative)]')} role="status">
              {state.message}{state.ok && state.savedAt ? <span className="text-[var(--color-text-tertiary)]"> (saved {new Date(state.savedAt).toLocaleString()})</span> : null}
            </div>
          )}
          {localError && (
            <div className="mb-6 card-glass border-[var(--color-negative)] p-4 text-sm text-[var(--color-negative)]" role="alert">{localError}</div>
          )}

          <div id="tour-budget" className="card-glass p-4 mb-8 animate-fade-in">
            <div className="flex items-center justify-between mb-3">
              <div>
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-medium text-[var(--color-text-primary)]">Budget Used</span>
                  <span className="font-mono text-[var(--color-text-primary)]">{totalFP} / {SQUAD_BUDGET_FP} FP</span>
                </div>
                <div className="flex items-center gap-2 text-sm mt-1">
                  <span className="text-[var(--color-text-tertiary)]">Remaining</span>
                  <span className={cn('font-mono', remainingFP >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]')}>{remainingFP >= 0 ? '+' : ''}{remainingFP} FP</span>
                </div>
              </div>
              <button type="button" onClick={onSave} disabled={!canSave} className={cn('btn-primary', (!canSave) && 'opacity-60 cursor-not-allowed')}>
                {isPending ? 'Saving...' : squadId ? 'Update Squad' : 'Save Squad'}
              </button>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--color-bg-tertiary)] overflow-hidden">
              <div className={cn('h-full rounded-full transition-all duration-300', remainingFP >= 0 ? 'bg-gradient-to-r from-emerald-500 to-emerald-600' : 'bg-gradient-to-r from-red-500 to-red-600')} style={{ width: `${Math.min(100, (totalFP / SQUAD_BUDGET_FP) * 100)}%` }} />
            </div>
          </div>

          {validation && !validation.isValid && selectedCoins.size > 0 && (
            <div className="card-glass border-[var(--color-negative)] p-4 mb-8" role="alert">
              <h3 className="font-semibold text-[var(--color-negative)] mb-2">Squad validation</h3>
              <ul className="space-y-1 text-sm text-[var(--color-text-secondary)]">
                {validation.errors.map((error, i) => <li key={i}>- {error.message}</li>)}
              </ul>
            </div>
          )}

          {coins.length === 0 && !initialError && (
            <div className="card-glass p-6 mb-8 text-sm text-[var(--color-text-secondary)]">
              No eligible coins are available. Production coins remain inactive/unpriced until approved. In local development, load the dev test catalogue seed and enable the draft test catalogue flag.
            </div>
          )}

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {CATEGORIES.map((category) => {
              const categoryCoins = coins.filter((c) => c.category === category);
              const selectedCoinId = selectedCoins.get(category);
              const isCategoryComplete = !!selectedCoinId;
              const categoryInfo = CATEGORY_INFO[category];
              return (
                <div key={category} className={cn('card-glass card-hover p-6 transition-all duration-300', isCategoryComplete ? 'ring-2 ring-[var(--color-positive)]' : '')}>
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)]">{categoryInfo.icon}</div>
                      <div>
                        <div className="font-semibold text-[var(--color-text-primary)]">{category}</div>
                        <div className="text-xs text-[var(--color-text-tertiary)]">{categoryInfo.description}</div>
                      </div>
                    </div>
                    <span className={cn('text-xs px-2 py-1 rounded-full', isCategoryComplete ? 'bg-[var(--color-positive-bg)] text-[var(--color-positive)]' : 'bg-[var(--color-bg-tertiary)] text-[var(--color-text-tertiary)]')}>{isCategoryComplete ? 'Selected' : 'Required'}</span>
                  </div>
                  <div className="space-y-2">
                    {categoryCoins.map((coin) => {
                      const selected = selectedCoinId === coin.id;
                      const isCaptain = captainCoinId === coin.id;
                      return (
                        <div key={coin.id} className={cn('rounded-xl border p-3', selected ? 'border-[var(--color-accent)] bg-[var(--color-accent-muted)]' : 'border-[var(--color-border)] bg-[var(--color-bg-secondary)]')}>
                          <div className="flex items-center justify-between gap-3">
                            <button type="button" onClick={() => handleCoinSelect(category, coin.id)} className="flex items-center gap-3 text-left min-w-0 flex-1">
                              {coin.iconUrl ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={coin.iconUrl} alt="" className="w-8 h-8 rounded-full bg-white/5" loading="lazy" />
                              ) : <div className="w-8 h-8 rounded-full bg-[var(--color-bg-tertiary)]" />}
                              <div className="min-w-0">
                                <div className="font-medium text-[var(--color-text-primary)] truncate">{coin.symbol} <span className="text-[var(--color-text-tertiary)] font-normal">{coin.name}</span></div>
                                <div className="text-xs text-[var(--color-text-tertiary)] font-mono">{coin.fpPrice} FP {coin.isTest ? <span className="text-[var(--color-warning)]">(DEV)</span> : null}</div>
                              </div>
                            </button>
                            <button type="button" onClick={() => handleCaptainSelect(coin.id)} disabled={!selected} className={cn('text-xs px-2 py-1 rounded-lg border', isCaptain ? 'border-[var(--color-warning)] text-[var(--color-warning)]' : 'border-[var(--color-border)] text-[var(--color-text-tertiary)]', !selected && 'opacity-40 cursor-not-allowed')} aria-label={`Set ${coin.symbol} as captain`}>
                              {isCaptain ? 'Captain 2x' : 'Captain'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                    {categoryCoins.length === 0 && <div className="text-sm text-[var(--color-text-muted)] p-3 rounded-xl bg-[var(--color-bg-secondary)]">No eligible {category} coins available.</div>}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-8 card-glass p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="text-sm text-[var(--color-text-secondary)]">
              <div><span className="text-[var(--color-text-primary)] font-medium">Status:</span> {isComplete && validation.isValid ? 'Ready to save' : 'Incomplete/invalid'}</div>
              <div className="text-[var(--color-text-tertiary)]">Saved squads are stored in Supabase and reload after logout/login.</div>
            </div>
            <button type="button" onClick={onSave} disabled={!canSave} className={cn('btn-primary', (!canSave) && 'opacity-60 cursor-not-allowed')}>{isPending ? 'Saving...' : squadId ? 'Update Squad' : 'Save Squad'}</button>
          </div>
        </div>
      </main>
    </div>
  );
}

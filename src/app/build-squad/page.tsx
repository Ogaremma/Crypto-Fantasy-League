'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { CATEGORIES, SQUAD_BUDGET_FP, type Coin, type CoinCategory } from '@/types';
import { validateSquad, calculateSquadFP, isSquadComplete } from '@/lib/squad-validation';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
import { cn } from '@/lib/utils';
import { DEMO_COINS } from '@/lib/demo-fixtures';
import Image from 'next/image';

const COIN_ICONS: Record<string, string> = {
  ETH: 'https://assets.coingecko.com/coins/images/279/large/ethereum.png',
  SOL: 'https://assets.coingecko.com/coins/images/4128/large/solana.png',
  ARB: 'https://assets.coingecko.com/coins/images/16547/large/arb.jpg',
  OP: 'https://assets.coingecko.com/coins/images/25244/large/op.png',
  UNI: 'https://assets.coingecko.com/coins/images/12504/large/uniswap-uni.png',
  AAVE: 'https://assets.coingecko.com/coins/images/12645/large/AAVE.png',
  SAND: 'https://assets.coingecko.com/coins/images/12128/large/sandbox.png',
  AXS: 'https://assets.coingecko.com/coins/images/13029/large/axie_infinity.png',
  ONDO: 'https://assets.coingecko.com/coins/images/25569/large/ondo.png',
  RWA2: 'https://assets.coingecko.com/coins/images/1/large/bitcoin.png',
};

const CATEGORY_INFO: Record<CoinCategory, { icon: React.ReactNode; description: string }> = {
  L1: {
    icon: <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" /></svg>,
    description: 'Base layer blockchains'
  },
  L2: {
    icon: <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>,
    description: 'Scaling solutions'
  },
  DeFi: {
    icon: <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>,
    description: 'Decentralized finance protocols'
  },
  Gaming: {
    icon: <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 15l-2 5L9 9l11 4-5 2zm0 0l5 5M7.188 2.239l.777 2.897M5.136 7.965l-2.898-.777M13.95 4.05l-2.122 2.122m-5.657 5.656l-2.12 2.122" /></svg>,
    description: 'Blockchain gaming & metaverse'
  },
  RWA: {
    icon: <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" /></svg>,
    description: 'Real world asset tokenization'
  },
};

interface SquadData {
  selectedCoins: Partial<Record<CoinCategory, string>>;
  captainCoinId: string | null;
  savedAt: number;
}

export default function BuildSquadPage() {
  const [selectedCoins, setSelectedCoins] = useState<Map<CoinCategory, string>>(new Map());
  const [captainCoinId, setCaptainCoinId] = useState<string | null>(null);
  const [validation, setValidation] = useState<ReturnType<typeof validateSquad> | null>(null);
  const [isHydrated, setIsHydrated] = useState(false);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  const coins: Coin[] = DEMO_COINS.map((c) => ({
    ...c,
    id: c.id,
    iconUrl: COIN_ICONS[c.symbol],
    isActive: c.fpPrice !== null && c.fpPrice !== undefined,
  }));

      useEffect(() => {
        setIsHydrated(true);
        if (typeof window !== 'undefined') {
          const stored = localStorage.getItem('demo-squad');
          if (stored) {
            try {
              const parsed: SquadData = JSON.parse(stored);
              const coinMap = new Map<CoinCategory, string>(
                Object.entries(parsed.selectedCoins || {}) as [CoinCategory, string][]
              );
              setSelectedCoins(coinMap);
              setCaptainCoinId(parsed.captainCoinId);
            } catch {
              // Ignore parse errors
            }
          }
        }
      }, []);

  useEffect(() => {
    if (!isHydrated) return;
    const result = validateSquad({
      selectedCoins,
      captainCoinId,
      availableCoins: coins,
    });
    setValidation(result);
  }, [selectedCoins, captainCoinId, coins, isHydrated]);

  const handleCoinSelect = (category: CoinCategory, coinId: string) => {
    const newSelected = new Map(selectedCoins);
    newSelected.set(category, coinId);
    
    // If the selected coin was captain, clear captain
    if (captainCoinId === coinId) {
      setCaptainCoinId(null);
    }
    
    setSelectedCoins(newSelected);
  };

  const handleCaptainSelect = (coinId: string) => {
    // Only allow captain if coin is in squad
    if (Array.from(selectedCoins.values()).includes(coinId)) {
      setCaptainCoinId(coinId);
    }
  };

  const handleSaveSquad = () => {
    if (!isHydrated) return;
    const squadData: SquadData = {
      selectedCoins: Object.fromEntries(selectedCoins),
      captainCoinId,
      savedAt: Date.now(),
    };
    localStorage.setItem('demo-squad', JSON.stringify(squadData));
    setSavedMessage('Squad saved successfully!');
    setTimeout(() => setSavedMessage(null), 3000);
  };

  const totalFP = calculateSquadFP(selectedCoins, coins);
  const isComplete = isSquadComplete(selectedCoins, captainCoinId);
  const remainingFP = SQUAD_BUDGET_FP - totalFP;

  if (!isHydrated) {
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
              <div className="flex items-center gap-3">
                <ThemeToggleCompact />
                <AccountNav />
              </div>
            </div>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center">
          <div className="animate-pulse space-y-4 w-96">
            <div className="h-8 bg-[var(--color-bg-tertiary)] rounded-xl"></div>
            <div className="h-8 bg-[var(--color-bg-tertiary)] rounded-xl w-3/4"></div>
            <div className="h-8 bg-[var(--color-bg-tertiary)] rounded-xl w-1/2"></div>
          </div>
        </main>
      </div>
    );
  }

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
              <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--color-accent-muted)] text-[var(--color-accent)] text-xs font-medium">
                DEMO MODE
              </div>
              <AccountNav />
            </div>
          </div>
        </div>
      </header>

      <main className="pt-8 pb-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <div className="mb-8">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-text-primary)] mb-2">Build Your Squad</h1>
            <p className="text-[var(--color-text-secondary)]">Select exactly one coin from each category. Total budget: 700 FP. Choose a captain for 2× score.</p>
            <div id="tour-captain-anchor" className="sr-only" aria-hidden="true" />
            <div className="mt-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--color-warning-bg)] text-[var(--color-warning)] text-xs font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-warning)]" aria-hidden="true"></span>
              DEMO MODE — Data saved locally in browser
            </div>
          </div>

          {/* Budget Bar */}
          <div id="tour-budget" className="card-glass p-4 mb-8 animate-fade-in">
            <div className="flex items-center justify-between mb-3">
              <div>
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-medium text-[var(--color-text-primary)]">Budget Used</span>
                  <span className="font-mono text-[var(--color-text-primary)]">{totalFP} / {SQUAD_BUDGET_FP} FP</span>
                </div>
                <div className="flex items-center gap-2 text-sm mt-1">
                  <span className="text-[var(--color-text-tertiary)]">Remaining</span>
                  <span className={cn(
                    'font-mono',
                    remainingFP >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]'
                  )}>
                    {remainingFP >= 0 ? '+' : ''}{remainingFP} FP
                  </span>
                </div>
              </div>
              <div className="w-48 h-8 rounded-full bg-[var(--color-bg-tertiary)] overflow-hidden">
                <div
                  className={cn(
                    'h-full rounded-full transition-all duration-300',
                    remainingFP >= 0 ? 'bg-gradient-to-r from-emerald-500 to-emerald-600' : 'bg-gradient-to-r from-red-500 to-red-600'
                  )}
                  style={{ width: `${Math.min(100, (totalFP / SQUAD_BUDGET_FP) * 100)}%` }}
                />
              </div>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--color-bg-tertiary)] overflow-hidden">
              <div
                className={cn(
                  'h-full rounded-full transition-all duration-300',
                  remainingFP >= 0 ? 'bg-gradient-to-r from-emerald-500 to-emerald-600' : 'bg-gradient-to-r from-red-500 to-red-600'
                )}
                style={{ width: `${Math.min(100, (totalFP / SQUAD_BUDGET_FP) * 100)}%` }}
              />
            </div>
           </div>

           {/* Save Confirmation */}
           {savedMessage && (
             <div className="mb-8 animate-slide-down card-glass border-[var(--color-positive)] p-4 text-[var(--color-positive)]" role="status">
               {savedMessage}
             </div>
           )}

           {/* Validation Errors */}
           {validation && !validation.isValid && (
            <div className="card-glass border-[var(--color-negative)] p-4 mb-8 animate-slide-down" role="alert">
              <div className="flex items-start gap-3">
                <svg className="flex-shrink-0 w-5 h-5 text-[var(--color-negative)] mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                <div>
                  <h3 className="font-semibold text-[var(--color-negative)] mb-2">Squad Validation Failed</h3>
                  <ul className="space-y-1 text-sm text-[var(--color-text-secondary)]">
                    {validation.errors.map((error, i) => (
                      <li key={i} className="flex items-center gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-negative)] flex-shrink-0" />
                        {error.message}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {/* Validation Warnings */}
          {validation && validation.warnings.length > 0 && (
            <div className="card-glass border-[var(--color-warning)] p-4 mb-8 animate-slide-down" role="alert">
              <div className="flex items-start gap-3">
                <svg className="flex-shrink-0 w-5 h-5 text-[var(--color-warning)] mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                <ul className="space-y-1 text-sm text-[var(--color-text-secondary)]">
                  {validation.warnings.map((warning, i) => (
                    <li key={i} className="flex items-center gap-2 text-[var(--color-warning)]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-warning)] flex-shrink-0" />
                      {warning.message}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {/* Category Grid */}
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {CATEGORIES.map((category) => {
              const categoryCoins = coins.filter((c) => c.category === category);
              const selectedCoinId = selectedCoins.get(category);
              const isCategoryComplete = !!selectedCoinId;
              const categoryInfo = CATEGORY_INFO[category];

              return (
                <div key={category} className={cn(
                  'card-glass card-hover p-6 transition-all duration-300',
                  isCategoryComplete ? 'ring-2 ring-[var(--color-positive)]' : ''
                )}>
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)]">
                        {categoryInfo.icon}
                      </div>
                      <div>
                        <div className="font-semibold text-[var(--color-text-primary)]">{category}</div>
                        <div className="text-xs text-[var(--color-text-tertiary)]">{categoryInfo.description}</div>
                      </div>
                    </div>
                    <span className={cn(
                      'badge',
                      isCategoryComplete ? 'badge-success' : 'badge-outline'
                    )}>
                      {isCategoryComplete ? 'Selected' : 'Required'}
                    </span>
                  </div>

                  <div className="space-y-2">
                    {categoryCoins.map((coin) => {
                      const isSelected = selectedCoinId === coin.id;
                      const isCaptain = captainCoinId === coin.id;
                      const isDisabled = !coin.isActive;

                      return (
                        <button
                          key={coin.id}
                          onClick={() => !isDisabled && handleCoinSelect(category, coin.id)}
                          disabled={isDisabled}
                          className={cn(
                            'w-full flex items-center gap-3 p-3 rounded-xl transition-all duration-200',
                            'bg-[var(--color-bg-secondary)] border-2',
                            isSelected
                              ? 'border-[var(--color-positive)] bg-[var(--color-positive-bg)] dark:border-[var(--color-positive)] dark:bg-[var(--color-positive-bg)]'
                              : 'border-[var(--color-border)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-bg-tertiary)]',
                            isDisabled && 'opacity-50 cursor-not-allowed',
                            isCaptain && 'ring-2 ring-[var(--color-warning)]'
                          )}
                        >
                          <div className={cn(
                            'w-10 h-10 rounded-lg flex-shrink-0 overflow-hidden bg-[var(--color-bg-tertiary)]',
                            isSelected && 'ring-2 ring-[var(--color-positive)]'
                          )}>
                            {coin.iconUrl ? (
                              <Image
                                src={coin.iconUrl}
                                alt=""
                                fill
                                className="object-cover"
                                sizes="40px"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[var(--color-text-muted)]">
                                <span className="font-mono text-xs">{coin.symbol}</span>
                              </div>
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-medium text-[var(--color-text-primary)] truncate">{coin.symbol}</span>
                              {isCaptain && (
                                <span className="badge-warning text-xs">Captain</span>
                              )}
                            </div>
                            <div className="text-xs text-[var(--color-text-tertiary)] truncate">{coin.name}</div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[var(--color-text-primary)]">{coin.fpPrice ?? '—'} FP</span>
                            {isSelected && !isCaptain && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleCaptainSelect(coin.id);
                                }}
                                className="btn btn-ghost btn-sm btn-icon p-1.5 text-[var(--color-warning)] hover:bg-[var(--color-warning-bg)]"
                                aria-label={`Set ${coin.symbol} as captain`}
                              >
                                <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976 2.888a1 1 0 00-.363 1.118l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976-2.888c-.783.57-1.838-.197-1.538-1.118z" /></svg>
                              </button>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {categoryCoins.some((c) => !c.isActive) && (
                    <p className="mt-3 text-xs text-[var(--color-text-muted)]">
                      Coins without approved FP prices are unavailable for selection.
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {/* Summary & Actions */}
          <div className="mt-8 card-glass p-6">
            <h2 id="tour-review" className="text-xl font-semibold text-[var(--color-text-primary)] mb-4">Squad Summary</h2>
            
            <div className="grid sm:grid-cols-2 lg:grid-cols-6 gap-4 mb-6">
              {CATEGORIES.map((category) => {
                const coinId = selectedCoins.get(category);
                const coin = coinId ? coins.find((c) => c.id === coinId) : null;
                const isCaptain = captainCoinId === coinId;
                
                return (
                  <div key={category} className={cn(
                    'p-4 rounded-xl text-center',
                    coin ? 'bg-[var(--color-bg-secondary)]' : 'bg-[var(--color-bg-tertiary)] border-2 border-dashed border-[var(--color-border)]'
                  )}>
                    <div className="text-xs font-medium text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">{category}</div>
                    {coin ? (
                      <div>
                        <div className="font-semibold text-[var(--color-text-primary)]">{coin.symbol}</div>
                        <div className="text-sm font-mono text-[var(--color-text-secondary)]">{coin.fpPrice} FP</div>
                        {isCaptain && (
                          <span className="inline-flex items-center gap-1 mt-1 text-xs text-[var(--color-warning)]">
                            <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976 2.888a1 1 0 00-.363 1.118l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976-2.888c-.783.57-1.838-.197-1.538-1.118z" /></svg>
                            Captain
                          </span>
                        )}
                      </div>
                    ) : (
                      <div className="text-sm text-[var(--color-text-muted)]">Not selected</div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4 border-t border-[var(--color-border)]">
              <div className="text-center sm:text-left">
                <div className="text-sm text-[var(--color-text-tertiary)]">Total FP</div>
                <div className={cn(
                  'text-2xl font-bold font-mono',
                  totalFP > SQUAD_BUDGET_FP ? 'text-[var(--color-negative)]' : 'text-[var(--color-text-primary)]'
                )}>
                  {totalFP} / {SQUAD_BUDGET_FP} FP
                </div>
              </div>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
                <button 
                  onClick={handleSaveSquad}
                  className={cn(
                    'btn-primary w-full sm:w-auto',
                    !isComplete ? 'opacity-50 cursor-not-allowed' : ''
                  )}
                  disabled={!isComplete}
                >
                  {isComplete ? 'Save Squad' : 'Complete Squad First'}
                </button>
                <Link href="/competitions" className={cn(
                  'btn-outline w-full sm:w-auto',
                  !isComplete ? 'opacity-50 pointer-events-none' : ''
                )} aria-disabled={!isComplete}>
                  Browse Competitions
                </Link>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-[var(--color-border)] bg-[var(--color-bg-secondary)] py-8">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <p className="text-sm text-[var(--color-text-muted)]">
              Built on Base Sepolia. Not financial advice. Testnet only during development.
            </p>
            <div className="flex items-center gap-4">
              <ThemeToggleCompact />
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
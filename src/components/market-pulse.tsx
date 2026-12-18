'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { formatUtcTimestamp } from '@/lib/formatters';

export type PulseAsset = {
  providerAssetId: string;
  symbol: string;
  name: string;
  currentPriceUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  fpPrice: number | null;
  tier?: number | null;
  eligibility?: { eligible: boolean };
};

type CachedPulse = {
  fetchedAt: number;
  assets: PulseAsset[];
  isStale: boolean;
  observedAt: string | null;
};

let cachedPulse: CachedPulse | null = null;
let inFlightPulse: Promise<CachedPulse> | null = null;
const CACHE_TTL_MS = 120_000; // 2-minute client cache
const CLIENT_TIMEOUT_MS = 8_000;

async function fetchPulseOnce(): Promise<CachedPulse> {
  if (cachedPulse && Date.now() - cachedPulse.fetchedAt < CACHE_TTL_MS) {
    return cachedPulse;
  }
  if (inFlightPulse) {
    return inFlightPulse;
  }

  inFlightPulse = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CLIENT_TIMEOUT_MS);
    try {
      const res = await fetch('/api/market/catalogue?page=1&perPage=25&sort=change_desc', {
        signal: controller.signal,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Live market data unavailable');
      const eligible = ((json.assets ?? []) as PulseAsset[]).filter(
        (a) => (a.eligibility ? a.eligibility.eligible : true) && a.currentPriceUsd !== null
      );
      const next: CachedPulse = {
        fetchedAt: Date.now(),
        assets: eligible,
        isStale: json.isStale === true,
        observedAt: typeof json.fetchedAt === 'string' ? json.fetchedAt : null,
      };
      cachedPulse = next;
      return next;
    } finally {
      clearTimeout(timer);
      inFlightPulse = null;
    }
  })();

  return inFlightPulse;
}

function formatCompactUsd(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return '—';
  if (value >= 1e12) return `$${(value / 1e12).toFixed(2)}T`;
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
  return `$${value.toLocaleString()}`;
}

export function MarketPulse({
  compact = false,
  title = 'Market Pulse (24h Movers)',
  initialAssets,
  initialIsStale = false,
  initialObservedAt = null,
}: {
  compact?: boolean;
  title?: string;
  /** Pre-fetched server assets so SSR pages render immediately with zero extra client fetches. */
  initialAssets?: PulseAsset[];
  initialIsStale?: boolean;
  initialObservedAt?: string | null;
}) {
  const limit = compact ? 5 : 6;
  const hasServerSeed = Array.isArray(initialAssets);

  const [assets, setAssets] = useState<PulseAsset[]>(() => {
    if (hasServerSeed) return initialAssets!.slice(0, limit);
    return [];
  });
  const [isStale, setIsStale] = useState<boolean>(() =>
    hasServerSeed ? initialIsStale : false
  );
  const [observedAt, setObservedAt] = useState<string | null>(() =>
    hasServerSeed ? initialObservedAt : null
  );
  const [loading, setLoading] = useState(!hasServerSeed);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (hasServerSeed) {
      cachedPulse = {
        fetchedAt: Date.now(),
        assets: initialAssets!,
        isStale: initialIsStale,
        observedAt: initialObservedAt,
      };
      setAssets(initialAssets!.slice(0, limit));
      setIsStale(initialIsStale);
      setObservedAt(initialObservedAt);
      setLoading(false);
      return;
    }

    if (cachedPulse && Date.now() - cachedPulse.fetchedAt < CACHE_TTL_MS) {
      setAssets(cachedPulse.assets.slice(0, limit));
      setIsStale(cachedPulse.isStale);
      setObservedAt(cachedPulse.observedAt);
      setLoading(false);
      return;
    }

    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const result = await fetchPulseOnce();
        if (!cancelled) {
          setAssets(result.assets.slice(0, limit));
          setIsStale(result.isStale);
          setObservedAt(result.observedAt);
        }
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error && err.name === 'AbortError'
              ? 'Live market request timed out.'
              : err instanceof Error
                ? err.message
                : 'Live market data temporarily unavailable.'
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [hasServerSeed, initialAssets, initialIsStale, initialObservedAt, limit]);

  if (compact) {
    return (
      <div className="border-b border-white/10 bg-white/[0.02]">
        <div className="mx-auto flex max-w-7xl items-center gap-4 overflow-x-auto px-4 py-2.5 text-xs sm:px-6 lg:px-8">
          <span className="shrink-0 font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">
            Live Market
          </span>
          {isStale && (
            <span className="shrink-0 rounded-full border border-[var(--color-warning)]/40 bg-[var(--color-warning-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--color-warning)]">
              Stale cache
            </span>
          )}
          {loading ? (
            <span className="text-[var(--color-text-tertiary)]">Loading real-time prices...</span>
          ) : error || assets.length === 0 ? (
            <span className="text-[var(--color-text-tertiary)]">
              Live market feed temporarily unavailable.
            </span>
          ) : (
            assets.map((a) => {
              const pct = a.change24hPct ?? 0;
              return (
                <div key={a.providerAssetId} className="flex shrink-0 items-center gap-1.5">
                  <span className="font-semibold text-[var(--color-text-primary)]">{a.symbol}</span>
                  <span className="font-mono text-[var(--color-text-secondary)]">
                    ${a.currentPriceUsd?.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                  </span>
                  <span
                    className={cn(
                      'font-mono font-medium',
                      pct >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]'
                    )}
                  >
                    {pct >= 0 ? '+' : ''}
                    {pct.toFixed(1)}%
                  </span>
                  {a.tier ? (
                    <span className="text-[var(--color-text-muted)]">
                      (T{a.tier}{a.fpPrice !== null ? ` · ${a.fpPrice}` : ''})
                    </span>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  return (
    <section className="mb-6 sm:mb-8">
      <div className="mb-3.5 flex items-center justify-between gap-3 sm:mb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="section-title">{title}</h2>
            {isStale && (
              <span className="badge-warning text-[11px]">Stale cache</span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
            Eligible top-100 coins from CoinGecko (stablecoins excluded) · 24h movement &amp; tier salary
            {observedAt ? ` · Updated ${formatUtcTimestamp(observedAt)}` : ''}
          </p>
        </div>
        <Link
          href="/build-squad"
          className="shrink-0 text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
        >
          Open tier board →
        </Link>
      </div>

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="card-glass h-24 animate-pulse p-4" />
          ))}
        </div>
      ) : error || assets.length === 0 ? (
        <div className="card-glass p-5 text-sm text-[var(--color-text-secondary)]">
          {error || 'Live market data is currently unavailable. No placeholder prices are shown.'}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {assets.map((a) => {
            const pct = a.change24hPct ?? 0;
            return (
              <Link
                key={a.providerAssetId}
                href="/build-squad"
                className="card-glass block p-4 transition-colors hover:border-[var(--color-border-strong)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[var(--color-text-primary)]">
                      {a.symbol}{' '}
                      <span className="text-xs font-normal text-[var(--color-text-tertiary)]">{a.name}</span>
                    </div>
                    <div className="mt-1 font-mono text-sm text-[var(--color-text-secondary)]">
                      ${a.currentPriceUsd?.toLocaleString(undefined, { maximumFractionDigits: 4 })}
                    </div>
                  </div>
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-2 py-0.5 font-mono text-xs font-semibold',
                      pct >= 0
                        ? 'bg-[var(--color-positive-bg)] text-[var(--color-positive)]'
                        : 'bg-[var(--color-negative-bg)] text-[var(--color-negative)]'
                    )}
                  >
                    {pct >= 0 ? '+' : ''}
                    {pct.toFixed(2)}%
                  </span>
                </div>
                <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-[var(--color-text-muted)]">
                  <span>
                    {a.tier ? `Tier ${a.tier} · ` : ''}MCap {formatCompactUsd(a.marketCapUsd)}
                  </span>
                  <span className="font-mono text-[var(--color-text-secondary)]">
                    {a.fpPrice !== null ? `${a.fpPrice} pts` : '—'}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}

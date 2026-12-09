'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';

type PulseAsset = {
  providerAssetId: string;
  symbol: string;
  name: string;
  currentPriceUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  fpPrice: number | null;
  eligibility?: { eligible: boolean };
};

let cachedPulse: { fetchedAt: number; assets: PulseAsset[] } | null = null;
const CACHE_TTL_MS = 120_000; // 2-minute client cache to respect CoinGecko free-tier rate limits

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
}: {
  compact?: boolean;
  title?: string;
}) {
  const [assets, setAssets] = useState<PulseAsset[]>(() =>
    cachedPulse && Date.now() - cachedPulse.fetchedAt < CACHE_TTL_MS ? cachedPulse.assets : []
  );
  const [loading, setLoading] = useState(!cachedPulse || Date.now() - cachedPulse.fetchedAt >= CACHE_TTL_MS);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cachedPulse && Date.now() - cachedPulse.fetchedAt < CACHE_TTL_MS) {
      setAssets(cachedPulse.assets);
      setLoading(false);
      return;
    }

    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch('/api/market/catalogue?page=1&perPage=10&sort=change_desc', {
          cache: 'no-store',
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error || 'Live market data unavailable');
        const eligible = ((json.assets ?? []) as PulseAsset[])
          .filter((a) => a.eligibility?.eligible && a.currentPriceUsd !== null)
          .slice(0, compact ? 5 : 6);
        cachedPulse = { fetchedAt: Date.now(), assets: eligible };
        if (!cancelled) setAssets(eligible);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Live market data temporarily unavailable.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [compact]);

  if (compact) {
    return (
      <div className="border-b border-white/10 bg-white/[0.02]">
        <div className="mx-auto flex max-w-7xl items-center gap-4 overflow-x-auto px-4 py-2.5 text-xs sm:px-6 lg:px-8">
          <span className="shrink-0 font-semibold uppercase tracking-wider text-[var(--color-text-muted)]">
            Live Market
          </span>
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
                  {a.fpPrice !== null ? (
                    <span className="text-[var(--color-text-muted)]">({a.fpPrice} FP)</span>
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
          <h2 className="section-title">{title}</h2>
          <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
            Real eligible assets from CoinGecko · 24h performance &amp; market-cap FP salary
          </p>
        </div>
        <Link
          href="/build-squad"
          className="shrink-0 text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]"
        >
          Full catalogue →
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
          {error || 'Live market data is currently unavailable. Check back shortly.'}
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
                  <span>MCap {formatCompactUsd(a.marketCapUsd)}</span>
                  <span className="font-mono text-[var(--color-text-secondary)]">{a.fpPrice ?? '—'} FP</span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}

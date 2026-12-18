/**
 * Lightweight, rate-limit-aware server-side cache for market data queries.
 * - Serves fresh entries within `freshTtlMs` (default 60s) without calling upstream.
 * - Deduplicates simultaneous in-flight requests for the same key so concurrent
 *   renders/components never fan out duplicate upstream HTTP requests.
 * - On upstream error / 429 rate-limit, serves stale entries up to `maxStaleMs`
 *   (default 15m) explicitly flagged `isStale: true` so callers never fabricate
 *   prices or silently mis-score.
 */

interface CacheEntry<T> {
  value: T;
  fetchedAtMs: number;
}

export interface CachedFetchResult<T> {
  value: T;
  fromCache: boolean;
  isStale: boolean;
  cachedAt: string;
}

export class MarketDataCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly inFlight = new Map<string, Promise<CachedFetchResult<T>>>();
  private readonly freshTtlMs: number;
  private readonly maxStaleMs: number;
  private readonly maxEntries: number;

  constructor(opts?: { freshTtlMs?: number; maxStaleMs?: number; maxEntries?: number }) {
    this.freshTtlMs = opts?.freshTtlMs ?? 60_000;
    this.maxStaleMs = opts?.maxStaleMs ?? 15 * 60_000;
    this.maxEntries = opts?.maxEntries ?? 100;
  }

  clear(): void {
    this.store.clear();
    this.inFlight.clear();
  }

  peek(key: string, nowMs: number = Date.now()): CachedFetchResult<T> | null {
    const existing = this.store.get(key);
    if (!existing) return null;
    const age = nowMs - existing.fetchedAtMs;
    if (age < this.freshTtlMs) {
      return {
        value: existing.value,
        fromCache: true,
        isStale: false,
        cachedAt: new Date(existing.fetchedAtMs).toISOString(),
      };
    }
    if (age <= this.maxStaleMs) {
      return {
        value: existing.value,
        fromCache: true,
        isStale: true,
        cachedAt: new Date(existing.fetchedAtMs).toISOString(),
      };
    }
    return null;
  }

  async getOrFetch(
    key: string,
    fetcher: () => Promise<T>,
    nowMs: number = Date.now()
  ): Promise<CachedFetchResult<T>> {
    const existing = this.store.get(key);
    if (existing && nowMs - existing.fetchedAtMs < this.freshTtlMs) {
      return {
        value: existing.value,
        fromCache: true,
        isStale: false,
        cachedAt: new Date(existing.fetchedAtMs).toISOString(),
      };
    }

    const pending = this.inFlight.get(key);
    if (pending) {
      return pending;
    }

    const promise = (async (): Promise<CachedFetchResult<T>> => {
      try {
        const fresh = await fetcher();
        if (this.store.size >= this.maxEntries && !this.store.has(key)) {
          const oldestKey = this.store.keys().next().value;
          if (oldestKey !== undefined) this.store.delete(oldestKey);
        }
        this.store.set(key, { value: fresh, fetchedAtMs: nowMs });
        return {
          value: fresh,
          fromCache: false,
          isStale: false,
          cachedAt: new Date(nowMs).toISOString(),
        };
      } catch (err) {
        if (existing && nowMs - existing.fetchedAtMs <= this.maxStaleMs) {
          return {
            value: existing.value,
            fromCache: true,
            isStale: true,
            cachedAt: new Date(existing.fetchedAtMs).toISOString(),
          };
        }
        throw err;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, promise);
    return promise;
  }
}

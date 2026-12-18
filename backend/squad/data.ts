import 'server-only';

import { getSupabaseServerClient } from '@backend/supabase/server';
import { getCurrentUser } from '@backend/auth/guards';
import { isSupabaseConfigured } from '@/lib/config';
import { isStablecoinAsset } from '@/lib/stablecoins';
import { isTierNumber, TEAM_BUDGET, TEAM_SIZE, TIER_NUMBERS, type TierNumber } from '@/lib/tiers';
import type { Coin, CoinCategory } from '@/types';
import { getTierBoard } from '@backend/market-data/catalogue';
import { mapCategory } from '@backend/market-data/categories';
import { isMissingTierSchemaError, syncTierBoardToCoins } from '@backend/market-data/tier-sync';

export type SquadCatalogueMode = 'production' | 'test' | 'unavailable';

export interface DraftSquadRecord {
  id: string;
  userId: string;
  name: string | null;
  captainCoinId: string | null;
  totalFP: number;
  updatedAt: string;
  coins: Array<{
    coinId: string;
    category: CoinCategory;
    fpPriceSnapshot: number;
    isCaptain: boolean;
    role: 'starter' | 'substitute';
    tier: TierNumber | null;
  }>;
}

export interface DraftSquadLoadResult {
  configured: boolean;
  mode: SquadCatalogueMode;
  coins: Coin[];
  draftSquad: DraftSquadRecord | null;
  availableFp: number;
  error: string | null;
  /** True when the database is missing five-tier columns (migration 20261211000000 pending). */
  schemaMissing?: boolean;
  /** Set when live rankings could not be refreshed; tiers shown may be out of date. */
  tierSyncWarning?: string | null;
}

type CoinRow = {
  id: string;
  symbol: string;
  name: string;
  category: CoinCategory;
  coingecko_id: string;
  fp_price: number | null;
  icon_url: string | null;
  is_active: boolean;
  is_test: boolean | null;
  tier: number | null;
  game_rank: number | null;
};

function mapCoin(row: CoinRow): Coin {
  return {
    id: row.id,
    symbol: row.symbol,
    name: row.name,
    category: row.category,
    coingeckoId: row.coingecko_id,
    fpPrice: row.fp_price ?? 0,
    iconUrl: row.icon_url ?? undefined,
    isActive: row.is_active === true,
    isTest: row.is_test === true,
    tier: isTierNumber(row.tier) ? row.tier : null,
    gameRank: row.game_rank ?? null,
  };
}

/**
 * Checks whether a saved draft squad satisfies the five-tier team rules against
 * the current coin catalogue (5 coins, 1 per tier 1-5, captain in team, <= 500 pts, no substitutes).
 */
export function isFiveTierDraftReady(draft: DraftSquadRecord | null, catalogueCoins: readonly Coin[]): boolean {
  if (!draft || !draft.captainCoinId || draft.coins.length !== TEAM_SIZE) return false;
  if (draft.coins.some((c) => c.role === 'substitute')) return false;
  if (!draft.coins.some((c) => c.coinId === draft.captainCoinId)) return false;

  const coinById = new Map(catalogueCoins.map((c) => [c.id, c]));
  const seenTiers = new Set<TierNumber>();
  let total = 0;
  for (const pick of draft.coins) {
    const liveCoin = coinById.get(pick.coinId);
    // Draft readiness must use current eligibility, never a historical snapshot fallback.
    if (!liveCoin || !liveCoin.isActive || isStablecoinAsset({ symbol: liveCoin.symbol, name: liveCoin.name, providerAssetId: liveCoin.coingeckoId })) return false;
    const tier = liveCoin.tier;
    const price = liveCoin.fpPrice;
    if (!isTierNumber(tier) || seenTiers.has(tier) || !Number.isFinite(price) || price <= 0) return false;
    seenTiers.add(tier);
    total += price;
  }
  return seenTiers.size === TIER_NUMBERS.length && total <= TEAM_BUDGET;
}

/**
 * Loads the live top-100 five-tier board for guest visitors on /build-squad so
 * unauthenticated visitors can test five-tier team building before signing up.
 */
export async function loadGuestTierBoardCoins(): Promise<{
  coins: Coin[];
  warning: string | null;
  error: string | null;
}> {
  try {
    const board = await getTierBoard();
    const coins: Coin[] = board.entries.map((entry) => ({
      id: entry.asset.providerAssetId,
      symbol: entry.asset.symbol.toUpperCase(),
      name: entry.asset.name,
      category: mapCategory(entry.asset.symbol, entry.asset.providerAssetId),
      coingeckoId: entry.asset.providerAssetId,
      fpPrice: entry.salary,
      iconUrl: entry.asset.imageUrl ?? undefined,
      isActive: true,
      isTest: false,
      tier: entry.tier,
      gameRank: entry.gameRank,
    }));
    const warning = board.isStale
      ? 'Showing cached tier rankings while live market data is temporarily rate-limited.'
      : null;
    return { coins, warning, error: null };
  } catch (err) {
    return {
      coins: [],
      warning: null,
      error: `Live tier catalogue is temporarily unavailable: ${err instanceof Error ? err.message : 'upstream provider error'}. No placeholder prices are shown.`,
    };
  }
}

export async function loadDraftSquadForCurrentUser(options?: {
  /** Only `/build-squad` needs to trigger live tier-board DB sync; dashboard/competitions read existing DB tiers quickly. */
  syncTiers?: boolean;
}): Promise<DraftSquadLoadResult> {
  if (!isSupabaseConfigured()) {
    return {
      configured: false,
      mode: 'unavailable',
      coins: [],
      draftSquad: null,
      availableFp: TEAM_BUDGET,
      error: 'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and a Supabase publishable/anon key to use real squad persistence.',
    };
  }

  const user = await getCurrentUser();
  if (!user) {
    return { configured: true, mode: 'unavailable', coins: [], draftSquad: null, availableFp: TEAM_BUDGET, error: 'Authentication required.' };
  }

  const supabase = await getSupabaseServerClient();
  // Every team has the same fixed 500-point budget; the retired FP wallet no longer limits squads.
  const availableFp = TEAM_BUDGET;

  let tierSyncWarning: string | null = null;
  let schemaMissing = false;

  if (options?.syncTiers) {
    try {
      const sync = await syncTierBoardToCoins();
      if (sync.schemaMissing) {
        schemaMissing = true;
      } else if (!sync.ok) {
        tierSyncWarning = sync.error ?? `Some coins could not be updated (${sync.failures.length}).`;
      }
    } catch (err) {
      tierSyncWarning = `Live rankings are unavailable right now, so tiers may be out of date. ${err instanceof Error ? err.message : ''}`.trim();
    }
  }

  // Fetch coin catalogue and user's draft squad header in parallel.
  const [coinRes, squadRes] = await Promise.all([
    schemaMissing
      ? Promise.resolve({
          data: null,
          error: { code: '42703', message: 'column coins.tier does not exist' },
        })
      : supabase
          .from('coins')
          .select('id,symbol,name,category,coingecko_id,fp_price,icon_url,is_active,is_test,tier,game_rank' as any)
          .eq('is_active', true)
          .not('fp_price', 'is', null)
          .not('tier', 'is', null)
          .order('tier', { ascending: true })
          .order('game_rank', { ascending: true })
          .order('symbol'),
    supabase
      .from('squads')
      .select('id,user_id,name,captain_coin_id,total_fp,updated_at,competition_id,is_snapshot')
      .eq('user_id', user.id)
      .is('competition_id', null)
      .eq('is_snapshot', false)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  if (coinRes.error) {
    if (isMissingTierSchemaError(coinRes.error)) {
      return {
        configured: true,
        mode: 'unavailable',
        coins: [],
        draftSquad: null,
        availableFp,
        schemaMissing: true,
        error:
          'Coin catalogue unavailable: database migration 20261211000000_five_tier_team_structure.sql has not been applied to this Supabase project yet (missing coins.tier / coins.game_rank columns).',
      };
    }
    return {
      configured: true,
      mode: 'unavailable',
      coins: [],
      draftSquad: null,
      availableFp,
      error: `Failed to load coin catalogue: ${coinRes.error.message}`,
    };
  }

  const coins = (coinRes.data as unknown as CoinRow[])
    .map(mapCoin)
    .filter((c: Coin) => c.isActive && c.fpPrice > 0 && c.tier != null && !isStablecoinAsset({ symbol: c.symbol, name: c.name, providerAssetId: c.coingeckoId }));
  const mode: SquadCatalogueMode = coins.some((c) => c.isTest) ? 'test' : 'production';

  if (squadRes.error) {
    return { configured: true, mode, coins, draftSquad: null, availableFp, error: `Failed to load saved squad: ${squadRes.error.message}`, tierSyncWarning };
  }

  let draftSquad: DraftSquadRecord | null = null;
  const squadRow = squadRes.data;
  if (squadRow) {
    const { data: squadCoins, error: scError } = await supabase
      .from('squad_coins')
      .select('coin_id,category,fp_price_snapshot,is_captain,role,tier' as any)
      .eq('squad_id', squadRow.id);
    if (scError) {
      return {
        configured: true,
        mode,
        coins,
        draftSquad: null,
        availableFp,
        schemaMissing: isMissingTierSchemaError(scError),
        error: isMissingTierSchemaError(scError)
          ? 'Saved team schema requires migration 20261211000000_five_tier_team_structure.sql (missing squad_coins.tier column).'
          : `Failed to load saved squad coins: ${scError.message}`,
        tierSyncWarning,
      };
    }
    draftSquad = {
      id: squadRow.id,
      userId: squadRow.user_id,
      name: squadRow.name,
      captainCoinId: squadRow.captain_coin_id,
      totalFP: squadRow.total_fp ?? 0,
      updatedAt: squadRow.updated_at,
      coins: ((squadCoins ?? []) as unknown as Array<{coin_id:string;category:CoinCategory;fp_price_snapshot:number;is_captain:boolean;role?:string;tier?:number|null}>).map((r) => ({
        coinId: r.coin_id,
        category: r.category as CoinCategory,
        fpPriceSnapshot: r.fp_price_snapshot,
        isCaptain: r.is_captain === true,
        role: r.role === 'substitute' ? 'substitute' : 'starter',
        tier: isTierNumber(r.tier) ? r.tier : null,
      })),
    };
  }

  return { configured: true, mode, coins, draftSquad, availableFp, error: null, tierSyncWarning };
}

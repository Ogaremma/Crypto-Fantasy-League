import 'server-only';

import { getSupabaseServerClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import { isStablecoinAsset } from '@/lib/stablecoins';
import type { Coin, CoinCategory } from '@/types';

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
  }>;
}

export interface DraftSquadLoadResult {
  configured: boolean;
  mode: SquadCatalogueMode;
  coins: Coin[];
  draftSquad: DraftSquadRecord | null;
  availableFp: number;
  error: string | null;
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
  };
}

export async function loadDraftSquadForCurrentUser(): Promise<DraftSquadLoadResult> {
  if (!isSupabaseConfigured()) {
    return {
      configured: false,
      mode: 'unavailable',
      coins: [],
      draftSquad: null,
      availableFp: 700,
      error: 'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and a Supabase publishable/anon key to use real squad persistence.',
    };
  }

  const supabase = await getSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return { configured: true, mode: 'unavailable', coins: [], draftSquad: null, availableFp: 700, error: 'Authentication required.' };
  }

  // Load user's FP wallet balance if available (gracefully falls back to 700 FP starting budget).
  let availableFp = 700;
  const { data: fpWalletRow } = await supabase
    .from('fp_wallets' as any)
    .select('balance')
    .eq('user_id', user.id)
    .maybeSingle<{ balance?: number }>();
  if (typeof fpWalletRow?.balance === 'number' && Number.isFinite(fpWalletRow.balance) && fpWalletRow.balance >= 0) {
    availableFp = fpWalletRow.balance;
  }

  const { data: coinRows, error: coinError } = await supabase
    .from('coins')
    .select('id,symbol,name,category,coingecko_id,fp_price,icon_url,is_active,is_test')
    .eq('is_active', true)
    .not('fp_price', 'is', null)
    .order('fp_price', { ascending: false })
    .order('symbol');

  if (coinError) {
    return { configured: true, mode: 'unavailable', coins: [], draftSquad: null, availableFp, error: `Failed to load coin catalogue: ${coinError.message}` };
  }

  const coins = (coinRows as CoinRow[])
    .map(mapCoin)
    .filter((c: Coin) => c.isActive && c.fpPrice > 0 && !isStablecoinAsset({ symbol: c.symbol, name: c.name, providerAssetId: c.coingeckoId }));
  const mode: SquadCatalogueMode = coins.some((c) => c.isTest) ? 'test' : 'production';

  const { data: squadRow, error: squadError } = await supabase
    .from('squads')
    .select('id,user_id,name,captain_coin_id,total_fp,updated_at,competition_id,is_snapshot')
    .eq('user_id', user.id)
    .is('competition_id', null)
    .eq('is_snapshot', false)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (squadError) {
    return { configured: true, mode, coins, draftSquad: null, availableFp, error: `Failed to load saved squad: ${squadError.message}` };
  }

  let draftSquad: DraftSquadRecord | null = null;
  if (squadRow) {
    const { data: squadCoins, error: scError } = await supabase
      .from('squad_coins')
      .select('coin_id,category,fp_price_snapshot,is_captain,role' as any)
      .eq('squad_id', squadRow.id);
    if (scError) {
      return { configured: true, mode, coins, draftSquad: null, availableFp, error: `Failed to load saved squad coins: ${scError.message}` };
    }
    draftSquad = {
      id: squadRow.id,
      userId: squadRow.user_id,
      name: squadRow.name,
      captainCoinId: squadRow.captain_coin_id,
      totalFP: squadRow.total_fp ?? 0,
      updatedAt: squadRow.updated_at,
      coins: ((squadCoins ?? []) as unknown as Array<{coin_id:string;category:CoinCategory;fp_price_snapshot:number;is_captain:boolean;role?:string}>).map((r) => ({
        coinId: r.coin_id,
        category: r.category as CoinCategory,
        fpPriceSnapshot: r.fp_price_snapshot,
        isCaptain: r.is_captain === true,
        role: r.role === 'substitute' ? 'substitute' : 'starter',
      })),
    };
  }

  return { configured: true, mode, coins, draftSquad, availableFp, error: null };
}

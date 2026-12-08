export type MarketProviderId = 'coingecko';

export interface MarketAsset {
  provider: MarketProviderId;
  providerAssetId: string; // stable provider ID
  symbol: string;
  name: string;
  imageUrl?: string | null;
  currentPriceUsd: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
  change24hPct: number | null;
  marketCapRank?: number | null;
  category?: string | null;
  network?: string | null;
  contractAddress?: string | null;
  observedAt: string; // provider timestamp or fetch timestamp
}

export interface MarketAssetDetail extends MarketAsset {
  description?: string | null;
  homepageUrl?: string | null;
}

export interface MarketCatalogueQuery {
  search?: string;
  category?: string;
  minRank?: number;
  maxRank?: number;
  page: number; // 1-based
  perPage: number;
  sort: 'market_cap_desc' | 'market_cap_asc' | 'volume_desc' | 'change_desc' | 'change_asc' | 'price_desc' | 'price_asc';
}

export interface MarketCatalogueResult {
  assets: MarketAsset[];
  page: number;
  perPage: number;
  hasMore: boolean;
  fetchedAt: string;
  provider: MarketProviderId;
}

export interface MarketDataProvider {
  readonly id: MarketProviderId;
  listAssets(query: MarketCatalogueQuery): Promise<MarketCatalogueResult>;
  getAssetDetail(providerAssetId: string): Promise<MarketAssetDetail | null>;
  getAssetsByIds(providerAssetIds: string[]): Promise<MarketAsset[]>;
}

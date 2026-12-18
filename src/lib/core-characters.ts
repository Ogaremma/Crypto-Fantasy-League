export type CoreCharacterCategory = 'L1' | 'L2' | 'DeFi' | 'Gaming' | 'RWA';

export interface CoreCharacterDefinition {
  symbol: string;
  name: string;
  providerAssetId: string;
  category: CoreCharacterCategory;
  /** USDC is part of the initial 10-asset taxonomy as the RWA/settlement currency, excluded from fantasy scoring & momentum rankings. */
  isSettlementStablecoin: boolean;
}

/**
 * Initial 10 Crypto Fantasy League characters.
 * Note: USDC is the Base Sepolia settlement/entry currency and is excluded from fantasy squad scoring
 * and market-momentum rankings per product rules.
 */
export const INITIAL_TEN_CHARACTERS: readonly CoreCharacterDefinition[] = [
  { symbol: 'ETH', name: 'Ethereum', providerAssetId: 'ethereum', category: 'L1', isSettlementStablecoin: false },
  { symbol: 'SOL', name: 'Solana', providerAssetId: 'solana', category: 'L1', isSettlementStablecoin: false },
  { symbol: 'ARB', name: 'Arbitrum', providerAssetId: 'arbitrum', category: 'L2', isSettlementStablecoin: false },
  { symbol: 'OP', name: 'Optimism', providerAssetId: 'optimism', category: 'L2', isSettlementStablecoin: false },
  { symbol: 'UNI', name: 'Uniswap', providerAssetId: 'uniswap', category: 'DeFi', isSettlementStablecoin: false },
  { symbol: 'AAVE', name: 'Aave', providerAssetId: 'aave', category: 'DeFi', isSettlementStablecoin: false },
  { symbol: 'SAND', name: 'The Sandbox', providerAssetId: 'the-sandbox', category: 'Gaming', isSettlementStablecoin: false },
  { symbol: 'AXS', name: 'Axie Infinity', providerAssetId: 'axie-infinity', category: 'Gaming', isSettlementStablecoin: false },
  { symbol: 'USDC', name: 'USD Coin', providerAssetId: 'usd-coin', category: 'RWA', isSettlementStablecoin: true },
  { symbol: 'ONDO', name: 'Ondo', providerAssetId: 'ondo-finance', category: 'RWA', isSettlementStablecoin: false },
] as const;

export const ELIGIBLE_CORE_CHARACTERS: readonly CoreCharacterDefinition[] = INITIAL_TEN_CHARACTERS.filter(
  (c) => !c.isSettlementStablecoin
);

const SYMBOL_CATEGORY_MAP: Record<string, CoreCharacterCategory> = {
  // Core 10
  ETH: 'L1',
  SOL: 'L1',
  ARB: 'L2',
  OP: 'L2',
  UNI: 'DeFi',
  AAVE: 'DeFi',
  SAND: 'Gaming',
  AXS: 'Gaming',
  USDC: 'RWA',
  ONDO: 'RWA',
  // Common eligible market assets for search + category filtering
  BTC: 'L1',
  ADA: 'L1',
  AVAX: 'L1',
  SUI: 'L1',
  NEAR: 'L1',
  APT: 'L1',
  DOT: 'L1',
  ATOM: 'L1',
  TON: 'L1',
  TRX: 'L1',
  MATIC: 'L2',
  POL: 'L2',
  STRK: 'L2',
  IMX: 'L2',
  MNT: 'L2',
  BASE: 'L2',
  MKR: 'DeFi',
  SKY: 'DeFi',
  LDO: 'DeFi',
  CRV: 'DeFi',
  LINK: 'DeFi',
  COMP: 'DeFi',
  SNX: 'DeFi',
  PENDLE: 'DeFi',
  ENA: 'DeFi',
  JUP: 'DeFi',
  GALA: 'Gaming',
  MANA: 'Gaming',
  ILV: 'Gaming',
  BEAM: 'Gaming',
  RON: 'Gaming',
  PRIME: 'Gaming',
  PIXEL: 'Gaming',
  OM: 'RWA',
  CFG: 'RWA',
  POLYX: 'RWA',
  TRU: 'RWA',
  MPL: 'RWA',
  SYRUP: 'RWA',
};

const PROVIDER_ID_CATEGORY_MAP: Record<string, CoreCharacterCategory> = Object.fromEntries(
  INITIAL_TEN_CHARACTERS.map((c) => [c.providerAssetId, c.category])
);

export function inferCanonicalCategory(
  symbol?: string | null,
  providerAssetId?: string | null
): CoreCharacterCategory | undefined {
  if (providerAssetId) {
    const byId = PROVIDER_ID_CATEGORY_MAP[providerAssetId.trim().toLowerCase()];
    if (byId) return byId;
  }
  if (symbol) {
    const bySym = SYMBOL_CATEGORY_MAP[symbol.trim().toUpperCase()];
    if (bySym) return bySym;
  }
  return undefined;
}

/**
 * Shared stablecoin detection logic for Crypto Fantasy League.
 * Stablecoins are excluded from being "fantasy characters" but remain
 * valid for payment (USDC) and pricing references.
 */

const STABLECOIN_IDS = new Set([
  'tether', 'usd-coin', 'dai', 'first-digital-usd', 'ethena-usde', 'usds', 'frax', 'true-usd',
  'paypal-usd', 'gusd', 'usdd', 'tether-gold', 'pax-gold', 'usde', 'fdusd', 'pyusd', 'eurc', 'usdb',
  'binance-usd', 'magic-internet-money', 'gho', 'paxos-standard', 'usdl', 'usdy', 'usd0', 'seur', 'xaut', 'dola',
  'lqty-usd', 'liquity-usd', 'alchemix-usd', 'alusd', 'spice-usd', 'nusd', 'mimatic', 'mai',
  'ageur', 'eurt', 'stasis-euro', 'reserve-rights', 'rsr', 'reserve', 'vgho', 'crvusa', 'crvusd',
  'stabl-fi', 'stabl', 'mountain-protocol-usdm', 'usdm', 'standard-euro', 'sdt', 'eusd',
  'tether-fiat-token', 'bridged-tether', 'bridged-usd-coin', 'axlusdc', 'usdc-e', 'usd-coin-pos-bridge',
  'usdt-pos-bridge', 'usdt-polygon-bridge', 'usdc-polygon-bridge', 'usdc-base-bridge',
  'usdcx', 'curve-fi-frax-usdc', 'wintermute-usdc-select', 'galaxy-usdc-quality', 'galaxy-usdc-quality-base',
  // Newer USD stablecoins seen in the top 200 by market cap (they would otherwise occupy tier slots).
  'global-dollar', 'usd1-wlfi', 'united-stables', 'falcon-finance', 'astherus-usdf', 'usdgo', 'sofiusd',
  'ripple-usd', 'open-usd', 'bfusd', 'usual-usd', 'ylds', 'usa', 'usx', 'agora-dollar', 'cash-4', 'usdai',
  // Commodity-backed tokens track metal prices, like tether-gold / pax-gold above.
  'kinesis-gold', 'kinesis-silver',
]);

const STABLECOIN_SYMBOLS = new Set([
  'USDT', 'USDC', 'DAI', 'FDUSD', 'USDE', 'USDS', 'FRAX', 'TUSD', 'PYUSD', 'GUSD', 'USDD', 'EURC', 'USDB',
  'BUSD', 'SUSD', 'LUSD', 'USDP', 'USDL', 'USDY', 'USD0', 'GHO', 'MIM', 'SEUR', 'EURS', 'XAUT', 'DOLA', 'USD',
  'ALUSD', 'MAI', 'AGEUR', 'EURT', 'EURS', 'RSR', 'CRVUSD', 'USDM', 'EUSD', 'USDC.E', 'USDT.E', 'AXLUSDC',
  'WUSDC', 'WUSDT', 'MUSD', 'ZUSD', 'OUSD', 'VUSD', 'KUSD', 'BUSD.E',
  'USDG', 'USD1', 'USDF', 'USDGO', 'RLUSD', 'BFUSD', 'AUSD', 'USDAI', 'USAT', 'USX', 'SOFID', 'YLDS',
]);

export function isStablecoinAsset(asset: {
  symbol: string;
  name: string;
  providerAssetId?: string;
}): boolean {
  const symbol = asset.symbol.toUpperCase();
  const name = asset.name.toLowerCase();
  const id = (asset.providerAssetId || '').toLowerCase();

  if (STABLECOIN_IDS.has(id)) return true;
  if (STABLECOIN_SYMBOLS.has(symbol)) return true;

  // Stablecoin-family tickers, including bridged/lookalike variants (e.g. USDCX, AXLUSDC, USDCAT)
  if (symbol.includes('USDC') || symbol.includes('USDT')) return true;
  if (id.includes('usdc') || id.includes('usdt')) return true;

  // Patterns
  if (name.includes('stablecoin')) return true;
  if (name.includes('usd coin')) return true;
  if (name.includes('tether')) return true;
  if (name.includes('euro coin')) return true;
  if (name.includes('gold-pegged')) return true;
  if (name.includes('dollar-pegged')) return true;
  if (name.includes('usdc') || name.includes('usdt')) return true;

  // Normalized symbol checks (strip prefixes like axl, w, st, etc)
  const normalized = symbol.replace(/^(AXL|W|ST|ANY|BNB|BASE|ARB|OP|POLY|AVAX)/, '');
  if (normalized === 'USDC' || normalized === 'USDT' || normalized === 'DAI' || normalized === 'USD') return true;

  // Suffix checks
  if (symbol.endsWith('USD') || symbol.endsWith('USDC') || symbol.endsWith('USDT')) {
    // Exclude false positives for major coins ending in these if any (none currently major)
    return true;
  }

  return false;
}

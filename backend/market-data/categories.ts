import type { CoinCategory } from '@/types';

// Temporary category mapping for imported catalogue assets until a product-defined taxonomy exists.
// Categories are display labels only; team slots are decided by tier.
export function mapCategory(symbol: string, providerAssetId: string): CoinCategory {
  const s = symbol.toUpperCase();
  const id = providerAssetId.toLowerCase();
  const l2 = new Set(['ARB', 'OP', 'MATIC', 'POL', 'STRK', 'ZK', 'IMX', 'MNT', 'METIS']);
  const defi = new Set(['UNI', 'AAVE', 'LINK', 'MKR', 'SNX', 'CRV', 'COMP', 'LDO', 'PENDLE', 'RUNE', 'JUP']);
  const gaming = new Set(['SAND', 'AXS', 'IMX', 'BEAM', 'GALA', 'APE', 'RON', 'PRIME']);
  const rwa = new Set(['ONDO', 'CFG', 'MPL', 'POLYX', 'GFI']);
  if (l2.has(s) || id.includes('arbitrum') || id.includes('optimism')) return 'L2';
  if (defi.has(s)) return 'DeFi';
  if (gaming.has(s)) return 'Gaming';
  if (rwa.has(s)) return 'RWA';
  return 'L1';
}

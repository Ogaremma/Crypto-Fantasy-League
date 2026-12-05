export type CoinCategory = 'L1' | 'L2' | 'DeFi' | 'Gaming' | 'RWA';

export interface Coin {
  id: string;
  symbol: string;
  name: string;
  category: CoinCategory;
  coingeckoId: string;
  fpPrice: number;
  iconUrl?: string;
  isActive: boolean;
  isTest?: boolean;
}

export interface Squad {
  id: string;
  userId: string;
  competitionId?: string;
  coins: SquadCoin[];
  captainCoinId: string;
  totalFP: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface SquadCoin {
  coinId: string;
  category: CoinCategory;
  isCaptain: boolean;
}

export type CompetitionFrequency = 'daily' | 'weekly';

export interface Competition {
  id: string;
  name: string;
  frequency: CompetitionFrequency;
  entryFee: bigint;
  maxParticipants: number;
  currentParticipants: number;
  registrationOpensAt: Date;
  registrationClosesAt: Date;
  competitionStartsAt: Date;
  competitionEndsAt: Date;
  status: CompetitionStatus;
  prizePool: bigint;
  platformFee: bigint;
  createdAt: Date;
  updatedAt: Date;
}

export type CompetitionStatus =
  | 'upcoming'
  | 'registration_open'
  | 'registration_closed'
  | 'in_progress'
  | 'completed'
  | 'settled'
  | 'cancelled';

export interface Entry {
  id: string;
  userId: string;
  competitionId: string;
  squadId: string;
  txHash?: string;
  status: EntryStatus;
  createdAt: Date;
}

export type EntryStatus = 'pending' | 'confirmed' | 'failed' | 'refunded';

export interface PriceSnapshot {
  id: string;
  coinId: string;
  priceUsd: number;
  timestamp: Date;
  source: 'coingecko' | 'manual';
  competitionId?: string;
  snapshotType: 'opening' | 'closing';
}

export interface UserProfile {
  id: string;
  address: string;
  username?: string;
  avatarUrl?: string;
  usdcBalance: bigint;
  totalWinnings: bigint;
  competitionsEntered: number;
  competitionsWon: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  username?: string;
  address: string;
  squadId: string;
  totalScore: number;
  prizeAmount: bigint;
  isCurrentUser: boolean;
}

export interface PayoutTier {
  rankRange: [number, number];
  profitBonusRatio: number;
}

export const CATEGORIES: CoinCategory[] = ['L1', 'L2', 'DeFi', 'Gaming', 'RWA'];

export const SQUAD_BUDGET_FP = 700;
export const SQUAD_SIZE = 5;
export const CAPTAIN_MULTIPLIER = 2;
export const PLATFORM_FEE_BPS = 500;
export const PRIZE_POOL_BPS = 9500;
export const WINNER_PERCENTAGE = 0.5;

export const INITIAL_COINS: Omit<Coin, 'id' | 'isActive'>[] = [
  { symbol: 'ETH', name: 'Ethereum', category: 'L1', coingeckoId: 'ethereum', fpPrice: 200 },
  { symbol: 'SOL', name: 'Solana', category: 'L1', coingeckoId: 'solana', fpPrice: 180 },
  { symbol: 'ARB', name: 'Arbitrum', category: 'L2', coingeckoId: 'arbitrum', fpPrice: 120 },
  { symbol: 'OP', name: 'Optimism', category: 'L2', coingeckoId: 'optimism', fpPrice: 110 },
  { symbol: 'UNI', name: 'Uniswap', category: 'DeFi', coingeckoId: 'uniswap', fpPrice: 140 },
  { symbol: 'AAVE', name: 'Aave', category: 'DeFi', coingeckoId: 'aave', fpPrice: 130 },
  { symbol: 'SAND', name: 'The Sandbox', category: 'Gaming', coingeckoId: 'the-sandbox', fpPrice: 100 },
  { symbol: 'AXS', name: 'Axie Infinity', category: 'Gaming', coingeckoId: 'axie-infinity', fpPrice: 90 },
  { symbol: 'ONDO', name: 'Ondo Finance', category: 'RWA', coingeckoId: 'ondo-finance', fpPrice: 150 },
];
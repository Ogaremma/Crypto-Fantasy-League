import type { TierNumber } from '@/lib/tiers';

export type { TierNumber } from '@/lib/tiers';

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
  network?: string;
  contractAddress?: string;
  /** Selection tier (1–5). Null when the coin is outside the top 100 eligible coins. */
  tier?: TierNumber | null;
  /** Position by market cap among eligible coins; decides the tier. */
  gameRank?: number | null;
}

export interface Squad {
  id: string;
  userId: string;
  competitionId?: string;
  name?: string | null;
  coins: SquadCoin[];
  captainCoinId: string;
  totalFP: number;
  createdAt: Date;
  updatedAt: Date;
}

export type SquadCoinRole = 'starter' | 'substitute';

export interface SquadCoin {
  coinId: string;
  category: CoinCategory;
  isCaptain: boolean;
  role?: SquadCoinRole;
  fpPriceSnapshot?: number;
  tier?: TierNumber | null;
}

export type CompetitionFrequency = 'daily' | 'weekly';

export interface Competition {
  id: string;
  name: string;
  description?: string | null;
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
  isPublished?: boolean;
  publishedAt?: Date | null;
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
  | 'cancelled'
  | 'paused';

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
  competitionId?: string;
  snapshotType: 'opening' | 'closing';
  priceUsd: number;
  capturedAt: Date;
  source: string;
  sourceRef?: string;
  isValid: boolean;
}

export interface CompetitionScore {
  id: string;
  competitionId: string;
  userId: string;
  squadId: string;
  totalScore: number;
  rank?: number | null;
  scoringVersion: string;
  scoredAt: Date;
}

export interface CompetitionScoreBreakdown {
  coinId: string;
  symbol?: string;
  isCaptain: boolean;
  startPriceUsd: number;
  endPriceUsd: number;
  pctChange: number;
  basePoints: number;
  multiplier: number;
  points: number;
}

export interface PointsWallet {
  userId: string;
  balance: number;
  updatedAt: Date;
}

export interface PointsLedgerEntry {
  id: string;
  userId: string;
  competitionId?: string | null;
  delta: number;
  balanceAfter: number;
  reason: 'competition_score' | 'competition_adjustment' | 'admin_adjustment' | 'reversal';
  idempotencyKey: string;
  metadata?: Record<string, unknown>;
  createdAt: Date;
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

// Five-tier team structure: exactly five coins, one per tier, 500-point budget.
export const SQUAD_BUDGET_FP = 500;
export const SQUAD_MIN_SIZE = 5;
export const SQUAD_MAX_SIZE = 5;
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

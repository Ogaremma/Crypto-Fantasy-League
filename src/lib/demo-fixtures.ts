import type { Coin, CoinCategory, Competition, UserProfile, Squad, LeaderboardEntry } from '@/types';

export type { Coin, CoinCategory, Competition, UserProfile, Squad, LeaderboardEntry };

export const DEMO_COINS: Coin[] = [
  { id: 'ethereum', symbol: 'ETH', name: 'Ethereum', category: 'L1', coingeckoId: 'ethereum', fpPrice: 200, iconUrl: 'https://assets.coingecko.com/coins/images/279/large/ethereum.png', isActive: true },
  { id: 'solana', symbol: 'SOL', name: 'Solana', category: 'L1', coingeckoId: 'solana', fpPrice: 180, iconUrl: 'https://assets.coingecko.com/coins/images/4128/large/solana.png', isActive: true },
  { id: 'arbitrum', symbol: 'ARB', name: 'Arbitrum', category: 'L2', coingeckoId: 'arbitrum', fpPrice: 120, iconUrl: 'https://assets.coingecko.com/coins/images/16547/large/arb.jpg', isActive: true },
  { id: 'optimism', symbol: 'OP', name: 'Optimism', category: 'L2', coingeckoId: 'optimism', fpPrice: 110, iconUrl: 'https://assets.coingecko.com/coins/images/25244/large/op.png', isActive: true },
  { id: 'uniswap', symbol: 'UNI', name: 'Uniswap', category: 'DeFi', coingeckoId: 'uniswap', fpPrice: 140, iconUrl: 'https://assets.coingecko.com/coins/images/12504/large/uniswap-uni.png', isActive: true },
  { id: 'aave', symbol: 'AAVE', name: 'Aave', category: 'DeFi', coingeckoId: 'aave', fpPrice: 130, iconUrl: 'https://assets.coingecko.com/coins/images/12645/large/AAVE.png', isActive: true },
  { id: 'the-sandbox', symbol: 'SAND', name: 'The Sandbox', category: 'Gaming', coingeckoId: 'the-sandbox', fpPrice: 100, iconUrl: 'https://assets.coingecko.com/coins/images/12128/large/sandbox.png', isActive: true },
  { id: 'axie-infinity', symbol: 'AXS', name: 'Axie Infinity', category: 'Gaming', coingeckoId: 'axie-infinity', fpPrice: 90, iconUrl: 'https://assets.coingecko.com/coins/images/13029/large/axie_infinity.png', isActive: true },
  { id: 'ondo-finance', symbol: 'ONDO', name: 'Ondo Finance', category: 'RWA', coingeckoId: 'ondo-finance', fpPrice: 150, iconUrl: 'https://assets.coingecko.com/coins/images/25569/large/ondo.png', isActive: true },
  { id: 'rwa-placeholder', symbol: 'RWA2', name: 'RWA Placeholder (Demo)', category: 'RWA', coingeckoId: 'rwa-placeholder', fpPrice: 160, iconUrl: 'https://assets.coingecko.com/coins/images/1/large/bitcoin.png', isActive: true },
];

export const DEMO_USER: UserProfile = {
  id: 'demo-user-1',
  address: '0x742d35Cc6634C0532925a3b8D4C0532925a3b8D4',
  username: 'Demo Trader',
  avatarUrl: undefined,
  usdcBalance: 1000000000n,
  totalWinnings: 250000000n,
  competitionsEntered: 12,
  competitionsWon: 5,
  createdAt: new Date('2024-01-15'),
  updatedAt: new Date('2024-12-01'),
};

export const DEMO_COMPETITIONS: Competition[] = [
  {
    id: 'daily-1',
    name: 'Daily Sprint #142',
    frequency: 'daily',
    entryFee: 10000000n,
    maxParticipants: 20,
    currentParticipants: 14,
    registrationOpensAt: new Date('2024-12-03T00:00:00Z'),
    registrationClosesAt: new Date('2024-12-03T12:00:00Z'),
    competitionStartsAt: new Date('2024-12-03T12:00:00Z'),
    competitionEndsAt: new Date('2024-12-04T12:00:00Z'),
    status: 'registration_open',
    prizePool: 133000000n,
    platformFee: 7000000n,
    createdAt: new Date('2024-12-01'),
    updatedAt: new Date('2024-12-03'),
  },
  {
    id: 'daily-2',
    name: 'Daily Sprint #143',
    frequency: 'daily',
    entryFee: 10000000n,
    maxParticipants: 20,
    currentParticipants: 8,
    registrationOpensAt: new Date('2024-12-03T12:00:00Z'),
    registrationClosesAt: new Date('2024-12-04T00:00:00Z'),
    competitionStartsAt: new Date('2024-12-04T00:00:00Z'),
    competitionEndsAt: new Date('2024-12-05T00:00:00Z'),
    status: 'upcoming',
    prizePool: 0n,
    platformFee: 0n,
    createdAt: new Date('2024-12-02'),
    updatedAt: new Date('2024-12-02'),
  },
  {
    id: 'weekly-1',
    name: 'Weekly Championship #21',
    frequency: 'weekly',
    entryFee: 50000000n,
    maxParticipants: 50,
    currentParticipants: 32,
    registrationOpensAt: new Date('2024-11-25T00:00:00Z'),
    registrationClosesAt: new Date('2024-12-02T23:59:59Z'),
    competitionStartsAt: new Date('2024-12-02T23:59:59Z'),
    competitionEndsAt: new Date('2024-12-09T23:59:59Z'),
    status: 'in_progress',
    prizePool: 1520000000n,
    platformFee: 80000000n,
    createdAt: new Date('2024-11-20'),
    updatedAt: new Date('2024-12-02'),
  },
  {
    id: 'weekly-2',
    name: 'Weekly Championship #22',
    frequency: 'weekly',
    entryFee: 50000000n,
    maxParticipants: 50,
    currentParticipants: 12,
    registrationOpensAt: new Date('2024-12-02T00:00:00Z'),
    registrationClosesAt: new Date('2024-12-09T23:59:59Z'),
    competitionStartsAt: new Date('2024-12-09T23:59:59Z'),
    competitionEndsAt: new Date('2024-12-16T23:59:59Z'),
    status: 'registration_open',
    prizePool: 570000000n,
    platformFee: 30000000n,
    createdAt: new Date('2024-12-01'),
    updatedAt: new Date('2024-12-03'),
  },
];

export const DEMO_SQUAD: Squad = {
  id: 'demo-squad-1',
  userId: 'demo-user-1',
  competitionId: 'daily-1',
  coins: [
    { coinId: 'ethereum', category: 'L1', isCaptain: true },
    { coinId: 'arbitrum', category: 'L2', isCaptain: false },
    { coinId: 'uniswap', category: 'DeFi', isCaptain: false },
    { coinId: 'the-sandbox', category: 'Gaming', isCaptain: false },
    { coinId: 'ondo-finance', category: 'RWA', isCaptain: false },
  ],
  captainCoinId: 'ethereum',
  totalFP: 710,
  createdAt: new Date('2024-11-28'),
  updatedAt: new Date('2024-11-28'),
};

export const DEMO_LEADERBOARD: LeaderboardEntry[] = [
  {
    rank: 1,
    userId: 'user-1',
    username: 'CryptoKing',
    address: '0x1111...1111',
    squadId: 'squad-1',
    totalScore: 42.5,
    prizeAmount: 266000000n,
    isCurrentUser: false,
  },
  {
    rank: 2,
    userId: 'user-2',
    username: 'DeFiMaster',
    address: '0x2222...2222',
    squadId: 'squad-2',
    totalScore: 38.2,
    prizeAmount: 200000000n,
    isCurrentUser: false,
  },
  {
    rank: 3,
    userId: 'user-3',
    username: 'AltSeason',
    address: '0x3333...3333',
    squadId: 'squad-3',
    totalScore: 35.7,
    prizeAmount: 133000000n,
    isCurrentUser: false,
  },
  {
    rank: 4,
    userId: 'user-4',
    username: 'MoonTrader',
    address: '0x4444...4444',
    squadId: 'squad-4',
    totalScore: 31.4,
    prizeAmount: 67000000n,
    isCurrentUser: false,
  },
  {
    rank: 5,
    userId: 'demo-user-1',
    username: 'Demo Trader',
    address: '0x742d...b8D4',
    squadId: 'demo-squad-1',
    totalScore: 28.9,
    prizeAmount: 40000000n,
    isCurrentUser: true,
  },
  {
    rank: 6,
    userId: 'user-6',
    username: 'HODLer',
    address: '0x6666...6666',
    squadId: 'squad-6',
    totalScore: 24.1,
    prizeAmount: 0n,
    isCurrentUser: false,
  },
  {
    rank: 7,
    userId: 'user-7',
    username: 'SwingTrader',
    address: '0x7777...7777',
    squadId: 'squad-7',
    totalScore: 19.8,
    prizeAmount: 0n,
    isCurrentUser: false,
  },
  {
    rank: 8,
    userId: 'user-8',
    username: 'Newbie',
    address: '0x8888...8888',
    squadId: 'squad-8',
    totalScore: 12.3,
    prizeAmount: 0n,
    isCurrentUser: false,
  },
];

export function formatUSDC(amount: bigint, decimals = 6): string {
  const divisor = 10n ** BigInt(decimals);
  const whole = amount / divisor;
  const fraction = amount % divisor;
  if (fraction === 0n) return whole.toString();
  const fractionStr = fraction.toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${whole}.${fractionStr}`;
}

export function formatPercentage(value: number): string {
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`;
}

export function formatTimeRemaining(targetDate: Date): string {
  const now = new Date();
  const diff = targetDate.getTime() - now.getTime();
  if (diff <= 0) return 'Ended';
  
  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
  
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}
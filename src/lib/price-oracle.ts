import { env } from './config';
import type { Coin } from '@/types';

export interface PriceData {
  coinId: string;
  priceUsd: number;
  timestamp: Date;
  source: 'coingecko';
}

export interface PriceSnapshot {
  coinId: string;
  priceUsd: number;
  timestamp: Date;
  source: 'coingecko' | 'manual';
}

const COINGECKO_RATE_LIMIT_MS = 10000;
let lastFetchTime = 0;

export async function fetchPricesFromCoinGecko(coins: Coin[]): Promise<PriceData[]> {
  const now = Date.now();
  const timeSinceLastFetch = now - lastFetchTime;

  if (timeSinceLastFetch < COINGECKO_RATE_LIMIT_MS) {
    await new Promise((resolve) => setTimeout(resolve, COINGECKO_RATE_LIMIT_MS - timeSinceLastFetch));
  }

  const coinIds = coins.map((c) => c.coingeckoId).join(',');
  const url = `${env.NEXT_PUBLIC_COINGECKO_API_URL}/simple/price?ids=${coinIds}&vs_currencies=usd${env.COINGECKO_API_KEY ? `&x_cg_demo_api_key=${env.COINGECKO_API_KEY}` : ''}`;

  const response = await fetch(url, {
    headers: {
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`CoinGecko API error: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  lastFetchTime = Date.now();

  const results: PriceData[] = [];
  for (const coin of coins) {
    const priceData = data[coin.coingeckoId];
    if (!priceData?.usd) {
      throw new Error(`Missing price for ${coin.symbol} (${coin.coingeckoId})`);
    }
    results.push({
      coinId: coin.id,
      priceUsd: priceData.usd,
      timestamp: new Date(),
      source: 'coingecko',
    });
  }

  return results;
}

export function validatePriceFreshness(timestamp: Date, maxAgeMinutes = 10): boolean {
  const ageMinutes = (Date.now() - timestamp.getTime()) / (1000 * 60);
  return ageMinutes <= maxAgeMinutes;
}

export function calculatePercentageChange(openPrice: number, closePrice: number): number {
  if (openPrice === 0) return 0;
  return ((closePrice - openPrice) / openPrice) * 100;
}

export function calculateCoinScore(openPrice: number, closePrice: number, isCaptain: boolean): number {
  const percentageChange = calculatePercentageChange(openPrice, closePrice);
  const baseScore = percentageChange;
  return isCaptain ? baseScore * 2 : baseScore;
}

export function calculateSquadScore(
  coinScores: Map<string, { openPrice: number; closePrice: number; isCaptain: boolean }>
): number {
  let totalScore = 0;
  coinScores.forEach((data) => {
    totalScore += calculateCoinScore(data.openPrice, data.closePrice, data.isCaptain);
  });
  return totalScore;
}
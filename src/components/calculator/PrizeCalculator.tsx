'use client';

import { useState } from 'react';
import { formatUnits, parseUnits } from 'viem';
import { BPS_DENOMINATOR, PLATFORM_FEE_BPS } from '@/lib/prize-pool';

export interface PrizeCalculatorInputs {
  participants: number;
  entryFeeUSDC: string;
  adminContributionUSDC: string;
}

export function calculatePrizeDistribution(inputs: PrizeCalculatorInputs) {
  const { participants, entryFeeUSDC, adminContributionUSDC } = inputs;
  if (!Number.isSafeInteger(participants) || participants < 1 ||
      ![entryFeeUSDC, adminContributionUSDC].every(value => /^\d+(?:\.\d{1,6})?$/.test(value))) {
    throw new Error('Enter a positive whole player count and nonnegative USDC amounts with up to six decimals.');
  }
  const participantGrossPool = parseUnits(entryFeeUSDC, 6) * BigInt(participants);
  const adminGrossPool = parseUnits(adminContributionUSDC, 6);
  const grossPool = participantGrossPool + adminGrossPool;
  const platformFee = grossPool * PLATFORM_FEE_BPS / BPS_DENOMINATOR;
  return { participantGrossPool, adminGrossPool, grossPool, platformFee,
    prizePool: grossPool - platformFee, winners: Math.max(1, Math.floor(participants / 2)) };
}

export function PrizeCalculator() {
  const [players, setPlayers] = useState('10');
  const [entry, setEntry] = useState('10');
  const [funding, setFunding] = useState('0');
  let result;
  try {
    result = calculatePrizeDistribution({ participants: Number(players), entryFeeUSDC: entry, adminContributionUSDC: funding });
  } catch {
    result = null;
  }
  return (
    <section className="space-y-6 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="label">Players<input className="input" type="number" min="1" value={players} onChange={e => setPlayers(e.target.value)} /></label>
        <label className="label">Entry per player (USDC)<input className="input" inputMode="decimal" value={entry} onChange={e => setEntry(e.target.value)} /></label>
        <label className="label">Admin funding (USDC)<input className="input" inputMode="decimal" value={funding} onChange={e => setFunding(e.target.value)} /></label>
      </div>
      <div aria-live="polite">
        {result ? <>
          <dl className="grid gap-4 sm:grid-cols-3">
            <div><dt>Combined funding</dt><dd className="font-mono">{formatUnits(result.grossPool, 6)} USDC</dd></div>
            <div><dt>Platform fee (5%)</dt><dd className="font-mono">{formatUnits(result.platformFee, 6)} USDC</dd></div>
            <div><dt>Prize pool</dt><dd className="font-mono text-[var(--color-accent)]">{formatUnits(result.prizePool, 6)} USDC</dd></div>
          </dl>
          <p className="mt-4">Paid places at the top of the leaderboard: {result.winners}. An administrator approves exact amounts after scoring. Each higher rank earns more.</p>
        </> : <p>Enter a positive whole player count and nonnegative USDC amounts with up to six decimals.</p>}
      </div>
      <p className="text-sm text-[var(--color-text-muted)]">Deposits are free. There is no additional entry fee. Cancellation refunds all contributions in full.</p>
    </section>
  );
}

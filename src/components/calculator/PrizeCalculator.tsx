'use client';

import { useState, useMemo } from 'react';
import { cn } from '@/lib/utils';

export interface PrizeCalculatorInputs {
  participants: number;
  entryFeeUSDC: string;
  platformFeeBPS: number;
  winnerPercentage: number;
}

export interface PrizeDistribution {
  rank: number;
  entryReturn: bigint;
  profitBonus: bigint;
  total: bigint;
  percentage: number;
}

export interface CalculatorResult {
  grossPool: bigint;
  platformFee: bigint;
  prizePool: bigint;
  winners: number;
  entryReturnPerWinner: bigint;
  profitBonusPool: bigint;
  distributions: PrizeDistribution[];
  totalPayout: bigint;
  netProfitPerWinner: bigint[];
}

const DEFAULT_RANK_WEIGHTS = [18, 14, 10, 5, 3];

function parseUSDC(amount: string, decimals = 6): bigint {
  const [whole, fraction = ''] = amount.split('.');
  const paddedFraction = fraction.padEnd(decimals, '0').slice(0, decimals);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(paddedFraction);
}

function formatUSDC(amount: bigint, decimals = 6): string {
  const divisor = 10n ** BigInt(decimals);
  const whole = amount / divisor;
  const fraction = amount % divisor;
  if (fraction === 0n) return whole.toString();
  const fractionStr = fraction.toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${whole}.${fractionStr}`;
}

function calculatePrizeDistribution(inputs: PrizeCalculatorInputs): CalculatorResult {
  const { participants, entryFeeUSDC, platformFeeBPS, winnerPercentage } = inputs;
  
  const entryFee = parseUSDC(entryFeeUSDC);
  const grossPool = entryFee * BigInt(participants);
  const platformFee = (grossPool * BigInt(platformFeeBPS)) / 10000n;
  const prizePool = grossPool - platformFee;
  
  const winners = Math.max(1, Math.floor(participants * winnerPercentage));
  const entryReturnPerWinner = prizePool / BigInt(winners);
  
  const totalEntryReturns = entryReturnPerWinner * BigInt(winners);
  const profitBonusPool = prizePool - totalEntryReturns;
  
  let rankWeights = DEFAULT_RANK_WEIGHTS;
  
  if (winners !== DEFAULT_RANK_WEIGHTS.length) {
    rankWeights = Array.from({ length: winners }, (_, i) => winners - i);
  }
  
  const totalWeight = rankWeights.reduce((sum, w) => sum + w, 0);
  
  const distributions: PrizeDistribution[] = rankWeights.map((weight, index) => {
    const rank = index + 1;
    const profitBonus = (profitBonusPool * BigInt(weight)) / BigInt(totalWeight);
    const total = entryReturnPerWinner + profitBonus;
    const percentage = totalWeight > 0 ? (weight / totalWeight) * 100 : 0;
    
    return {
      rank,
      entryReturn: entryReturnPerWinner,
      profitBonus,
      total,
      percentage,
    };
  });
  
  const totalPayout = distributions.reduce((sum, d) => sum + d.total, 0n);
  const netProfitPerWinner = distributions.map(d => d.total - parseUSDC('10'));
  
  return {
    grossPool,
    platformFee,
    prizePool,
    winners,
    entryReturnPerWinner,
    profitBonusPool,
    distributions,
    totalPayout,
    netProfitPerWinner,
  };
}

export function PrizeCalculator() {
  const [inputs, setInputs] = useState<PrizeCalculatorInputs>({
    participants: 10,
    entryFeeUSDC: '10',
    platformFeeBPS: 500,
    winnerPercentage: 0.5,
  });
  
  const [showProvisionalNotice, setShowProvisionalNotice] = useState(false);
  
  const result = useMemo(() => calculatePrizeDistribution(inputs), [inputs]);
  const isProvisional = useMemo(() => {
    if (inputs.winnerPercentage === 0.5 && inputs.participants === 10) return false;
    return true;
  }, [inputs.participants, inputs.winnerPercentage]);

  const handleInputChange = <K extends keyof PrizeCalculatorInputs>(key: K, value: PrizeCalculatorInputs[K]) => {
    setInputs(prev => ({ ...prev, [key]: value }));
  };

  return (
    <div className="card-glass p-4 sm:p-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 sm:mb-6">
        <h2 className="section-title flex items-center gap-2">
          <svg className="h-5 w-5 shrink-0 text-[var(--color-accent)] sm:h-6 sm:w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
          Prize Calculator
        </h2>
        {isProvisional && (
          <button
            onClick={() => setShowProvisionalNotice(true)}
            className="btn-ghost btn-sm text-[var(--color-warning)]"
          >
            <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
            Provisional Formula
          </button>
        )}
      </div>

      {/* Inputs */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <InputField
          label="Participants"
          type="number"
          value={inputs.participants}
          onChange={(e) => handleInputChange('participants', parseInt(e.target.value) || 1)}
          min={2}
          max={1000}
          helpText="Number of competition entrants"
        />
        <InputField
          label="Entry Fee (USDC)"
          type="text"
          value={inputs.entryFeeUSDC}
          onChange={(e) => handleInputChange('entryFeeUSDC', e.target.value)}
          placeholder="10"
          helpText="Entry fee per participant in USDC"
        />
        <InputField
          label="Platform Fee (bps)"
          type="number"
          value={inputs.platformFeeBPS}
          onChange={(e) => handleInputChange('platformFeeBPS', parseInt(e.target.value) || 0)}
          min={0}
          max={10000}
          helpText="Platform fee in basis points (500 = 5%)"
        />
        <InputField
          label="Winner %"
          type="number"
          value={inputs.winnerPercentage * 100}
          onChange={(e) => handleInputChange('winnerPercentage', (parseInt(e.target.value) || 50) / 100)}
          min={1}
          max={100}
          step={1}
          helpText="Percentage of participants who win"
        />
      </div>

      {/* Results Summary */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <ResultCard
          label="Gross Entry Pool"
          value={formatUSDC(result.grossPool)}
          icon={<CoinsIcon />}
        />
        <ResultCard
          label="Platform Fee (5%)"
          value={formatUSDC(result.platformFee)}
          icon={<FeeIcon />}
          negative
        />
        <ResultCard
          label="Prize Pool (95%)"
          value={formatUSDC(result.prizePool)}
          icon={<PoolIcon />}
          positive
        />
        <ResultCard
          label="Winning Positions"
          value={result.winners.toString()}
          icon={<TrophyIcon />}
        />
      </div>

      {/* Per-Winner Breakdown */}
      <div className="mb-8">
        <h3 className="font-semibold text-[var(--color-text-primary)] mb-4 flex items-center gap-2">
          <svg className="w-5 h-5 text-[var(--color-accent)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
          Per-Winner Breakdown
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[540px] text-sm" role="table">
            <thead>
              <tr className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)]">
                <th className="px-4 py-3 text-left text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Rank</th>
                <th className="px-4 py-3 text-right text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Weight %</th>
                <th className="px-4 py-3 text-right text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Entry Return</th>
                <th className="px-4 py-3 text-right text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Profit Bonus</th>
                <th className="px-4 py-3 text-right text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Total Payout</th>
                <th className="px-4 py-3 text-right text-xs font-semibold text-[var(--color-text-tertiary)] uppercase tracking-wider">Net Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border)]">
              {result.distributions.map((dist) => (
                <tr key={dist.rank} className="hover:bg-[var(--color-bg-secondary)] transition-colors">
                  <td className="px-4 py-3 font-semibold text-[var(--color-text-primary)]">#{dist.rank}</td>
                  <td className="px-4 py-3 text-right font-mono text-[var(--color-text-secondary)]">{dist.percentage.toFixed(1)}%</td>
                  <td className="px-4 py-3 text-right font-mono text-[var(--color-positive)]">{formatUSDC(dist.entryReturn)} USDC</td>
                  <td className="px-4 py-3 text-right font-mono text-[var(--color-warning)]">{formatUSDC(dist.profitBonus)} USDC</td>
                  <td className="px-4 py-3 text-right font-bold font-mono text-[var(--color-text-primary)]">{formatUSDC(dist.total)} USDC</td>
                  <td className="px-4 py-3 text-right font-mono">
                    <span className={cn(
                      dist.total > parseUSDC('10') ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]'
                    )}>
                      {dist.total > parseUSDC('10') ? '+' : ''}{formatUSDC(dist.total - parseUSDC('10'))} USDC
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Summary Stats */}
      <div className="grid sm:grid-cols-3 gap-4 mb-8 p-4 rounded-xl bg-[var(--color-bg-secondary)]">
        <div className="text-center">
          <div className="text-2xl font-bold font-mono text-[var(--color-text-primary)]">{formatUSDC(result.totalPayout)}</div>
          <div className="text-sm text-[var(--color-text-tertiary)]">Total Payout</div>
        </div>
        <div className="text-center">
          <div className="text-2xl font-bold font-mono text-[var(--color-positive)]">{formatUSDC(result.entryReturnPerWinner)}</div>
          <div className="text-sm text-[var(--color-text-tertiary)]">Entry Return / Winner</div>
        </div>
        <div className="text-center">
          <div className="text-2xl font-bold font-mono text-[var(--color-warning)]">{formatUSDC(result.profitBonusPool)}</div>
          <div className="text-sm text-[var(--color-text-tertiary)]">Profit Bonus Pool</div>
        </div>
      </div>

      {/* Reference Example */}
      <div className="card-glass border-[var(--color-warning)] p-6">
        <div className="flex items-start gap-3">
          <svg className="flex-shrink-0 w-5 h-5 text-[var(--color-warning)] mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
          <div>
            <h3 className="font-semibold text-[var(--color-warning)] mb-3">Reference: 10-Player, $10 Entry Example</h3>
            <div className="space-y-2 text-sm text-[var(--color-text-secondary)]">
              <p><strong>Gross Pool:</strong> 100 USDC (10 × 10 USDC)</p>
              <p><strong>Platform Fee (5%):</strong> 5 USDC</p>
              <p><strong>Prize Pool (95%):</strong> 95 USDC</p>
              <p><strong>Winners (50%):</strong> 5 players</p>
              <p><strong>Entry Return each:</strong> 10 USDC (return of entry)</p>
              <p><strong>Profit Bonus Pool:</strong> 45 USDC (95 - 50)</p>
              <p><strong>Rank Weights (18:14:10:5:3):</strong></p>
              <ul className="ml-4 space-y-1 text-xs">
                <li>1st: 18/50 = 36% → 16.2 USDC bonus → 26.2 USDC total</li>
                <li>2nd: 14/50 = 28% → 12.6 USDC bonus → 22.6 USDC total</li>
                <li>3rd: 10/50 = 20% → 9.0 USDC bonus → 19.0 USDC total</li>
                <li>4th: 5/50 = 10% → 4.5 USDC bonus → 14.5 USDC total</li>
                <li>5th: 3/50 = 6% → 2.7 USDC bonus → 12.7 USDC total</li>
              </ul>
              <p className="text-xs text-[var(--color-text-muted)] mt-2">
                <strong>Note:</strong> The 18:14:10:5:3 ratio applies only to this specific 10-player, 5-winner example. 
                Other participant counts use a provisional linear weight distribution. 
                The generalized production payout formula is still awaiting approval.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Provisional Formula Modal */}
      {showProvisionalNotice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 animate-fade-in" onClick={() => setShowProvisionalNotice(false)} role="dialog" aria-modal="true" aria-labelledby="provisional-title">
          <div className="card-glass w-full max-w-md p-6 animate-scale-in" onClick={(e) => e.stopPropagation()}>
            <h2 id="provisional-title" className="text-xl font-semibold text-[var(--color-text-primary)] mb-4 flex items-center gap-2">
              <svg className="w-5 h-5 text-[var(--color-warning)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
              Provisional Formula Notice
            </h2>
            
            <div className="space-y-3 text-sm text-[var(--color-text-secondary)] mb-6">
              <p><strong>The 18:14:10:5:3 ratio applies ONLY to the 10-player, 5-winner example.</strong></p>
              <p>For other participant counts, a provisional linear weight distribution is used:</p>
              <pre className="p-3 rounded-lg bg-[var(--color-bg-tertiary)] text-xs overflow-auto">
{`weights = [winners, winners-1, ..., 1]
total = sum(weights)
profitBonus = (profitPool * weight) / total`}
              </pre>
              <p className="text-xs text-[var(--color-text-muted)]">
                The generalized production payout formula is still awaiting approval. 
                Do not use these provisional calculations for production competitions.
              </p>
            </div>
            
            <div className="flex gap-3">
              <button
                onClick={() => setShowProvisionalNotice(false)}
                className="btn-primary flex-1"
              >
                Understood
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function InputField({ label, type, value, onChange, min, max, step, placeholder, helpText }: {
  label: string;
  type: string;
  value: string | number;
  onChange: (_e: React.ChangeEvent<HTMLInputElement>) => void;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  helpText?: string;
}) {
  return (
    <div className="space-y-1.5">
      <label className="label">{label}</label>
      <input
        type={type}
        value={value}
        onChange={onChange}
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        className="input"
        aria-describedby={helpText ? `${label}-help` : undefined}
      />
      {helpText && <p id={`${label}-help`} className="text-xs text-[var(--color-text-muted)]">{helpText}</p>}
    </div>
  );
}

function ResultCard({ label, value, icon, positive, negative }: { label: string; value: string; icon: React.ReactNode; positive?: boolean; negative?: boolean }) {
  return (
    <div className="p-4 rounded-xl bg-[var(--color-bg-secondary)]">
      <div className="flex items-center justify-between mb-2">
        <span className="text-sm text-[var(--color-text-tertiary)]">{label}</span>
        <div className="w-8 h-8 rounded-lg bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)]">
          {icon}
        </div>
      </div>
      <div className={cn(
        'font-bold font-mono text-lg',
        positive && 'text-[var(--color-positive)]',
        negative && 'text-[var(--color-negative)]'
      )}>
        {value} USDC
      </div>
    </div>
  );
}

function CoinsIcon() {
  return <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>;
}
function FeeIcon() {
  return <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>;
}
function PoolIcon() {
  return <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" /></svg>;
}
function TrophyIcon() {
  return <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" /></svg>;
}
import { encodeFunctionData, erc20Abi, isAddress, type Address, type Hex } from 'viem';
import { COMPETITION_ESCROW_ABI } from '@/lib/escrow-abi';
import type { RelayerTxIntent } from '@backend/signing/types';

export interface PlannedTx {
  to: Address;
  data: Hex;
  value: bigint;
}

function asBigInt(v: unknown, label: string): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0) return BigInt(v);
  if (typeof v === 'string' && /^\d+$/.test(v)) return BigInt(v);
  throw new Error(`Invalid ${label}`);
}

function asAddress(v: unknown, label: string): Address {
  if (typeof v !== 'string' || !isAddress(v)) throw new Error(`Invalid ${label}`);
  return v as Address;
}

function asBytes32(v: unknown, label: string): Hex {
  if (typeof v !== 'string' || !/^0x[a-fA-F0-9]{64}$/.test(v)) throw new Error(`Invalid ${label}`);
  return v as Hex;
}

function asString(v: unknown, label: string): string {
  if (typeof v !== 'string' || !v.trim()) throw new Error(`Invalid ${label}`);
  return v;
}

export function planIntentTx(intent: RelayerTxIntent): PlannedTx {
  const to = asAddress(intent.to, 'to');

  if (intent.kind === 'usdc_transfer') {
    const recipient = asAddress(intent.args?.[0], 'transfer recipient');
    const amount = asBigInt(intent.args?.[1] ?? intent.amountBaseUnits, 'transfer amount');
    return { to, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [recipient, amount] }) };
  }

  if (intent.kind === 'erc20_approve') {
    const spender = asAddress(intent.args?.[0], 'approve spender');
    const amount = asBigInt(intent.args?.[1] ?? intent.amountBaseUnits, 'approve amount');
    return { to, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] }) };
  }

  if (!intent.kind.startsWith('escrow_')) throw new Error('Unsupported intent kind');
  const fn = intent.functionName;
  if (!fn) throw new Error('Escrow intent missing functionName');

  switch (fn) {
    case 'createCompetition':
      return {
        to,
        value: 0n,
        data: encodeFunctionData({
          abi: COMPETITION_ESCROW_ABI,
          functionName: 'createCompetition',
          args: [
            asString(intent.args?.[0], 'name'),
            Number(asBigInt(intent.args?.[1], 'frequency')),
            asBigInt(intent.args?.[2], 'entryFee'),
            asBigInt(intent.args?.[3], 'maxParticipants'),
            asBigInt(intent.args?.[4], 'registrationOpensAt'),
            asBigInt(intent.args?.[5], 'registrationClosesAt'),
            asBigInt(intent.args?.[6], 'competitionStartsAt'),
            asBigInt(intent.args?.[7], 'competitionEndsAt'),
          ],
        }),
      };
    case 'createFlexibleStakeCompetition':
      return {
        to,
        value: 0n,
        data: encodeFunctionData({
          abi: COMPETITION_ESCROW_ABI,
          functionName: 'createFlexibleStakeCompetition',
          args: [
            asString(intent.args?.[0], 'name'),
            Number(asBigInt(intent.args?.[1], 'frequency')),
            asBigInt(intent.args?.[2], 'minEntryStake'),
            asBigInt(intent.args?.[3], 'maxEntryStake'),
            asBigInt(intent.args?.[4], 'maxParticipants'),
            asBigInt(intent.args?.[5], 'registrationOpensAt'),
            asBigInt(intent.args?.[6], 'registrationClosesAt'),
            asBigInt(intent.args?.[7], 'competitionStartsAt'),
            asBigInt(intent.args?.[8], 'competitionEndsAt'),
          ],
        }),
      };
    case 'fundPrizePool':
      return { to, value: 0n, data: encodeFunctionData({ abi: COMPETITION_ESCROW_ABI, functionName: 'contributeAdminPrize', args: [asBigInt(intent.args?.[0], 'competitionId'), asBigInt(intent.args?.[1], 'amount')] }) };
    case 'enterCompetition':
      return { to, value: 0n, data: encodeFunctionData({ abi: COMPETITION_ESCROW_ABI, functionName: 'enterCompetition', args: [asBigInt(intent.args?.[0], 'competitionId'), asBigInt(intent.args?.[1], 'squadId')] }) };
    case 'enterCompetitionWithStake':
      return { to, value: 0n, data: encodeFunctionData({ abi: COMPETITION_ESCROW_ABI, functionName: 'enterCompetitionWithStake', args: [asBigInt(intent.args?.[0], 'competitionId'), asBigInt(intent.args?.[1], 'squadId'), asBigInt(intent.args?.[2], 'stakeAmount')] }) };
    case 'settleCompetition': {
      const winners = Array.isArray(intent.args?.[1]) ? (intent.args?.[1] as unknown[]).map((v, i) => asAddress(v, `winner[${i}]`)) : null;
      const amounts = Array.isArray(intent.args?.[2]) ? (intent.args?.[2] as unknown[]).map((v, i) => asBigInt(v, `amount[${i}]`)) : null;
      if (!winners || !amounts) throw new Error('Invalid settle args');
      return {
        to,
        value: 0n,
        data: encodeFunctionData({
          abi: COMPETITION_ESCROW_ABI,
          functionName: 'settleCompetition',
          args: [asBigInt(intent.args?.[0], 'competitionId'), winners, amounts, asBigInt(intent.args?.[3], 'cutoffTieCount'), asBytes32(intent.args?.[4], 'resultHash')],
        }),
      };
    }
    case 'cancelCompetition':
      return { to, value: 0n, data: encodeFunctionData({ abi: COMPETITION_ESCROW_ABI, functionName: 'cancelCompetition', args: [asBigInt(intent.args?.[0], 'competitionId')] }) };
    case 'refundEntry':
      // Cancellation/refund execution is modelled as per-participant claimRefund in this escrow version.
      return { to, value: 0n, data: encodeFunctionData({ abi: COMPETITION_ESCROW_ABI, functionName: 'claimRefund', args: [asBigInt(intent.args?.[0], 'competitionId')] }) };
    case 'claimPrize':
      return { to, value: 0n, data: encodeFunctionData({ abi: COMPETITION_ESCROW_ABI, functionName: 'claimPrize', args: [] }) };
    case 'claimPlatformFee':
      return { to, value: 0n, data: encodeFunctionData({ abi: COMPETITION_ESCROW_ABI, functionName: 'claimPlatformFees', args: [asBigInt(intent.args?.[0], 'competitionId')] }) };
    default:
      throw new Error(`Unsupported escrow function: ${fn}`);
  }
}

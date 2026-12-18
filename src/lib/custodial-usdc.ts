import { createPublicClient, decodeEventLog, defineChain, http, isAddress } from 'viem';

const baseSepoliaChain = defineChain({
  id: 84532,
  name: 'Base Sepolia',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://sepolia.base.org'] },
  },
  blockExplorers: {
    default: { name: 'BaseScan', url: 'https://sepolia.basescan.org' },
  },
  testnet: true,
});

const USDC_TRANSFER_ABI = [
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: 'address', name: 'from', type: 'address' },
      { indexed: true, internalType: 'address', name: 'to', type: 'address' },
      { indexed: false, internalType: 'uint256', name: 'value', type: 'uint256' },
    ],
    name: 'Transfer',
    type: 'event',
  },
] as const;

export const BASE_SEPOLIA_CHAIN_ID = 84532 as const;
export const DEPLOYED_BASE_SEPOLIA_ESCROW = '0x1b4B825394FD6C09fbaf5d9282Fca86bD9fBC923' as const;
export const BASE_SEPOLIA_USDC_ADDRESS = '0x036CbD53842c5426634e7929541eC2318f3dCF7e' as const;
export const USDC_DECIMALS = 6 as const;
export const MIN_DEPOSIT_CONFIRMATIONS = 12 as const;

export type UsdcAccountType =
  | 'user_available'
  | 'user_reserved'
  | 'competition_entry_pool'
  | 'competition_admin_pool'
  | 'platform_fee_treasury'
  | 'withdrawal_pending'
  | 'external_chain_settlement';

export interface DoubleEntryLine {
  accountId: string;
  direction: 'debit' | 'credit';
  amountBaseUnits: bigint;
}

export interface DepositVerificationInput {
  chainId: number;
  tokenAddress: string;
  txHash: string;
  logIndex: number;
  blockNumber: bigint;
  fromAddress: string;
  toAddress: string;
  expectedDepositAddress: string;
  amountBaseUnits: bigint;
  confirmations: number;
  receiptSuccess: boolean;
}

export interface DepositVerificationResult {
  valid: boolean;
  reason: string | null;
  replayKey: string;
}

export interface WithdrawalRequestValidation {
  valid: boolean;
  reason: string | null;
}

export interface TreasuryReconciliationResult {
  solvent: boolean;
  onChainTreasuryBaseUnits: bigint;
  totalLiabilitiesBaseUnits: bigint;
  deltaBaseUnits: bigint; // >= 0 means solvent surplus, < 0 means deficit (trigger circuit breaker!)
}

/**
 * Validates that a double-entry USDC journal transaction is strictly balanced
 * (SUM(debits) === SUM(credits) > 0) and has valid positive integer amounts.
 */
export function validateBalancedJournalLines(lines: readonly DoubleEntryLine[]): {
  balanced: boolean;
  totalDebits: bigint;
  totalCredits: bigint;
  reason: string | null;
} {
  if (lines.length < 2) {
    return { balanced: false, totalDebits: 0n, totalCredits: 0n, reason: 'Journal entry requires at least 2 lines.' };
  }
  let totalDebits = 0n;
  let totalCredits = 0n;
  for (const line of lines) {
    if (line.amountBaseUnits <= 0n) {
      return { balanced: false, totalDebits, totalCredits, reason: 'All journal line amounts must be > 0.' };
    }
    if (line.direction === 'debit') totalDebits += line.amountBaseUnits;
    else totalCredits += line.amountBaseUnits;
  }
  if (totalDebits !== totalCredits) {
    return {
      balanced: false,
      totalDebits,
      totalCredits,
      reason: `Unbalanced journal entry: debits (${totalDebits}) !== credits (${totalCredits}).`,
    };
  }
  return { balanced: true, totalDebits, totalCredits, reason: null };
}

/**
 * Verifies an inbound Base Sepolia USDC Transfer event before crediting any user balance.
 * Prevents wrong-chain, wrong-token, failed-tx, unconfirmed, wrong-recipient, and replay attacks.
 */
export function verifyBaseSepoliaUsdcDepositEvent(
  input: DepositVerificationInput,
  seenReplayKeys: ReadonlySet<string> = new Set()
): DepositVerificationResult {
  const replayKey = `${input.chainId}:${input.txHash.toLowerCase()}:${input.logIndex}`;

  if (input.chainId !== BASE_SEPOLIA_CHAIN_ID) {
    return { valid: false, reason: `Invalid chainId ${input.chainId}; only Base Sepolia (${BASE_SEPOLIA_CHAIN_ID}) is allowed.`, replayKey };
  }
  if (input.tokenAddress.toLowerCase() !== BASE_SEPOLIA_USDC_ADDRESS.toLowerCase()) {
    return { valid: false, reason: 'Token contract address does not match Base Sepolia native USDC.', replayKey };
  }
  if (!/^0x[a-fA-F0-9]{64}$/.test(input.txHash)) {
    return { valid: false, reason: 'Invalid transaction hash format.', replayKey };
  }
  if (!Number.isInteger(input.logIndex) || input.logIndex < 0) {
    return { valid: false, reason: 'Invalid log index.', replayKey };
  }
  if (!input.receiptSuccess) {
    return { valid: false, reason: 'Transaction receipt did not succeed on-chain.', replayKey };
  }
  if (input.confirmations < MIN_DEPOSIT_CONFIRMATIONS) {
    return {
      valid: false,
      reason: `Insufficient confirmations (${input.confirmations} < ${MIN_DEPOSIT_CONFIRMATIONS}).`,
      replayKey,
    };
  }
  if (input.toAddress.toLowerCase() !== input.expectedDepositAddress.toLowerCase()) {
    return { valid: false, reason: 'Transfer recipient does not match assigned user deposit address.', replayKey };
  }
  // Prize claims and refunds have their own ledger journals. Keep the deployed
  // address excluded even when a different escrow is configured for local tests.
  const escrowSenders = [
    DEPLOYED_BASE_SEPOLIA_ESCROW,
    process.env.COMPETITION_ESCROW_ADDRESS,
    process.env.NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS,
  ];
  if (escrowSenders.some(address => address?.trim().toLowerCase() === input.fromAddress.toLowerCase())) {
    return { valid: false, reason: 'Escrow transfers require separate prize or refund reconciliation.', replayKey };
  }
  if (input.amountBaseUnits <= 0n) {
    return { valid: false, reason: 'Deposit amount must be greater than zero.', replayKey };
  }
  if (seenReplayKeys.has(replayKey)) {
    return { valid: false, reason: `Duplicate deposit replay detected (${replayKey}).`, replayKey };
  }

  return { valid: true, reason: null, replayKey };
}

export function validateWithdrawalRequest(input: {
  destinationAddress: string;
  amountBaseUnits: bigint;
  availableBalanceBaseUnits: bigint;
  mfaVerified: boolean;
}): WithdrawalRequestValidation {
  if (!isAddress(input.destinationAddress)) {
    return { valid: false, reason: 'Invalid Base Sepolia destination address.' };
  }
  if (input.destinationAddress.toLowerCase() === '0x0000000000000000000000000000000000000000') {
    return { valid: false, reason: 'Cannot withdraw to the zero address.' };
  }
  if (input.amountBaseUnits <= 0n) {
    return { valid: false, reason: 'Withdrawal amount must be greater than zero.' };
  }
  if (!input.mfaVerified) {
    return { valid: false, reason: 'MFA verification is required before requesting a USDC withdrawal.' };
  }
  if (input.amountBaseUnits > input.availableBalanceBaseUnits) {
    return {
      valid: false,
      reason: `Insufficient available USDC balance (${input.availableBalanceBaseUnits} < ${input.amountBaseUnits}).`,
    };
  }
  return { valid: true, reason: null };
}

/**
 * Solvency invariant:
 * On-chain Treasury USDC Balance >= SUM(user_available + user_reserved + competition_pools + withdrawal_pending)
 */
export function reconcileTreasurySolvency(input: {
  onChainTreasuryBaseUnits: bigint;
  totalUserAvailableBaseUnits: bigint;
  totalUserReservedBaseUnits: bigint;
  totalCompetitionPoolsBaseUnits: bigint;
  totalWithdrawalPendingBaseUnits: bigint;
}): TreasuryReconciliationResult {
  const totalLiabilitiesBaseUnits =
    input.totalUserAvailableBaseUnits +
    input.totalUserReservedBaseUnits +
    input.totalCompetitionPoolsBaseUnits +
    input.totalWithdrawalPendingBaseUnits;
  const deltaBaseUnits = input.onChainTreasuryBaseUnits - totalLiabilitiesBaseUnits;
  return {
    solvent: deltaBaseUnits >= 0n,
    onChainTreasuryBaseUnits: input.onChainTreasuryBaseUnits,
    totalLiabilitiesBaseUnits,
    deltaBaseUnits,
  };
}

/**
 * Live read-only Base Sepolia RPC verifier (never simulates; queries actual Base Sepolia RPC).
 */
export async function fetchVerifiedBaseSepoliaUsdcTransfers(
  txHash: `0x${string}`,
  expectedRecipient: `0x${string}`,
  rpcUrl: string = process.env.BASE_SEPOLIA_RPC_URL || process.env.NEXT_PUBLIC_RPC_URL || 'https://sepolia.base.org'
): Promise<DepositVerificationInput[]> {
  const client = createPublicClient({
    chain: baseSepoliaChain,
    transport: http(rpcUrl),
  });

  const chainId = await client.getChainId();
  if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
    throw new Error(`RPC chainId mismatch: expected Base Sepolia (${BASE_SEPOLIA_CHAIN_ID}), got ${chainId}.`);
  }

  const [receipt, latestBlock] = await Promise.all([
    client.getTransactionReceipt({ hash: txHash }),
    client.getBlockNumber(),
  ]);
  if (receipt.transactionHash.toLowerCase() !== txHash.toLowerCase()) throw new Error('USDC receipt hash mismatch.');

  const confirmations = latestBlock >= receipt.blockNumber ? Number(latestBlock - receipt.blockNumber + 1n) : 0;
  const matched: DepositVerificationInput[] = [];

  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== BASE_SEPOLIA_USDC_ADDRESS.toLowerCase()) continue;
    if (log.removed || log.blockHash !== receipt.blockHash || log.transactionHash !== receipt.transactionHash) {
      throw new Error('USDC log and receipt disagree. Retry after finality.');
    }
    try {
      const decoded = decodeEventLog({
        abi: USDC_TRANSFER_ABI,
        data: log.data,
        topics: log.topics,
      });
      if (decoded.eventName !== 'Transfer') continue;
      const args = decoded.args as { from: `0x${string}`; to: `0x${string}`; value: bigint };
      matched.push({
        chainId: BASE_SEPOLIA_CHAIN_ID,
        tokenAddress: log.address,
        txHash,
        logIndex: log.logIndex,
        blockNumber: receipt.blockNumber,
        fromAddress: args.from,
        toAddress: args.to,
        expectedDepositAddress: expectedRecipient,
        amountBaseUnits: args.value,
        confirmations,
        receiptSuccess: receipt.status === 'success',
      });
    } catch {
      // Ignore non-Transfer logs
    }
  }

  return matched;
}

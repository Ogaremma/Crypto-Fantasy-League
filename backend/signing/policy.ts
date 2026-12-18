import { isAddress } from 'viem';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS } from '@/lib/custodial-usdc';
import { getEscrowContractAddress } from '@/lib/config';
import type { RelayerTxIntent } from './types';

export const DEFAULT_MAX_USDC_TRANSFER_BASE_UNITS = 1_000_000_000n; // 1,000 USDC
export const DEFAULT_MAX_COMPETITION_STAKE_BASE_UNITS = 1_000_000_000n; // 1,000 USDC

const ESCROW_FN = new Set([
  'createCompetition',
  'createFlexibleStakeCompetition',
  'fundPrizePool',
  'enterCompetition',
  'enterCompetitionWithStake',
  'settleCompetition',
  'cancelCompetition',
  'refundEntry',
  'claimPrize',
  'claimPlatformFee',
]);

function isZero(addr: string): boolean {
  return /^0x0{40}$/i.test(addr);
}
function safeStr(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

export function redactSensitive(input: string | null | undefined): string | null {
  if (!input) return input ?? null;
  let out = input;
  // redact potential secrets/private-key-like material and long hex blobs
  out = out.replace(/0x[a-fA-F0-9]{64}/g, '[REDACTED_HEX]');
  out = out.replace(/\b(xprv|tprv|seed phrase|mnemonic|private key)[^,\n;]*/gi, '[REDACTED_SECRET]');
  out = out.replace(/\bsk-[A-Za-z0-9_-]+\b/g, '[REDACTED_KEY]');
  return out.slice(0, 300);
}

export type PolicyResult = { allowed: boolean; reason: string | null; code?: string };

export interface PolicyContext {
  expectedChainId?: number;
  allowedChainIds?: number[];
  usdcAddress?: `0x${string}`;
  escrowAddress?: `0x${string}` | null;
  allowLocalWorker?: boolean;
}

export function validateRelayerTxIntent(intent: RelayerTxIntent, ctx: PolicyContext = {}): PolicyResult {
  if (!intent.idempotencyKey || intent.idempotencyKey.trim().length < 8) {
    return { allowed: false, code: 'INVALID_IDEMPOTENCY_KEY', reason: 'idempotencyKey is required.' };
  }
  const allowedChains = ctx.allowedChainIds ?? (ctx.expectedChainId ? [ctx.expectedChainId] : [BASE_SEPOLIA_CHAIN_ID]);
  if (!allowedChains.includes(intent.chainId)) {
    return { allowed: false, code: 'INVALID_CHAIN', reason: `Chain ${intent.chainId} is not allowed.` };
  }
  const usdcAddress = (ctx.usdcAddress ?? BASE_SEPOLIA_USDC_ADDRESS).toLowerCase();
  const configuredEscrow = (ctx.escrowAddress !== undefined ? ctx.escrowAddress : getEscrowContractAddress())?.toLowerCase() ?? null;
  if (!isAddress(intent.to) || isZero(intent.to)) {
    return { allowed: false, code: 'INVALID_TO_ADDRESS', reason: 'Invalid destination/contract address.' };
  }
  if (intent.tokenAddress && (!isAddress(intent.tokenAddress) || isZero(intent.tokenAddress))) {
    return { allowed: false, code: 'INVALID_TOKEN_ADDRESS', reason: 'Invalid token address.' };
  }
  if (intent.expectedContractAddress && (!isAddress(intent.expectedContractAddress) || isZero(intent.expectedContractAddress))) {
    return { allowed: false, code: 'INVALID_CONTRACT_ADDRESS', reason: 'Invalid expected contract address.' };
  }
  if (intent.expectedContractAddress && intent.expectedContractAddress.toLowerCase() !== intent.to.toLowerCase()) {
    return { allowed: false, code: 'CONTRACT_MISMATCH', reason: 'expectedContractAddress must match to address.' };
  }

  const kind = intent.kind;

  if (kind === 'usdc_transfer') {
    if (!intent.tokenAddress || intent.tokenAddress.toLowerCase() !== usdcAddress) {
      return { allowed: false, code: 'INVALID_TOKEN', reason: 'USDC transfer requires configured USDC token.' };
    }
    if ((intent.functionName ?? 'transfer') !== 'transfer') {
      return { allowed: false, code: 'INVALID_FUNCTION', reason: 'USDC transfer must use transfer().' };
    }
    if (intent.amountBaseUnits === undefined || intent.amountBaseUnits <= 0n) {
      return { allowed: false, code: 'INVALID_AMOUNT', reason: 'USDC transfer amount must be positive.' };
    }
    if (intent.amountBaseUnits > DEFAULT_MAX_USDC_TRANSFER_BASE_UNITS) {
      return { allowed: false, code: 'SPENDING_LIMIT_EXCEEDED', reason: 'USDC transfer exceeds per-transaction cap.' };
    }
    if (intent.signerRef.kind !== 'platform_treasury') {
      return { allowed: false, code: 'INVALID_SIGNER', reason: 'USDC treasury transfers require platform_treasury signer.' };
    }
    if (intent.requestedBy.role === 'user') {
      return { allowed: false, code: 'UNAUTHORIZED_ROLE', reason: 'User role cannot submit treasury transfer intents.' };
    }
    return { allowed: true, reason: null };
  }

  if (kind === 'erc20_approve') {
    if (intent.to.toLowerCase() !== usdcAddress) {
      return { allowed: false, code: 'INVALID_CONTRACT', reason: 'ERC20 approve must target configured USDC contract.' };
    }
    if (!intent.tokenAddress || intent.tokenAddress.toLowerCase() !== usdcAddress) {
      return { allowed: false, code: 'INVALID_TOKEN', reason: 'Approve requires configured USDC token.' };
    }
    if ((intent.functionName ?? 'approve') !== 'approve') {
      return { allowed: false, code: 'INVALID_FUNCTION', reason: 'Approve must use approve().' };
    }
    const spender = safeStr(intent.args?.[0]).toLowerCase();
    if (!configuredEscrow || spender !== configuredEscrow) {
      return { allowed: false, code: 'INVALID_SPENDER', reason: 'Approve spender must be configured escrow contract.' };
    }
    if (intent.amountBaseUnits === undefined || intent.amountBaseUnits <= 0n || intent.amountBaseUnits > DEFAULT_MAX_COMPETITION_STAKE_BASE_UNITS) {
      return { allowed: false, code: 'INVALID_AMOUNT', reason: 'Approve amount must be positive and within cap.' };
    }
    return { allowed: true, reason: null };
  }

  if (kind.startsWith('escrow_')) {
    if (!configuredEscrow) {
      return { allowed: false, code: 'ESCROW_NOT_CONFIGURED', reason: 'CompetitionEscrow address is not configured.' };
    }
    if (intent.to.toLowerCase() !== configuredEscrow) {
      return { allowed: false, code: 'INVALID_CONTRACT', reason: 'Escrow intent target must match configured CompetitionEscrow address.' };
    }
    const fn = intent.functionName ?? '';
    if (!ESCROW_FN.has(fn)) {
      return { allowed: false, code: 'INVALID_FUNCTION', reason: 'Escrow function is not allowed.' };
    }
    if (kind === 'escrow_enter_competition') {
      if (intent.signerRef.kind !== 'user_participant') {
        return { allowed: false, code: 'INVALID_SIGNER', reason: 'Competition entry must be signed by the participant wallet.' };
      }
      if (intent.requestedBy.role !== 'user' && intent.requestedBy.role !== 'system') {
        return { allowed: false, code: 'UNAUTHORIZED_ROLE', reason: 'Competition entry request role is invalid.' };
      }
      if (intent.amountBaseUnits === undefined || intent.amountBaseUnits <= 0n || intent.amountBaseUnits > DEFAULT_MAX_COMPETITION_STAKE_BASE_UNITS) {
        return { allowed: false, code: 'SPENDING_LIMIT_EXCEEDED', reason: 'Entry stake is missing or exceeds cap.' };
      }
      if (!intent.signerRef.userId || intent.signerRef.userId !== intent.requestedBy.userId) {
        return { allowed: false, code: 'SIGNER_MISMATCH', reason: 'Participant signer must match requesting user.' };
      }
    }
    if (kind === 'escrow_create_competition' || kind === 'escrow_fund_prize_pool' || kind === 'escrow_cancel_competition' || kind === 'escrow_claim_platform_fee') {
      if (intent.requestedBy.role !== 'admin' && intent.requestedBy.role !== 'super_admin' && intent.requestedBy.role !== 'system') {
        return { allowed: false, code: 'UNAUTHORIZED_ROLE', reason: 'Admin role required.' };
      }
      if (intent.signerRef.kind !== 'platform_escrow_admin') {
        return { allowed: false, code: 'INVALID_SIGNER', reason: 'Escrow admin action requires platform_escrow_admin signer.' };
      }
    }
    if (kind === 'escrow_settle_competition') {
      if (intent.requestedBy.role !== 'super_admin' && intent.requestedBy.role !== 'system') {
        return { allowed: false, code: 'UNAUTHORIZED_ROLE', reason: 'Super admin/system role required for settlement.' };
      }
      if (intent.signerRef.kind !== 'platform_escrow_admin' || intent.signerRef.role !== 'SETTLER_ROLE') {
        return { allowed: false, code: 'INVALID_SIGNER', reason: 'Settlement requires escrow settler signer.' };
      }
    }
    if (kind === 'escrow_refund_entry' && intent.requestedBy.role === 'user') {
      // refunds are system/admin-initiated reconciliation actions
      return { allowed: false, code: 'UNAUTHORIZED_ROLE', reason: 'Refund execution cannot be requested by end user role.' };
    }
    return { allowed: true, reason: null };
  }

  return { allowed: false, code: 'UNSUPPORTED_KIND', reason: 'Unsupported transaction intent kind.' };
}

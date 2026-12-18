import type { Address, Hex } from 'viem';

export type SignerMode = 'fail_closed' | 'local_dev_isolated' | 'external_kms_worker';
export type ChainTxIntentKind =
  | 'usdc_transfer'
  | 'erc20_approve'
  | 'escrow_create_competition'
  | 'escrow_fund_prize_pool'
  | 'escrow_enter_competition'
  | 'escrow_settle_competition'
  | 'escrow_cancel_competition'
  | 'escrow_refund_entry'
  | 'escrow_claim_prize'
  | 'escrow_claim_platform_fee';

export type ChainTxIntentStatus = 'pending' | 'blocked' | 'submitted' | 'confirmed' | 'failed' | 'cancelled';
export type SignerRef =
  | { kind: 'platform_treasury' }
  | { kind: 'platform_escrow_admin'; role: 'COMPETITION_ADMIN_ROLE' | 'SETTLER_ROLE' | 'DEFAULT_ADMIN_ROLE' | 'PAUSER_ROLE' }
  | { kind: 'user_participant'; userId: string; walletAccountId?: string; expectedAddress?: Address };

export interface RelayerTxIntent {
  idempotencyKey: string;
  kind: ChainTxIntentKind;
  chainId: number;
  signerRef: SignerRef;
  to: Address;
  tokenAddress?: Address;
  expectedContractAddress?: Address;
  functionName?: string;
  args?: unknown[];
  valueWei?: string;
  amountBaseUnits?: bigint;
  requestedBy: { userId?: string; role: 'user' | 'admin' | 'super_admin' | 'system' };
  related?: { competitionId?: string; withdrawalId?: string; escrowCompetitionId?: string };
  metadata?: Record<string, unknown>;
  expectedEvents?: Array<{ name: string; requiredArgs?: Record<string, string> }>;
}

export interface RelayerTxResult {
  accepted: boolean;
  broadcasted: boolean;
  status: 'not_configured' | 'pending' | 'blocked' | 'submitted' | 'confirmed' | 'reverted' | 'failed';
  txHash: Hex | null;
  chainId: number;
  signerAddress: Address | null;
  idempotencyKey: string;
  intentId?: string;
  errorCode?: string;
  errorMessageSafe?: string;
}

export interface IsolatedRelayerSignerAdapter {
  readonly mode: SignerMode;
  healthCheck(input?: { signerRef?: SignerRef }): Promise<{ ready: boolean; mode: SignerMode; reason: string; chainId: 84532 }>;
  resolveSignerAddress(ref: SignerRef): Promise<Address | null>;
  submitTx(intent: RelayerTxIntent): Promise<RelayerTxResult>;
  getTxStatus(idempotencyKey: string): Promise<RelayerTxResult | null>;
}

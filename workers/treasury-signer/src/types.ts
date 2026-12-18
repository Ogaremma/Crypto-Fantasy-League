export interface TreasuryEnv {
  TREASURY_WORKER_ENABLED?: string;
  TREASURY_WORKER_PAUSE?: string;
  TREASURY_WORKER_ID?: string;
  TREASURY_WORKER_HMAC_SECRET?: string;
  TREASURY_PRIVATE_KEY?: string;
  TREASURY_ADDRESS?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  BASE_SEPOLIA_RPC_URL?: string;
  MAX_SINGLE_WITHDRAWAL_BASE_UNITS?: string;
  REQUIRED_CONFIRMATIONS?: string;
  LEASE_SECONDS?: string;
  MAX_BATCH?: string;
}

export interface IntentRow {
  id: string;
  idempotency_key: string;
  kind: string;
  chain_id: number;
  signer_ref_kind: string;
  signer_role?: string | null;
  signer_user_id?: string | null;
  signer_address?: string | null;
  requested_by_user_id?: string | null;
  requested_by_role?: string | null;
  to_address: string;
  token_address?: string | null;
  expected_contract_address?: string | null;
  function_name?: string | null;
  args_json?: unknown;
  value_wei?: string | null;
  amount_base_units?: string | null;
  status: string;
  tx_hash?: string | null;
  claimed_by?: string | null;
  attempt_count?: number | null;
  max_attempts?: number | null;
  related_withdrawal_id?: string | null;
  metadata_json?: unknown;
  [key: string]: unknown;
}

export interface WithdrawalRow {
  id: string;
  user_id: string;
  destination_address: string;
  amount_base_units: string;
  chain_id: number;
  status: string;
  tx_hash?: string | null;
}

export interface StoreEventInput {
  eventType: string;
  oldStatus?: string | null;
  newStatus?: string | null;
  txHash?: string | null;
  messageSafe?: string | null;
  metadataJson?: unknown;
}

export interface TreasuryStore {
  claimBatch(workerId: string, limit: number, leaseSeconds: number): Promise<IntentRow[]>;
  markProcessing(intentId: string, workerId: string, leaseSeconds: number): Promise<IntentRow>;
  markBlocked(intentId: string, code: string, message: string): Promise<void>;
  bindTransfer(
    intentId: string,
    patch: { txHash: string; signerAddress: string; submissionFingerprint: string; workerId: string; recipient: string; amount: bigint }
  ): Promise<void>;
  markReceiptObserved(
    intentId: string,
    patch: {
      txHash: string;
      receiptStatus: 'pending' | 'success' | 'reverted';
      blockNumber?: bigint;
      observedConfirmations?: number;
    }
  ): Promise<void>;
  markConfirmed(
    intentId: string,
    patch: { txHash: string; blockNumber?: bigint; observedConfirmations?: number }
  ): Promise<void>;
  markRetryableFailure(
    intentId: string,
    patch: { code: string; message: string; nextRetryAt?: string | null; txHash?: string | null }
  ): Promise<void>;
  markTerminalFailure(
    intentId: string,
    patch: { code: string; message: string; txHash?: string | null }
  ): Promise<void>;
  insertEvent(intentId: string, event: StoreEventInput): Promise<void>;
  getWithdrawal(withdrawalId: string): Promise<WithdrawalRow | null>;
  finalizeWithdrawal(withdrawalId: string, txHash: string): Promise<void>;
  releaseWithdrawal(withdrawalId: string, reason: string): Promise<void>;
}

export interface TreasuryRuntime {
  supabaseUrl: string;
  serviceRoleKey: string;
  rpcUrl: string;
  privateKey: `0x${string}`;
  treasuryAddress: `0x${string}`;
  capBaseUnits: bigint;
  confirmationsRequired: number;
  workerId: string;
  leaseSeconds: number;
  maxBatch: number;
}

export interface RunSummary {
  intentId: string;
  outcome: 'confirmed' | 'submitted' | 'retryable_failed' | 'failed' | 'blocked' | 'skipped';
  txHash?: string | null;
  reason?: string;
}

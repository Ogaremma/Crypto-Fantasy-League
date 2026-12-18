import { decodeEventLog, encodeFunctionData, erc20Abi, isAddress, type Address, type Hex } from 'viem';
import type { IntentRow, WithdrawalRow } from './types';

export const BASE_SEPOLIA_CHAIN_ID = 84532 as const;
export const BASE_SEPOLIA_USDC_ADDRESS = '0x036CbD53842c5426634e7929541eC2318f3dCF7e' as const;
export const ABSOLUTE_MAX_SINGLE_WITHDRAWAL_BASE_UNITS = 1_000_000_000n; // 1,000 USDC hard cap

export interface TreasuryPolicy {
  capBaseUnits: bigint;
}

export type PolicyDecision =
  | { allowed: true; code?: undefined; reason?: undefined }
  | { allowed: false; code: string; reason: string };

const ZERO_ADDRESS = /^0x0{40}$/i;
const WITHDRAWAL_STATUSES_ALLOWED = new Set(['signing_disabled', 'queued']);

function deny(code: string, reason: string): PolicyDecision {
  return { allowed: false, code, reason };
}

export function resolveCap(raw: string | undefined): bigint {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return ABSOLUTE_MAX_SINGLE_WITHDRAWAL_BASE_UNITS;
  if (!/^\d{1,20}$/.test(trimmed)) throw new Error('MAX_SINGLE_WITHDRAWAL_BASE_UNITS must be an integer string.');
  const parsed = BigInt(trimmed);
  if (parsed <= 0n) throw new Error('MAX_SINGLE_WITHDRAWAL_BASE_UNITS must be positive.');
  if (parsed > ABSOLUTE_MAX_SINGLE_WITHDRAWAL_BASE_UNITS) {
    throw new Error('MAX_SINGLE_WITHDRAWAL_BASE_UNITS cannot exceed the 1,000 USDC hard cap.');
  }
  return parsed;
}

function parseArgs(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function toBigIntAmount(raw: unknown): bigint | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const text = String(raw).trim();
  if (!/^\d{1,30}$/.test(text)) return null;
  return BigInt(text);
}

export function extractTransfer(row: IntentRow): {
  recipient: Address;
  amountBaseUnits: bigint;
} {
  const args = parseArgs(row.args_json);
  const recipientRaw = args[0];
  if (typeof recipientRaw !== 'string' || !isAddress(recipientRaw) || ZERO_ADDRESS.test(recipientRaw)) {
    throw new Error('Invalid transfer recipient in args_json[0].');
  }
  const argAmount = toBigIntAmount(args[1]);
  const columnAmount = toBigIntAmount(row.amount_base_units);
  if (argAmount !== null && columnAmount !== null && argAmount !== columnAmount) {
    throw new Error('Amount in args_json[1] does not match amount_base_units.');
  }
  const amount = columnAmount ?? argAmount;
  if (amount === null || amount <= 0n) throw new Error('Invalid transfer amount.');
  return { recipient: recipientRaw as Address, amountBaseUnits: amount };
}

export function validateTreasuryTransferIntent(row: IntentRow, policy: TreasuryPolicy): PolicyDecision {
  if (!row.idempotency_key || row.idempotency_key.trim().length < 8) {
    return deny('INVALID_IDEMPOTENCY_KEY', 'Intent idempotency key is missing or too short.');
  }
  if (row.chain_id !== BASE_SEPOLIA_CHAIN_ID) {
    return deny('INVALID_CHAIN', `Intent chain ${row.chain_id} is not Base Sepolia (${BASE_SEPOLIA_CHAIN_ID}).`);
  }
  if (row.kind !== 'usdc_transfer') {
    return deny('UNSUPPORTED_KIND', 'Hosted treasury signer only processes usdc_transfer intents.');
  }
  if (row.signer_ref_kind !== 'platform_treasury') {
    return deny('INVALID_SIGNER', 'USDC treasury transfers require the platform_treasury signer.');
  }
  if (row.signer_user_id) {
    return deny('INVALID_SIGNER', 'Treasury transfer must not carry a user signer.');
  }
  if (!row.to_address || row.to_address.toLowerCase() !== BASE_SEPOLIA_USDC_ADDRESS.toLowerCase()) {
    return deny('INVALID_TARGET', 'USDC transfer target must be the canonical Base Sepolia USDC contract.');
  }
  if (!row.token_address || row.token_address.toLowerCase() !== BASE_SEPOLIA_USDC_ADDRESS.toLowerCase()) {
    return deny('INVALID_TOKEN', 'USDC transfer token must be the canonical Base Sepolia USDC contract.');
  }
  if (row.function_name && row.function_name !== 'transfer') {
    return deny('INVALID_FUNCTION', 'USDC transfer must use transfer().');
  }
  if (!row.related_withdrawal_id) {
    return deny('MISSING_WITHDRAWAL_LINK', 'Treasury transfer must be linked to a withdrawal record.');
  }
  let transfer;
  try {
    transfer = extractTransfer(row);
  } catch (err) {
    return deny('INVALID_ARGS', err instanceof Error ? err.message : 'Invalid transfer arguments.');
  }
  if (transfer.amountBaseUnits > policy.capBaseUnits) {
    return deny('SPENDING_LIMIT_EXCEEDED', 'USDC transfer exceeds the configured per-transaction cap.');
  }
  return { allowed: true };
}

export function validateWithdrawalMatch(
  row: IntentRow,
  withdrawal: WithdrawalRow | null
): PolicyDecision {
  if (!withdrawal) return deny('WITHDRAWAL_NOT_FOUND', 'Linked withdrawal record was not found.');
  if (withdrawal.chain_id !== BASE_SEPOLIA_CHAIN_ID) {
    return deny('WITHDRAWAL_CHAIN_MISMATCH', 'Withdrawal is not on Base Sepolia.');
  }
  // A lost response from confirm_usdc_withdrawal can leave only the intent
  // unfinished. The engine resumes by hash and rechecks the receipt and logs.
  const committed = withdrawal.status === 'confirmed' && !!row.tx_hash &&
    row.tx_hash === withdrawal.tx_hash && row.related_withdrawal_id === withdrawal.id &&
    row.requested_by_user_id === withdrawal.user_id;
  if (!committed && !WITHDRAWAL_STATUSES_ALLOWED.has(withdrawal.status)) {
    return deny('WITHDRAWAL_STATUS_NOT_SIGNABLE', `Withdrawal status "${withdrawal.status}" is not signable.`);
  }
  let transfer;
  try {
    transfer = extractTransfer(row);
  } catch (err) {
    return deny('INVALID_ARGS', err instanceof Error ? err.message : 'Invalid transfer arguments.');
  }
  if (!isAddress(withdrawal.destination_address) || ZERO_ADDRESS.test(withdrawal.destination_address)) {
    return deny('WITHDRAWAL_DESTINATION_INVALID', 'Withdrawal destination address is invalid.');
  }
  if (withdrawal.destination_address.toLowerCase() !== transfer.recipient.toLowerCase()) {
    return deny('WITHDRAWAL_DESTINATION_MISMATCH', 'Intent recipient does not match the withdrawal destination.');
  }
  const withdrawalAmount = toBigIntAmount(withdrawal.amount_base_units);
  if (withdrawalAmount === null || withdrawalAmount !== transfer.amountBaseUnits) {
    return deny('WITHDRAWAL_AMOUNT_MISMATCH', 'Intent amount does not match the withdrawal amount.');
  }
  return { allowed: true };
}

export function planUsdcTransfer(row: IntentRow): {
  to: Address;
  data: Hex;
  value: 0n;
  recipient: Address;
  amountBaseUnits: bigint;
} {
  const { recipient, amountBaseUnits } = extractTransfer(row);
  return {
    to: BASE_SEPOLIA_USDC_ADDRESS,
    value: 0n,
    recipient,
    amountBaseUnits,
    data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [recipient, amountBaseUnits] }),
  };
}

export interface ObservedLog {
  address: string;
  data: Hex;
  topics: readonly Hex[] | Hex[];
}

export function verifyTransferLogs(
  logs: readonly ObservedLog[],
  expected: { from: Address; recipient: Address; amountBaseUnits: bigint }
): { ok: boolean; reason?: string } {
  for (const log of logs) {
    if (log.address.toLowerCase() !== BASE_SEPOLIA_USDC_ADDRESS.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({ abi: erc20Abi, data: log.data, topics: log.topics as any });
      if (decoded.eventName !== 'Transfer') continue;
      const args = decoded.args as { from?: Address; to?: Address; value?: bigint };
      if (
        args.from?.toLowerCase() === expected.from.toLowerCase() &&
        args.to?.toLowerCase() === expected.recipient.toLowerCase() &&
        args.value === expected.amountBaseUnits
      ) {
        return { ok: true };
      }
    } catch {
      continue;
    }
  }
  return { ok: false, reason: 'Expected USDC Transfer event (treasury -> recipient, exact amount) not found.' };
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function runMessage(timestamp: string, nonce: string, body: string): Uint8Array {
  return new TextEncoder().encode(`${timestamp}.${nonce}.${body}`);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  if (!secret || secret.length < 16) throw new Error('HMAC secret must be at least 16 characters.');
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

export async function computeRunSignature(
  secret: string,
  timestamp: string,
  nonce: string,
  body: string
): Promise<string> {
  const key = await importHmacKey(secret);
  const mac = await crypto.subtle.sign('HMAC', key, runMessage(timestamp, nonce, body));
  return toHex(mac);
}

export async function verifyRunSignature(input: {
  secret: string;
  timestamp: string | null | undefined;
  nonce: string | null | undefined;
  body: string;
  signature: string | null | undefined;
  nowSeconds?: number;
  maxSkewSeconds?: number;
}): Promise<{ ok: boolean; reason?: string }> {
  const { secret, body, signature } = input;
  const timestamp = (input.timestamp ?? '').trim();
  const nonce = (input.nonce ?? '').trim();
  if (!secret) return { ok: false, reason: 'HMAC secret is not configured.' };
  if (!/^\d{9,12}$/.test(timestamp)) return { ok: false, reason: 'Missing or malformed timestamp.' };
  if (!/^[A-Za-z0-9:_-]{8,128}$/.test(nonce)) return { ok: false, reason: 'Missing or malformed nonce.' };
  if (!signature || !/^[0-9a-f]{64}$/i.test(signature)) return { ok: false, reason: 'Missing or malformed signature.' };
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const skew = input.maxSkewSeconds ?? 300;
  if (Math.abs(now - Number(timestamp)) > skew) return { ok: false, reason: 'Timestamp outside allowed skew.' };
  const key = await importHmacKey(secret);
  const ok = await crypto.subtle.verify(
    'HMAC',
    key,
    Uint8Array.from(signature.match(/.{2}/g) ?? [], (h) => parseInt(h, 16)),
    runMessage(timestamp, nonce, body)
  );
  return ok ? { ok: true } : { ok: false, reason: 'Signature verification failed.' };
}

export function safeError(err: unknown): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : 'Unknown error';
  return raw
    .replace(/0x[a-fA-F0-9]{64}/g, '[REDACTED_HEX]')
    .replace(/\b(xprv|tprv|private key|mnemonic|seed phrase)[^,\n;]*/gi, '[REDACTED_SECRET]')
    .replace(/\bsk-[A-Za-z0-9_-]+\b/g, '[REDACTED_KEY]')
    .slice(0, 300);
}

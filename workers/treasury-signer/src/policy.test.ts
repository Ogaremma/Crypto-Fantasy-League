/**
 * @jest-environment node
 */
import {
  ABSOLUTE_MAX_SINGLE_WITHDRAWAL_BASE_UNITS,
  BASE_SEPOLIA_CHAIN_ID,
  BASE_SEPOLIA_USDC_ADDRESS,
  computeRunSignature,
  planUsdcTransfer,
  resolveCap,
  safeError,
  validateTreasuryTransferIntent,
  validateWithdrawalMatch,
  verifyRunSignature,
  verifyTransferLogs,
} from './policy';
import type { IntentRow, WithdrawalRow } from './types';
import { encodeAbiParameters, encodeEventTopics, erc20Abi, type Hex } from 'viem';

const TREASURY = '0x1111111111111111111111111111111111111111' as const;
const RECIPIENT = '0x2222222222222222222222222222222222222222' as const;

function intent(overrides: Partial<IntentRow> = {}): IntentRow {
  return {
    id: 'intent-1',
    idempotency_key: 'web_withdraw:user:nonce-1234',
    kind: 'usdc_transfer',
    chain_id: BASE_SEPOLIA_CHAIN_ID,
    signer_ref_kind: 'platform_treasury',
    signer_user_id: null,
    to_address: BASE_SEPOLIA_USDC_ADDRESS,
    token_address: BASE_SEPOLIA_USDC_ADDRESS,
    function_name: 'transfer',
    args_json: [RECIPIENT, '15000000'],
    amount_base_units: '15000000',
    status: 'processing',
    related_withdrawal_id: '00000000-0000-0000-0000-000000000001',
    ...overrides,
  };
}

function withdrawal(overrides: Partial<WithdrawalRow> = {}): WithdrawalRow {
  return {
    id: '00000000-0000-0000-0000-000000000001',
    user_id: 'user-1',
    destination_address: RECIPIENT,
    amount_base_units: '15000000',
    chain_id: BASE_SEPOLIA_CHAIN_ID,
    status: 'signing_disabled',
    ...overrides,
  };
}

const POLICY = { capBaseUnits: ABSOLUTE_MAX_SINGLE_WITHDRAWAL_BASE_UNITS };

describe('resolveCap', () => {
  it('defaults to the absolute 1,000 USDC cap', () => {
    expect(resolveCap(undefined)).toBe(ABSOLUTE_MAX_SINGLE_WITHDRAWAL_BASE_UNITS);
  });
  it('allows lowering the cap', () => {
    expect(resolveCap('25000000')).toBe(25_000_000n);
  });
  it('rejects a higher-than-absolute cap', () => {
    expect(() => resolveCap('1000000001')).toThrow(/cannot exceed/);
  });
  it('rejects malformed values', () => {
    expect(() => resolveCap('10.5')).toThrow(/integer/);
    expect(() => resolveCap('0')).toThrow(/positive/);
  });
});

describe('validateTreasuryTransferIntent', () => {
  it('accepts a correctly-shaped withdrawal transfer', () => {
    expect(validateTreasuryTransferIntent(intent(), POLICY)).toEqual({ allowed: true });
  });
  it('rejects non-Base-Sepolia chains', () => {
    expect(validateTreasuryTransferIntent(intent({ chain_id: 8453 }), POLICY)).toMatchObject({
      allowed: false,
      code: 'INVALID_CHAIN',
    });
  });
  it('rejects non-transfer kinds and user signers', () => {
    expect(validateTreasuryTransferIntent(intent({ kind: 'escrow_fund' }), POLICY).code).toBe('UNSUPPORTED_KIND');
    expect(validateTreasuryTransferIntent(intent({ signer_ref_kind: 'user_participant' }), POLICY).code).toBe('INVALID_SIGNER');
    expect(validateTreasuryTransferIntent(intent({ signer_user_id: 'user-9' }), POLICY).code).toBe('INVALID_SIGNER');
  });
  it('pins target/token to canonical USDC and function to transfer', () => {
    expect(validateTreasuryTransferIntent(intent({ to_address: RECIPIENT }), POLICY).code).toBe('INVALID_TARGET');
    expect(
      validateTreasuryTransferIntent(intent({ token_address: '0x3333333333333333333333333333333333333333' }), POLICY).code
    ).toBe('INVALID_TOKEN');
    expect(validateTreasuryTransferIntent(intent({ function_name: 'approve' }), POLICY).code).toBe('INVALID_FUNCTION');
  });
  it('requires a linked withdrawal', () => {
    expect(validateTreasuryTransferIntent(intent({ related_withdrawal_id: null }), POLICY).code).toBe(
      'MISSING_WITHDRAWAL_LINK'
    );
  });
  it('rejects arg tampering and zero recipients', () => {
    expect(
      validateTreasuryTransferIntent(intent({ args_json: [RECIPIENT, '14000000'] }), POLICY).code
    ).toBe('INVALID_ARGS');
    expect(
      validateTreasuryTransferIntent(intent({ args_json: ['0x0000000000000000000000000000000000000000', '1'] }), POLICY).code
    ).toBe('INVALID_ARGS');
  });
  it('enforces the per-transaction spending cap', () => {
    expect(
      validateTreasuryTransferIntent(
        intent({ args_json: [RECIPIENT, '2000000000'], amount_base_units: '2000000000' }),
        POLICY
      ).code
    ).toBe('SPENDING_LIMIT_EXCEEDED');
    expect(
      validateTreasuryTransferIntent(
        intent({ args_json: [RECIPIENT, '2000000000'], amount_base_units: '2000000000' }),
        { capBaseUnits: 10_000_000_000n }
      ).allowed
    ).toBe(true);
  });
});

describe('validateWithdrawalMatch', () => {
  it('accepts a matching signable withdrawal', () => {
    expect(validateWithdrawalMatch(intent(), withdrawal())).toEqual({ allowed: true });
    expect(validateWithdrawalMatch(intent(), withdrawal({ status: 'queued' }))).toEqual({ allowed: true });
  });
  it('rejects destination and amount mismatches', () => {
    expect(
      validateWithdrawalMatch(
        intent(),
        withdrawal({ destination_address: '0x4444444444444444444444444444444444444444' })
      ).code
    ).toBe('WITHDRAWAL_DESTINATION_MISMATCH');
    expect(validateWithdrawalMatch(intent(), withdrawal({ amount_base_units: '16000000' })).code).toBe(
      'WITHDRAWAL_AMOUNT_MISMATCH'
    );
  });
  it('rejects non-signable statuses and wrong chains', () => {
    expect(validateWithdrawalMatch(intent(), withdrawal({ status: 'confirmed' })).code).toBe(
      'WITHDRAWAL_STATUS_NOT_SIGNABLE'
    );
    expect(validateWithdrawalMatch(intent(), withdrawal({ chain_id: 8453 })).code).toBe(
      'WITHDRAWAL_CHAIN_MISMATCH'
    );
    expect(validateWithdrawalMatch(intent(), null).code).toBe('WITHDRAWAL_NOT_FOUND');
  });
});

describe('planUsdcTransfer', () => {
  it('encodes ERC20 transfer to canonical USDC for the exact recipient/amount', () => {
    const planned = planUsdcTransfer(intent());
    expect(planned.to.toLowerCase()).toBe(BASE_SEPOLIA_USDC_ADDRESS.toLowerCase());
    expect(planned.value).toBe(0n);
    expect(planned.recipient.toLowerCase()).toBe(RECIPIENT.toLowerCase());
    expect(planned.amountBaseUnits).toBe(15_000_000n);
    expect(planned.data.slice(0, 10)).toBe('0xa9059cbb');
  });
});

describe('verifyTransferLogs', () => {
  function transferLog(from: Hex, to: Hex, amount: bigint, address: string = BASE_SEPOLIA_USDC_ADDRESS) {
    return {
      address,
      topics: encodeEventTopics({ abi: erc20Abi, eventName: 'Transfer', args: { from, to } }) as any,
      data: encodeAbiParameters([{ type: 'uint256' }], [amount]),
    };
  }
  const expected = { from: TREASURY, recipient: RECIPIENT, amountBaseUnits: 15_000_000n };

  it('accepts an exact treasury->recipient transfer', () => {
    expect(verifyTransferLogs([transferLog(TREASURY, RECIPIENT, 15_000_000n)], expected)).toEqual({ ok: true });
  });
  it('rejects wrong amount, wrong sender, and other-token logs', () => {
    expect(verifyTransferLogs([transferLog(TREASURY, RECIPIENT, 14_000_000n)], expected).ok).toBe(false);
    expect(
      verifyTransferLogs([transferLog('0x5555555555555555555555555555555555555555', RECIPIENT, 15_000_000n)], expected).ok
    ).toBe(false);
    expect(
      verifyTransferLogs(
        [transferLog(TREASURY, RECIPIENT, 15_000_000n, '0x6666666666666666666666666666666666666666')],
        expected
      ).ok
    ).toBe(false);
  });
});

describe('run trigger HMAC', () => {
  const secret = 'test-hmac-secret-0123456789';
  it('verifies a signature it produced', async () => {
    const timestamp = '1765000000';
    const nonce = 'nonce-abcdef123';
    const signature = await computeRunSignature(secret, timestamp, nonce, '{}');
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
    await expect(
      verifyRunSignature({ secret, timestamp, nonce, signature, body: '{}', nowSeconds: 1765000000 })
    ).resolves.toEqual({ ok: true });
  });
  it('rejects tampered bodies, stale timestamps, and bad signatures', async () => {
    const timestamp = '1765000000';
    const nonce = 'nonce-abcdef123';
    const signature = await computeRunSignature(secret, timestamp, nonce, '{}');
    await expect(
      verifyRunSignature({ secret, timestamp, nonce, signature, body: '{"x":1}', nowSeconds: 1765000000 })
    ).resolves.toMatchObject({ ok: false });
    await expect(
      verifyRunSignature({ secret, timestamp, nonce, signature, body: '{}', nowSeconds: 1765009999 })
    ).resolves.toMatchObject({ ok: false });
    await expect(
      verifyRunSignature({ secret, timestamp, nonce, signature: 'a'.repeat(64), body: '{}', nowSeconds: 1765000000 })
    ).resolves.toMatchObject({ ok: false });
  });
});

describe('safeError', () => {
  it('redacts key-like material and truncates', () => {
    const msg = safeError(new Error(`boom 0x${'a'.repeat(64)} sk-live-abc123`));
    expect(msg).not.toContain('a'.repeat(64));
    expect(msg).not.toContain('sk-live');
    expect(msg.length).toBeLessThanOrEqual(300);
  });
});

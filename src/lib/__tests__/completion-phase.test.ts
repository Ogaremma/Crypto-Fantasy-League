import {
  BASE_SEPOLIA_CHAIN_ID,
  BASE_SEPOLIA_USDC_ADDRESS,
  reconcileTreasurySolvency,
  validateBalancedJournalLines,
  validateWithdrawalRequest,
  verifyBaseSepoliaUsdcDepositEvent,
} from '../custodial-usdc';
import { formatUSDC, formatUtcTimestamp, safeParseBigInt } from '../formatters';
import { resolveBackTarget } from '@/components/back-button';
import { authorizeRoleChange, authorizeUserStatusChange } from '../admin-auth';
import { FOUNDING_SUPER_ADMIN_IDS, isFoundingSuperAdmin } from '@shared/auth/roles';
import {
  createAdminSelectionToken,
  verifyAdminSelectionToken,
} from '@backend/admin/selection-token';

const FOUNDER_1 = FOUNDING_SUPER_ADMIN_IDS[0];
const FOUNDER_2 = FOUNDING_SUPER_ADMIN_IDS[1];
const APPOINTED_SUPER = '44444444-4444-4444-8444-444444444444';
const APPOINTED_ADMIN = '55555555-5555-4555-8555-555555555555';
const REGULAR_USER = '66666666-6666-4666-8666-666666666666';

describe('Major Completion Phase Regression Suite', () => {
  it('Phase A: Founding Super Admins are permanently protected from demotion and suspension', () => {
    expect(isFoundingSuperAdmin(FOUNDER_1)).toBe(true);
    expect(isFoundingSuperAdmin(FOUNDER_2)).toBe(true);
    expect(isFoundingSuperAdmin(APPOINTED_SUPER)).toBe(false);

    // Appointed Super Admin cannot demote or suspend a Founder or another appointed Admin
    expect(
      authorizeRoleChange({
        actorId: APPOINTED_SUPER,
        actorRole: 'super_admin',
        targetUserId: FOUNDER_1,
        currentTargetRole: 'super_admin',
        nextRole: 'admin',
        remainingSuperAdmins: 3,
      }).allowed
    ).toBe(false);

    expect(
      authorizeUserStatusChange({
        actorId: APPOINTED_SUPER,
        actorRole: 'super_admin',
        targetUserId: FOUNDER_2,
        targetRole: 'super_admin',
      }).allowed
    ).toBe(false);

    expect(
      authorizeUserStatusChange({
        actorId: APPOINTED_SUPER,
        actorRole: 'super_admin',
        targetUserId: APPOINTED_ADMIN,
        targetRole: 'admin',
      }).allowed
    ).toBe(false);

    // Founder CAN suspend an appointed Admin, but CANNOT suspend the other Founder
    expect(
      authorizeUserStatusChange({
        actorId: FOUNDER_1,
        actorRole: 'super_admin',
        targetUserId: APPOINTED_ADMIN,
        targetRole: 'admin',
      }).allowed
    ).toBe(true);

    expect(
      authorizeUserStatusChange({
        actorId: FOUNDER_1,
        actorRole: 'super_admin',
        targetUserId: FOUNDER_2,
        targetRole: 'super_admin',
      }).allowed
    ).toBe(false);

    // Appointed Admin can suspend regular user
    expect(
      authorizeUserStatusChange({
        actorId: APPOINTED_ADMIN,
        actorRole: 'admin',
        targetUserId: REGULAR_USER,
        targetRole: 'user',
      }).allowed
    ).toBe(true);
  });

  it('Phase C & D: safeParseBigInt, formatUtcTimestamp, and BackButton fallback work safely', () => {
    expect(safeParseBigInt('0')).toBe(0n);
    expect(safeParseBigInt('0.00')).toBe(0n);
    expect(safeParseBigInt('10000000.0')).toBe(10_000_000n);
    expect(safeParseBigInt('1e+7')).toBe(10_000_000n);
    expect(safeParseBigInt('not-a-number')).toBe(0n);
    expect(formatUSDC(safeParseBigInt('10500000.00'))).toBe('10.5');

    expect(formatUtcTimestamp('2026-12-09T04:15:00Z')).toBe('2026-12-09 04:15 UTC');
    expect(formatUtcTimestamp('invalid-date')).toBe('—');

    expect(resolveBackTarget(true, '/dashboard')).toEqual({
      useHistoryBack: true,
      targetHref: '/dashboard',
    });
    expect(resolveBackTarget(false, '/dashboard')).toEqual({
      useHistoryBack: false,
      targetHref: '/dashboard',
    });
  });

  it('Phase G: Custodial USDC double-entry journal, deposit replay protection, withdrawal guard, and solvency reconciliation', () => {
    // Double-entry balance check
    expect(
      validateBalancedJournalLines([
        { accountId: 'ext', direction: 'debit', amountBaseUnits: 50_000_000n },
        { accountId: 'u1', direction: 'credit', amountBaseUnits: 50_000_000n },
      ]).balanced
    ).toBe(true);

    expect(
      validateBalancedJournalLines([
        { accountId: 'ext', direction: 'debit', amountBaseUnits: 50_000_000n },
        { accountId: 'u1', direction: 'credit', amountBaseUnits: 49_000_000n },
      ]).balanced
    ).toBe(false);

    // Deposit verification + replay protection
    const deposit = {
      chainId: BASE_SEPOLIA_CHAIN_ID,
      tokenAddress: BASE_SEPOLIA_USDC_ADDRESS,
      txHash: `0x${'a'.repeat(64)}`,
      logIndex: 3,
      blockNumber: 123456n,
      fromAddress: '0x1111111111111111111111111111111111111111',
      toAddress: '0x2222222222222222222222222222222222222222',
      expectedDepositAddress: '0x2222222222222222222222222222222222222222',
      amountBaseUnits: 25_000_000n,
      confirmations: 15,
      receiptSuccess: true,
    };

    const ok = verifyBaseSepoliaUsdcDepositEvent(deposit);
    expect(ok.valid).toBe(true);

    // Replay rejected
    const replay = verifyBaseSepoliaUsdcDepositEvent(deposit, new Set([ok.replayKey]));
    expect(replay.valid).toBe(false);
    expect(replay.reason).toMatch(/replay/i);

    // Wrong chain (Base Mainnet 8453) rejected
    expect(verifyBaseSepoliaUsdcDepositEvent({ ...deposit, chainId: 8453 }).valid).toBe(false);
    // Insufficient confirmations rejected
    expect(verifyBaseSepoliaUsdcDepositEvent({ ...deposit, confirmations: 5 }).valid).toBe(false);

    // Withdrawal validation (MFA + balance + address)
    expect(
      validateWithdrawalRequest({
        destinationAddress: '0x2222222222222222222222222222222222222222',
        amountBaseUnits: 10_000_000n,
        availableBalanceBaseUnits: 25_000_000n,
        mfaVerified: true,
      }).valid
    ).toBe(true);

    expect(
      validateWithdrawalRequest({
        destinationAddress: '0x2222222222222222222222222222222222222222',
        amountBaseUnits: 10_000_000n,
        availableBalanceBaseUnits: 25_000_000n,
        mfaVerified: false,
      }).valid
    ).toBe(false);

    expect(
      validateWithdrawalRequest({
        destinationAddress: '0x2222222222222222222222222222222222222222',
        amountBaseUnits: 30_000_000n,
        availableBalanceBaseUnits: 25_000_000n,
        mfaVerified: true,
      }).valid
    ).toBe(false);

    // Solvency reconciliation
    const solvent = reconcileTreasurySolvency({
      onChainTreasuryBaseUnits: 100_000_000n,
      totalUserAvailableBaseUnits: 60_000_000n,
      totalUserReservedBaseUnits: 15_000_000n,
      totalCompetitionPoolsBaseUnits: 20_000_000n,
      totalWithdrawalPendingBaseUnits: 5_000_000n,
    });
    expect(solvent.solvent).toBe(true);
    expect(solvent.deltaBaseUnits).toBe(0n);

    const deficit = reconcileTreasurySolvency({
      onChainTreasuryBaseUnits: 99_000_000n,
      totalUserAvailableBaseUnits: 60_000_000n,
      totalUserReservedBaseUnits: 15_000_000n,
      totalCompetitionPoolsBaseUnits: 20_000_000n,
      totalWithdrawalPendingBaseUnits: 5_000_000n,
    });
    expect(deficit.solvent).toBe(false);
    expect(deficit.deltaBaseUnits).toBe(-1_000_000n);
  });

  it('Audit Fix #1: Opaque admin selection tokens bind to actor, expire, and reject tampering', () => {
    const now = Date.parse('2026-12-09T12:00:00Z');
    const token = createAdminSelectionToken({
      actorId: FOUNDER_1,
      targetUserId: REGULAR_USER,
      username: 'player_one',
      nowMs: now,
    });

    // Opaque token does not expose raw plaintext UUID
    expect(token).not.toContain(REGULAR_USER);

    // Valid for same actor before expiry
    const ok = verifyAdminSelectionToken(token, FOUNDER_1, now + 60_000);
    expect(ok.valid).toBe(true);
    if (ok.valid) {
      expect(ok.targetUserId).toBe(REGULAR_USER);
      expect(ok.username).toBe('player_one');
    }

    // Rejected for different administrator session
    expect(verifyAdminSelectionToken(token, FOUNDER_2, now + 60_000).valid).toBe(false);

    // Rejected after 10-minute expiry
    expect(verifyAdminSelectionToken(token, FOUNDER_1, now + 11 * 60_000).valid).toBe(false);

    // Rejected when tampered
    expect(verifyAdminSelectionToken(`${token}tampered`, FOUNDER_1, now + 1000).valid).toBe(false);
  });
});

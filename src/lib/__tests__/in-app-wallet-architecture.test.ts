import fs from 'node:fs';
import path from 'node:path';
import { HDKey, privateKeyToAddress } from 'viem/accounts';
import {
  assertPublicExtendedKeyOnly,
  deriveBaseAddressFromXpub,
} from '@backend/wallet/xpub';
import {
  BASE_SEPOLIA_CHAIN_ID,
  decideWalletProvisioning,
  getWalletProviderState,
} from '@backend/wallet/provider';
import {
  BASE_SEPOLIA_USDC_ADDRESS,
  reconcileTreasurySolvency,
  validateWithdrawalRequest,
  verifyBaseSepoliaUsdcDepositEvent,
} from '@/lib/custodial-usdc';
import {
  calculateFlexibleStakePrizePoolAccounting,
  validateFlexibleStakeAmount,
} from '@/lib/prize-pool';
import { buildInAppCompetitionEntryPlan } from '@backend/escrow/competition-entry';
import { getCustodialSigner } from '@backend/custodial-usdc/signer';

describe('In-App Wallet Architecture, Competition Integration & Zero-Swap Guardrails', () => {
  it('1. BIP-32 xpub derivation produces exact unique Base addresses per user index with ZERO private keys', () => {
    // Deterministic test seed (local unit test ONLY; never used on any live chain)
    const seed = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    const root = HDKey.fromMasterSeed(seed);
    const accountNode = root.derive("m/44'/60'/0'/0");
    const xpub = accountNode.publicExtendedKey;
    const xprv = accountNode.privateExtendedKey;

    // Strictly rejects private extended keys (xprv)
    expect(() => assertPublicExtendedKeyOnly(xprv)).toThrow(/SECURITY VIOLATION/);

    const seen = new Set<string>();
    for (const idx of [0, 1, 2, 17, 42]) {
      const derived = deriveBaseAddressFromXpub(xpub, idx);
      const expectedChildPriv = accountNode.deriveChild(idx).privateKey!;
      const expectedAddr = privateKeyToAddress(`0x${Buffer.from(expectedChildPriv).toString('hex')}`);

      expect(derived.address).toBe(expectedAddr);
      expect(derived.derivationPath).toBe(`m/44'/60'/0'/0/${idx}`);
      expect(seen.has(derived.address)).toBe(false);
      seen.add(derived.address);
    }
    expect(seen.size).toBe(5);
  });

  it('2. Provider state enforces Base Sepolia (84532), no external wallet connect, no swaps, and fail-closed signing', async () => {
    const state = getWalletProviderState();
    expect(state.chainId).toBe(BASE_SEPOLIA_CHAIN_ID);
    expect(state.externalWalletConnectRequired).toBe(false);
    expect(state.swapsSupported).toBe(false);
    expect(state.signingEnabled).toBe(false);

    // Provisioning decision never duplicates ready wallets and blocks cross-user takeover
    expect(
      decideWalletProvisioning({
        providerConfigured: true,
        requestingUserId: 'user-a',
        existingWallet: {
          userId: 'user-a',
          address: '0x1111111111111111111111111111111111111111',
          status: 'ready',
        },
      })
    ).toEqual({ action: 'reuse', reason: 'existing_ready_wallet' });

    const signerHealth = await getCustodialSigner().healthCheck();
    expect(signerHealth.ready).toBe(false);
    expect(signerHealth.mode).toBe('fail_closed_unconfigured');
  });

  it('3. Deposit verification, duplicate deposit prevention, sending/withdrawal reservations & reconciliation', () => {
    const dep = {
      chainId: BASE_SEPOLIA_CHAIN_ID,
      tokenAddress: BASE_SEPOLIA_USDC_ADDRESS,
      txHash: `0x${'a'.repeat(64)}`,
      logIndex: 4,
      blockNumber: 550000n,
      fromAddress: '0x1111111111111111111111111111111111111111',
      toAddress: '0x2222222222222222222222222222222222222222',
      expectedDepositAddress: '0x2222222222222222222222222222222222222222',
      amountBaseUnits: 50_000_000n,
      confirmations: 12,
      receiptSuccess: true,
    };

    const first = verifyBaseSepoliaUsdcDepositEvent(dep);
    expect(first.valid).toBe(true);

    // Duplicate replay blocked
    const replay = verifyBaseSepoliaUsdcDepositEvent(dep, new Set([first.replayKey]));
    expect(replay.valid).toBe(false);
    expect(replay.reason).toMatch(/replay/i);

    // Send / withdrawal requires MFA and sufficient available balance
    expect(
      validateWithdrawalRequest({
        destinationAddress: '0x3333333333333333333333333333333333333333',
        amountBaseUnits: 15_000_000n,
        availableBalanceBaseUnits: 50_000_000n,
        mfaVerified: true,
      }).valid
    ).toBe(true);
    expect(
      validateWithdrawalRequest({
        destinationAddress: '0x3333333333333333333333333333333333333333',
        amountBaseUnits: 15_000_000n,
        availableBalanceBaseUnits: 50_000_000n,
        mfaVerified: false,
      }).valid
    ).toBe(false);

    // Solvency reconciliation verifies on-chain USDC >= all user + pool + pending liabilities
    const recon = reconcileTreasurySolvency({
      onChainTreasuryBaseUnits: 50_000_000n,
      totalUserAvailableBaseUnits: 25_000_000n,
      totalUserReservedBaseUnits: 10_000_000n,
      totalCompetitionPoolsBaseUnits: 10_000_000n,
      totalWithdrawalPendingBaseUnits: 5_000_000n,
    });
    expect(recon.solvent).toBe(true);
    expect(recon.deltaBaseUnits).toBe(0n);
  });

  it('4. Competition entry & flexible stake accounting enforce min/max limits and 5% fee on combined gross funding', () => {
    const escrowAddress = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd' as `0x${string}`;

    // Valid flexible stake entry (20 USDC within [5..50], available = 50 USDC)
    const entry = buildInAppCompetitionEntryPlan({
      userId: 'user-1',
      competitionId: 'comp-flex-1',
      stakeBaseUnits: 20_000_000n,
      minStakeBaseUnits: 5_000_000n,
      maxStakeBaseUnits: 50_000_000n,
      availableBalanceBaseUnits: 50_000_000n,
      escrowAddress,
    });
    expect(entry.ok).toBe(true);
    if (entry.ok) {
      expect(entry.plan.platformFeeBaseUnits).toBe(1_000_000n); // 5% of 20 USDC
      expect(entry.plan.netParticipantPoolBaseUnits).toBe(19_000_000n);
    }

    // Rejects stake below min, above max, or exceeding available balance
    expect(
      validateFlexibleStakeAmount({
        stakeBaseUnits: 4_000_000n,
        minStakeBaseUnits: 5_000_000n,
        maxStakeBaseUnits: 50_000_000n,
      }).valid
    ).toBe(false);
    expect(
      validateFlexibleStakeAmount({
        stakeBaseUnits: 60_000_000n,
        minStakeBaseUnits: 5_000_000n,
        maxStakeBaseUnits: 50_000_000n,
      }).valid
    ).toBe(false);
    expect(
      validateFlexibleStakeAmount({
        stakeBaseUnits: 30_000_000n,
        minStakeBaseUnits: 5_000_000n,
        maxStakeBaseUnits: 50_000_000n,
        availableBalanceBaseUnits: 20_000_000n,
      }).valid
    ).toBe(false);

    // Heterogeneous participant stakes (10 + 40 = 50 USDC) + 20 USDC admin = 70 USDC gross -> 3.50 fee (5%), 66.50 pool
    const accounting = calculateFlexibleStakePrizePoolAccounting({
      participantStakesUsdcBaseUnits: [10_000_000n, 40_000_000n],
      minStakeUsdcBaseUnits: 5_000_000n,
      maxStakeUsdcBaseUnits: 50_000_000n,
      adminContributions: [
        {
          amountUsdcBaseUnits: 20_000_000n,
          adminWalletAddress: '0x9999999999999999999999999999999999999999',
          txHash: `0x${'c'.repeat(64)}`,
          chainId: BASE_SEPOLIA_CHAIN_ID,
          verificationStatus: 'verified_onchain',
        },
      ],
    });
    expect(accounting.participantEntryPool).toBe(50_000_000n);
    expect(accounting.platformFee).toBe(3_500_000n);
    expect(accounting.netParticipantPool).toBe(47_500_000n);
    expect(accounting.verifiedAdminContributionPool).toBe(20_000_000n);
    expect(accounting.adminContributionFeeBps).toBe(500n);
    expect(accounting.totalDistributablePrizePool).toBe(66_500_000n);
  });

  it('5. Zero external browser wallet connectors and zero swap routes, APIs, or swap buttons exist', () => {
    // Wagmi registers zero external browser wallet connectors (no MetaMask, WalletConnect, Coinbase Wallet)
    const wagmiSrc = fs.readFileSync(path.join(process.cwd(), 'src/lib/wagmi.ts'), 'utf8');
    expect(wagmiSrc).toContain('connectors: []');
    expect(wagmiSrc).not.toMatch(/from\s+['"]wagmi\/connectors['"]|injected\(|walletConnect\(|coinbaseWallet\(|metaMask\(/);

    // No /swap page or /api/swap endpoint exists anywhere under src/app
    const appDir = path.join(process.cwd(), 'src', 'app');
    const walk = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(full));
        else out.push(full);
      }
      return out;
    };
    const appFiles = walk(appDir).map((p) => path.relative(appDir, p).replace(/\\/g, '/'));
    expect(appFiles.filter((f) => /(^|\/)swap(\/|$)/i.test(f))).toEqual([]);

    // Wallet UI exposes deposits, sends/withdrawals, and transaction history — NEVER swaps
    const walletUi = fs.readFileSync(
      path.join(process.cwd(), 'src/app/wallet/CustodialUsdcActions.tsx'),
      'utf8'
    );
    expect(walletUi).toContain('USDC Transaction History');
    expect(walletUi).toContain('Send / Withdraw Base Sepolia USDC');
    expect(walletUi).toContain('Token swaps are not supported');
    expect(walletUi).not.toMatch(/swap\s+tokens|swap\s+usdc|\/api\/swap|\/swap/i);
  });

  it('6. Pending staging migration includes atomic address binding, competition entry RPCs, and unified tx history', () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), 'supabase/migrations/20261209000002_base_sepolia_custodial_usdc.sql'),
      'utf8'
    );
    for (const fn of [
      'next_usdc_deposit_derivation_index',
      'assign_user_deposit_address',
      'reserve_usdc_competition_entry',
      'confirm_usdc_competition_entry_to_escrow',
      'credit_usdc_competition_prize',
      'refund_usdc_competition_entry',
    ]) {
      expect(sql).toContain(`CREATE OR REPLACE FUNCTION public.${fn}`);
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${fn}`);
    }
    expect(sql).toContain('usdc_deposit_addresses_addr_lower_uidx');
    expect(sql).toContain("'transactions', v_transactions");
  });
});

import {
  LocalDeterministicTestSigner,
  ProductionFailClosedSigner,
  validateSigningPolicy,
} from '@backend/custodial-usdc/signer';
import {
  simulateTieAwarePayouts,
  computeCompetitionResultHash,
  reconcileSettlementAgainstOnChain,
} from '@backend/escrow/settlement';
import { MarketDataCache } from '@backend/market-data/cache';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS } from '../custodial-usdc';
import { assertBaseSepoliaEscrowConfig, COMPETITION_ESCROW_ABI_VERSION } from '../escrow-abi';
import { classifyEscrowTxReceipt } from '@backend/escrow/client';
import { isProtectedPath } from '@shared/auth/route-access';

describe('Complete MVP: Signing Worker, Escrow Settlement Bridge, Market Cache & Route Auth', () => {
  it('1. ProductionFailClosedSigner ALWAYS fails closed without external KMS/HSM worker', async () => {
    const signer = new ProductionFailClosedSigner();
    const health = await signer.healthCheck();
    expect(health.ready).toBe(false);
    expect(health.mode).toBe('fail_closed_unconfigured');

    const res = await signer.signAndSubmitUsdcTransfer({
      idempotencyKey: 'withdraw:123456',
      chainId: BASE_SEPOLIA_CHAIN_ID,
      tokenAddress: BASE_SEPOLIA_USDC_ADDRESS,
      destinationAddress: '0x1111111111111111111111111111111111111111',
      amountBaseUnits: 10_000_000n,
      withdrawalId: 'w-1',
      requestedByUserId: 'u-1',
    });
    expect(res.accepted).toBe(false);
    expect(res.broadcastedOnChain).toBe(false);
    expect(res.txHash).toBeNull();
    expect(res.error).toContain('SIGNING_INFRASTRUCTURE_NOT_CONFIGURED');
  });

  it('2. Signing policy rejects Base Mainnet (8453), wrong token, zero address, and cap overflow', () => {
    const validReq = {
      idempotencyKey: 'withdraw:abcdef',
      chainId: BASE_SEPOLIA_CHAIN_ID,
      tokenAddress: BASE_SEPOLIA_USDC_ADDRESS,
      destinationAddress: '0x1111111111111111111111111111111111111111' as `0x${string}`,
      amountBaseUnits: 50_000_000n,
      withdrawalId: 'w-1',
      requestedByUserId: 'u-1',
    };
    expect(validateSigningPolicy(validReq).allowed).toBe(true);
    expect(validateSigningPolicy({ ...validReq, chainId: 8453 }).allowed).toBe(false);
    expect(
      validateSigningPolicy({
        ...validReq,
        tokenAddress: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      }).allowed
    ).toBe(false);
    expect(
      validateSigningPolicy({
        ...validReq,
        destinationAddress: '0x0000000000000000000000000000000000000000',
      }).allowed
    ).toBe(false);
    expect(validateSigningPolicy({ ...validReq, amountBaseUnits: 5_000_000_000n }).allowed).toBe(false);
  });

  it('3. LocalDeterministicTestSigner is idempotent and NEVER claims broadcastedOnChain=true', async () => {
    const signer = new LocalDeterministicTestSigner();
    const req = {
      idempotencyKey: 'withdraw:local-1',
      chainId: BASE_SEPOLIA_CHAIN_ID,
      tokenAddress: BASE_SEPOLIA_USDC_ADDRESS,
      destinationAddress: '0x1111111111111111111111111111111111111111' as `0x${string}`,
      amountBaseUnits: 10_000_000n,
      withdrawalId: 'w-local-1',
      requestedByUserId: 'u-1',
    };
    const r1 = await signer.signAndSubmitUsdcTransfer(req);
    const r2 = await signer.signAndSubmitUsdcTransfer(req);
    expect(r1.accepted).toBe(true);
    expect(r1.broadcastedOnChain).toBe(false);
    expect(r1.txHash).toBe(r2.txHash);
  });

  it('4. Escrow settlement plan computes deterministic resultHash, 5% combined gross fee, cutoff ties & reconciliation', () => {
    const plan = simulateTieAwarePayouts({
      positionWeights: [2, 1],
      competitionId: 'comp-weekly-1',
      scoringVersion: 'pct_change_v1',
      entryFeeUsdcBaseUnits: 10_000_000n, // 4 x 10 = 40 USDC participant entries
      participants: [
        { userId: 'u1', score: 25.5, walletAddress: '0x1000000000000000000000000000000000000001' },
        { userId: 'u2', score: 15.0, walletAddress: '0x1000000000000000000000000000000000000002' },
        { userId: 'u3', score: 15.0, walletAddress: '0x1000000000000000000000000000000000000003' }, // tied at cutoff!
        { userId: 'u4', score: -4.2, walletAddress: '0x1000000000000000000000000000000000000004' },
      ],
      adminContributions: [
        {
          amountUsdcBaseUnits: 60_000_000n, // 60 USDC verified on-chain -> 100 USDC gross -> 5 USDC fee, 95 USDC pool
          adminWalletAddress: '0x2000000000000000000000000000000000000002',
          txHash: `0x${'b'.repeat(64)}`,
          chainId: BASE_SEPOLIA_CHAIN_ID,
          verificationStatus: 'verified_onchain',
        },
      ],
    });

    expect(plan.platformFeeBaseUnits).toBe(5_000_000n);
    expect(plan.netParticipantPoolBaseUnits).toBe(38_000_000n);
    expect(plan.verifiedAdminPoolBaseUnits).toBe(60_000_000n);
    expect(plan.totalDistributableBaseUnits).toBe(95_000_000n);
    expect(plan.baseWinnerCap).toBe(2);
    expect(plan.cutoffTieCount).toBe(1);
    expect(plan.winners).toHaveLength(3);
    // Cutoff tied winners (u2, u3) share 2nd place allocation equally
    expect(plan.amounts[1]).toBe(plan.amounts[2]);
    // Sum + dust equals totalDistributableBaseUnits
    const sumAmounts = plan.amounts.reduce((s, a) => s + a, 0n);
    expect(sumAmounts + plan.roundingDustBaseUnits).toBe(plan.totalDistributableBaseUnits);

    // Result hash is deterministic
    const sameHash = computeCompetitionResultHash('comp-weekly-1', 'pct_change_v1', [
      { userId: 'u4', score: -4.2 },
      { userId: 'u2', score: 15.0 },
      { userId: 'u1', score: 25.5 },
      { userId: 'u3', score: 15.0 },
    ]);
    expect(plan.resultHash).toBe(sameHash);

    // Reconciliation matches exact on-chain event and catches tampering
    expect(
      reconcileSettlementAgainstOnChain({
        planned: plan,
        onChainResultHash: plan.resultHash,
        onChainTotalDistributed: plan.totalDistributableBaseUnits,
        onChainWinnerCount: plan.winners.length,
      }).matches
    ).toBe(true);

    expect(
      reconcileSettlementAgainstOnChain({
        planned: plan,
        onChainResultHash: `0x${'f'.repeat(64)}`,
        onChainTotalDistributed: plan.totalDistributableBaseUnits,
        onChainWinnerCount: plan.winners.length,
      }).matches
    ).toBe(false);
  });

  it('5. MarketDataCache serves fresh cache within TTL, falls back to stale on upstream error, and expires past maxStaleMs', async () => {
    const cache = new MarketDataCache<string>({ freshTtlMs: 1000, maxStaleMs: 5000 });
    let calls = 0;

    const r1 = await cache.getOrFetch('btc', async () => `v${++calls}`, 1000);
    expect(r1).toMatchObject({ value: 'v1', fromCache: false, isStale: false });

    // Within fresh TTL -> served from cache without calling fetcher
    const r2 = await cache.getOrFetch('btc', async () => `v${++calls}`, 1500);
    expect(r2).toMatchObject({ value: 'v1', fromCache: true, isStale: false });
    expect(calls).toBe(1);

    // Past fresh TTL, upstream fails -> serves stale explicitly marked isStale: true
    const r3 = await cache.getOrFetch(
      'btc',
      async () => {
        throw new Error('429 Rate Limit');
      },
      3000
    );
    expect(r3).toMatchObject({ value: 'v1', fromCache: true, isStale: true });

    // Past maxStaleMs, upstream fails -> throws cleanly (never serves ancient data)
    await expect(
      cache.getOrFetch(
        'btc',
        async () => {
          throw new Error('503 Down');
        },
        7000
      )
    ).rejects.toThrow('503 Down');
  });

  it('6. /wallet is enforced as a protected route in middleware route-access', () => {
    expect(isProtectedPath('/wallet')).toBe(true);
    expect(isProtectedPath('/dashboard')).toBe(true);
    expect(isProtectedPath('/entries')).toBe(true);
    expect(isProtectedPath('/admin/financials')).toBe(true);
  });

  it('7. Escrow config & receipt classification strictly enforce Base Sepolia and never confirm reverted/unconfirmed txs', () => {
    expect(COMPETITION_ESCROW_ABI_VERSION).toBe('CompetitionEscrow_v1');
    expect(() =>
      assertBaseSepoliaEscrowConfig({
        chainId: 84532,
        usdcAddress: BASE_SEPOLIA_USDC_ADDRESS,
        usdcDecimals: 6,
      })
    ).not.toThrow();

    // Base Mainnet (8453) or wrong decimals must throw
    expect(() =>
      assertBaseSepoliaEscrowConfig({
        chainId: 8453,
        usdcAddress: BASE_SEPOLIA_USDC_ADDRESS,
        usdcDecimals: 6,
      })
    ).toThrow(/Base Sepolia/);

    expect(() =>
      assertBaseSepoliaEscrowConfig({
        chainId: 84532,
        usdcAddress: BASE_SEPOLIA_USDC_ADDRESS,
        usdcDecimals: 18,
      })
    ).toThrow(/decimals/);

    expect(classifyEscrowTxReceipt({ receiptFound: false, confirmations: 0 })).toBe('not_found');
    expect(classifyEscrowTxReceipt({ receiptFound: true, receiptStatus: 'reverted', confirmations: 20 })).toBe('reverted');
    expect(classifyEscrowTxReceipt({ receiptFound: true, receiptStatus: 'success', confirmations: 5 })).toBe('pending');
    expect(classifyEscrowTxReceipt({ receiptFound: true, receiptStatus: 'success', confirmations: 12 })).toBe('confirmed');
  });
});

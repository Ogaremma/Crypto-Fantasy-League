import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  COMPETITION_ESCROW_ABI,
  ERC20_METADATA_ABI,
  resolveBaseSepoliaEscrowConfig,
} from '@/lib/escrow-abi';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS } from '@/lib/custodial-usdc';
import { classifyEscrowTxReceipt } from '@backend/escrow/client';
import { computeWatcherBlockWindows } from '@backend/custodial-usdc/watcher';
import { getCustodialSigner } from '@backend/custodial-usdc/signer';

describe('Base Sepolia (84532) Deployment Preparation Package', () => {
  it('1. resolveBaseSepoliaEscrowConfig enforces Base Sepolia (84532), native USDC (6 decimals), and valid escrow address', () => {
    const defaultCfg = resolveBaseSepoliaEscrowConfig({});
    expect(defaultCfg).toEqual({
      chainId: BASE_SEPOLIA_CHAIN_ID,
      usdcAddress: BASE_SEPOLIA_USDC_ADDRESS,
      usdcDecimals: 6,
      escrowAddress: null,
    });

    const deployedAddr = '0x1234567890abcdef1234567890abcdef12345678';
    const configured = resolveBaseSepoliaEscrowConfig({
      NEXT_PUBLIC_CHAIN_ID: '84532',
      NEXT_PUBLIC_USDC_ADDRESS: BASE_SEPOLIA_USDC_ADDRESS,
      NEXT_PUBLIC_USDC_DECIMALS: '6',
      NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS: deployedAddr,
    });
    expect(configured.escrowAddress).toBe(deployedAddr);

    // Rejects Base Mainnet (8453)
    expect(() =>
      resolveBaseSepoliaEscrowConfig({
        NEXT_PUBLIC_CHAIN_ID: '8453',
      })
    ).toThrow(/Base Sepolia/);

    // Rejects Base Mainnet USDC address
    expect(() =>
      resolveBaseSepoliaEscrowConfig({
        NEXT_PUBLIC_USDC_ADDRESS: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
      })
    ).toThrow(/native USDC/);

    // Rejects zero escrow address
    expect(() =>
      resolveBaseSepoliaEscrowConfig({
        COMPETITION_ESCROW_ADDRESS: '0x0000000000000000000000000000000000000000',
      })
    ).toThrow(/zero address/);

    // Rejects non-6 decimals
    expect(() =>
      resolveBaseSepoliaEscrowConfig({
        NEXT_PUBLIC_USDC_DECIMALS: '18',
      })
    ).toThrow(/decimals/);
  });

  it('2. COMPETITION_ESCROW_ABI & ERC20_METADATA_ABI expose all lifecycle, inspection, and role methods/events', () => {
    const fnNames = new Set<string>(
      COMPETITION_ESCROW_ABI.filter((i) => i.type === 'function').map((i) => i.name)
    );
    const eventNames = new Set<string>(
      COMPETITION_ESCROW_ABI.filter((i) => i.type === 'event').map((i) => i.name)
    );

    for (const requiredFn of [
      'usdc',
      'platformFeeRecipient',
      'competitionCount',
      'paused',
      'DEFAULT_ADMIN_ROLE',
      'COMPETITION_ADMIN_ROLE',
      'SETTLER_ROLE',
      'PAUSER_ROLE',
      'hasRole',
      'grantRole',
      'revokeRole',
      'createCompetition',
      'updateCompetitionStatus',
      'enterCompetition',
      'contributeAdminPrize',
      'settleCompetition',
      'claimPrize',
      'claimPlatformFees',
      'cancelCompetition',
      'claimRefund',
      'reclaimAdminContributionOnCancel',
      'getCompetition',
      'claimablePrizes',
      'hasEntered',
    ]) {
      expect(fnNames.has(requiredFn)).toBe(true);
    }

    for (const requiredEvent of [
      'CompetitionCreated',
      'CompetitionStatusUpdated',
      'CompetitionEntered',
      'AdminPrizeContributed',
      'CompetitionSettled',
      'PrizeAllocated',
      'PrizeClaimed',
      'PlatformFeeClaimed',
      'CompetitionCancelled',
      'EntryRefunded',
      'AdminContributionReclaimed',
    ]) {
      expect(eventNames.has(requiredEvent)).toBe(true);
    }

    const erc20Fns = new Set(ERC20_METADATA_ABI.filter((i) => i.type === 'function').map((i) => i.name));
    expect(erc20Fns.has('decimals')).toBe(true);
    expect(erc20Fns.has('symbol')).toBe(true);
    expect(erc20Fns.has('balanceOf')).toBe(true);
  });

  it('3. computeWatcherBlockWindows enforces >=12 confirmation lag, chunks ranges, and advances cursors safely', () => {
    // Even if caller passes minConfirmations=3, hard floor of 12 is enforced (safeBlock = 1000 - 11 = 989)
    const res1 = computeWatcherBlockWindows({
      lastProcessedBlock: 900n,
      latestBlock: 1000n,
      minConfirmations: 3,
      maxBlockRange: 50n,
    });
    expect(res1.safeBlock).toBe(989n);
    expect(res1.windows).toEqual([
      { fromBlock: 901n, toBlock: 950n },
      { fromBlock: 951n, toBlock: 989n },
    ]);

    // Caught up cursor produces zero windows
    const res2 = computeWatcherBlockWindows({
      lastProcessedBlock: 989n,
      latestBlock: 1000n,
      minConfirmations: 12,
    });
    expect(res2.windows).toEqual([]);

    // Fresh cursor starts at explicit startBlock (e.g. deployment block)
    const res3 = computeWatcherBlockWindows({
      lastProcessedBlock: null,
      latestBlock: 5000n,
      startBlock: 4980n,
      minConfirmations: 12,
      maxBlockRange: 100n,
    });
    expect(res3.safeBlock).toBe(4989n);
    expect(res3.windows).toEqual([{ fromBlock: 4980n, toBlock: 4989n }]);
  });

  it('4. classifyEscrowTxReceipt enforces >=12 confirmation floor and never confirms reverted txs', () => {
    expect(
      classifyEscrowTxReceipt({
        receiptFound: true,
        receiptStatus: 'success',
        confirmations: 11,
        minConfirmations: 1, // floor of 12 must override!
      })
    ).toBe('pending');

    expect(
      classifyEscrowTxReceipt({
        receiptFound: true,
        receiptStatus: 'success',
        confirmations: 12,
        minConfirmations: 1,
      })
    ).toBe('confirmed');
  });

  it('5. Foundry scripts, foundry.toml, and custodial signer uphold Base Sepolia & fail-closed invariants', async () => {
    const deployScript = fs.readFileSync(
      path.join(process.cwd(), 'contracts/script/DeployCompetitionEscrow.s.sol'),
      'utf8'
    );
    expect(deployScript).toContain('BASE_SEPOLIA_CHAIN_ID = 84532');
    expect(deployScript).toContain('0x036CbD53842c5426634e7929541eC2318f3dCF7e');
    expect(deployScript).toContain('IERC20Metadata(usdcAddress).decimals() == 6');
    expect(deployScript).toContain('feeRecipient != superAdmin');
    expect(deployScript).toContain('superAdminIsContract || allowEoaSuperAdmin');

    const foundryToml = fs.readFileSync(path.join(process.cwd(), 'contracts/foundry.toml'), 'utf8');
    expect(foundryToml).toContain('base_sepolia');
    expect(foundryToml).toContain('chainid=84532');
    expect(foundryToml).not.toContain('base_mainnet =');

    const signer = getCustodialSigner();
    const health = await signer.healthCheck();
    expect(health.ready).toBe(false);
    expect(health.mode).toBe('fail_closed_unconfigured');
  });

  it('6. base-sepolia-preflight.mjs uses gas-based deployer balance check with safety margin and retains all security checks', () => {
    const preflightPath = path.join(process.cwd(), 'scripts/base-sepolia-preflight.mjs');
    const preflightSrc = fs.readFileSync(preflightPath, 'utf8');

    // Arbitrary 0.01 ETH hard blocker removed
    expect(preflightSrc).not.toContain('MIN_DEPLOYER_ETH_WEI');
    expect(preflightSrc).not.toContain('0.01 ETH');

    // All required security checks retained
    expect(preflightSrc).toContain('BASE_SEPOLIA_CHAIN_ID = 84532');
    expect(preflightSrc).toContain('0x036CbD53842c5426634e7929541eC2318f3dCF7e');
    expect(preflightSrc).toContain('NEXT_PUBLIC_ENABLE_MAINNET');
    expect(preflightSrc).toContain('DEPLOYER_ADDRESS');
    expect(preflightSrc).toContain('ESCROW_SUPER_ADMIN');
    expect(preflightSrc).toContain('PLATFORM_FEE_RECIPIENT');
    expect(preflightSrc).toContain('BASESCAN_API_KEY');
    expect(preflightSrc).toContain('STAGING_SUPABASE_URL');
    expect(preflightSrc).toContain('evaluateDeployerGasCoverage');

    // Exercise live ESM helper across passing, boundary, insufficient, and gas-spike scenarios
    const moduleUrl = pathToFileURL(preflightPath).href;
    const probe = `
      import { evaluateDeployerGasCoverage } from ${JSON.stringify(moduleUrl)};
      const gas = 3023770n;
      const liveGasPrice = 7000000n; // 0.007 gwei
      const realBal = 9999627043490297n; // ~0.009999627 ETH
      const passLive = evaluateDeployerGasCoverage({ balanceWei: realBal, gasEstimate: gas, gasPriceWei: liveGasPrice });
      const failBelowRaw = evaluateDeployerGasCoverage({ balanceWei: 10000000000000n, gasEstimate: gas, gasPriceWei: liveGasPrice });
      const failBelowMargin = evaluateDeployerGasCoverage({ balanceWei: 50000000000000n, gasEstimate: gas, gasPriceWei: liveGasPrice });
      const passExactBoundary = evaluateDeployerGasCoverage({ balanceWei: passLive.requiredWei, gasEstimate: gas, gasPriceWei: liveGasPrice });
      const failGasSpike = evaluateDeployerGasCoverage({ balanceWei: realBal, gasEstimate: gas, gasPriceWei: 2000000000n }); // 2 gwei
      console.log(JSON.stringify({
        passLive: { sufficient: passLive.sufficient, est: passLive.estimatedCostWei.toString(), req: passLive.requiredWei.toString() },
        failBelowRaw: { sufficient: failBelowRaw.sufficient },
        failBelowMargin: { sufficient: failBelowMargin.sufficient },
        passExactBoundary: { sufficient: passExactBoundary.sufficient },
        failGasSpike: { sufficient: failGasSpike.sufficient, req: failGasSpike.requiredWei.toString() },
      }));
    `;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', probe], {
      encoding: 'utf8',
    });
    const res = JSON.parse(out.trim());

    expect(res.passLive.sufficient).toBe(true);
    expect(BigInt(res.passLive.est)).toBe(3023770n * 7000000n);
    expect(BigInt(res.passLive.req)).toBe(3023770n * 7000000n * 3n + 200_000_000_000_000n);
    expect(res.failBelowRaw.sufficient).toBe(false);
    expect(res.failBelowMargin.sufficient).toBe(false);
    expect(res.passExactBoundary.sufficient).toBe(true);
    expect(res.failGasSpike.sufficient).toBe(false);
  });
});

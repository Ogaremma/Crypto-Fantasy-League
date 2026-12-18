/**
 * @jest-environment node
 */

jest.mock('server-only', () => ({}));
jest.mock('wagmi', () => ({
  createConfig: jest.fn((cfg: unknown) => cfg),
  http: jest.fn((url: string) => ({ url })),
}));
jest.mock('wagmi/chains', () => ({
  baseSepolia: { id: 84532, name: 'Base Sepolia' },
}));

import fs from 'node:fs';
import path from 'node:path';
import {
  prepareEscrowSettlementForCompetition,
  verifyAndLinkEscrowCompetition,
  verifyAndRecordAdminPrizeFunding,
  verifyAndConfirmEscrowSettlement,
  verifyAndRecordEscrowLifecycleTx,
  verifyAndRecordParticipantEscrowEntry,
} from '@backend/escrow/service';
import {
  buildInAppCompetitionEntryPlan,
  confirmInAppWalletCompetitionEntryToEscrow,
  isPaidUsdcEntryEnabled,
} from '@backend/escrow/competition-entry';
import type { VerifiedEscrowTxReceipt } from '@backend/escrow/client';
import { COMPETITION_ESCROW_ABI, resolveBaseSepoliaEscrowConfig } from '@/lib/escrow-abi';
import { COMPETITION_CONTRACT_ABI, SUPPORTED_CHAINS, getContractAddress, getUsdcAddress } from '@/lib/wagmi';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS } from '@/lib/custodial-usdc';

const ESCROW_ADDR = '0x1b4B825394FD6C09fbaf5d9282Fca86bD9fBC923' as const;
const ADMIN_WALLET = '0xC76fc317d0EEC6e9AF8f6e9231517Fa8E42d3C1c' as const;
const TX_HASH = ('0x' + 'a'.repeat(64)) as `0x${string}`;
const COMP_ID = '11111111-2222-4333-8444-555555555555';
const USER_ID = '22222222-3333-4444-8555-666666666666';

describe('CompetitionEscrow On-Chain Verification Guardrails', () => {
  it('refuses to link competition if tx has <12 confirmations or reverted', async () => {
    const dbTouch = jest.fn();
    const fakeService = { from: dbTouch } as any;

    const pendingReceipt: VerifiedEscrowTxReceipt = {
      status: 'pending',
      txHash: TX_HASH,
      blockNumber: 100n,
      confirmations: 5,
      events: [{ eventName: 'CompetitionCreated', args: { competitionId: 1n }, logIndex: 0 }],
    };

    const resPending = await verifyAndLinkEscrowCompetition(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: USER_ID },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => pendingReceipt,
        serviceClient: fakeService,
      }
    );
    expect(resPending.ok).toBe(false);
    if (!resPending.ok) expect(resPending.error).toMatch(/5\/12 confirmations/);
    expect(dbTouch).not.toHaveBeenCalled();

    const revertedReceipt: VerifiedEscrowTxReceipt = {
      status: 'reverted',
      txHash: TX_HASH,
      blockNumber: 100n,
      confirmations: 20,
      events: [],
    };
    const resReverted = await verifyAndLinkEscrowCompetition(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: USER_ID },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => revertedReceipt,
        serviceClient: fakeService,
      }
    );
    expect(resReverted.ok).toBe(false);
    if (!resReverted.ok) expect(resReverted.error).toMatch(/reverted/i);
    expect(dbTouch).not.toHaveBeenCalled();
  });

  it('refuses admin prize funding when no AdminPrizeContributed event was emitted', async () => {
    const dbTouch = jest.fn();
    const res = await verifyAndRecordAdminPrizeFunding(
      { competitionId: COMP_ID, txHash: TX_HASH, adminUserId: USER_ID },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => ({
          status: 'confirmed',
          txHash: TX_HASH,
          blockNumber: 120n,
          confirmations: 15,
          events: [],
        }),
        serviceClient: { from: dbTouch, rpc: dbTouch } as any,
      }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/No AdminPrizeContributed event/);
    expect(dbTouch).not.toHaveBeenCalled();
  });

  it('refuses settlement confirmation when CompetitionSettled event is missing', async () => {
    const res = await verifyAndConfirmEscrowSettlement(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: USER_ID },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => ({
          status: 'confirmed',
          txHash: TX_HASH,
          blockNumber: 200n,
          confirmations: 14,
          events: [{ eventName: 'CompetitionEntered', args: {}, logIndex: 0 }],
        }),
        serviceClient: {} as any,
      }
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/No CompetitionSettled event/);
  });

  it('rejects participant escrow entry confirmation if receipt is unconfirmed or stake mismatches', async () => {
    const planRes = buildInAppCompetitionEntryPlan({
      userId: USER_ID,
      competitionId: COMP_ID,
      stakeBaseUnits: 10_000_000n,
      minStakeBaseUnits: 5_000_000n,
      maxStakeBaseUnits: 50_000_000n,
      availableBalanceBaseUnits: 50_000_000n,
      escrowAddress: ESCROW_ADDR,
    });
    expect(planRes.ok).toBe(true);
    if (!planRes.ok) return;

    const unconfirmedRes = await confirmInAppWalletCompetitionEntryToEscrow(planRes.plan, TX_HASH, {
      verifiedReceipt: {
        status: 'pending',
        txHash: TX_HASH,
        blockNumber: 50n,
        confirmations: 3,
        events: [
          {
            eventName: 'CompetitionEntered',
            args: { participant: ADMIN_WALLET, entryFee: 10_000_000n },
            logIndex: 0,
          },
        ],
      },
    });
    expect(unconfirmedRes.ok).toBe(false);
    if (!unconfirmedRes.ok) expect(unconfirmedRes.error).toMatch(/3\/12 confirmations/);

    const mismatchRes = await confirmInAppWalletCompetitionEntryToEscrow(planRes.plan, TX_HASH, {
      verifiedReceipt: {
        status: 'confirmed',
        txHash: TX_HASH,
        blockNumber: 50n,
        confirmations: 15,
        events: [
          {
            eventName: 'CompetitionEntered',
            args: { participant: ADMIN_WALLET, entryFee: 5_000_000n },
            logIndex: 0,
          },
        ],
      },
    });
    expect(mismatchRes.ok).toBe(false);
    if (!mismatchRes.ok) expect(mismatchRes.error).toMatch(/does not match reserved stake/);
  });

  it('matches the compiled CompetitionEscrow.sol ABI across all functions, events, and custom errors', () => {
    const artifactPath = path.join(
      process.cwd(),
      'contracts',
      'out',
      'CompetitionEscrow.sol',
      'CompetitionEscrow.json'
    );
    if (!fs.existsSync(artifactPath)) return;
    const artifact = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
    const solidityItems = (artifact.abi as Array<{ type: string; name?: string }>).filter(
      (i) => i.type !== 'constructor'
    );

    const abiKey = (item: { type: string; name?: string }) => `${item.type}:${item.name ?? ''}`;
    const solSet = new Set(solidityItems.map(abiKey));
    const tsSet = new Set(
      (COMPETITION_ESCROW_ABI as readonly { type: string; name?: string }[]).map(abiKey)
    );

    expect([...tsSet].sort()).toEqual([...solSet].sort());
    expect(COMPETITION_CONTRACT_ABI).toBe(COMPETITION_ESCROW_ABI);
  });

  it('enforces Base Sepolia (84532), deployed staging contract, env consistency, and fail-closed paid entry', () => {
    expect(isPaidUsdcEntryEnabled()).toBe(false);
    expect(SUPPORTED_CHAINS).toHaveLength(1);
    expect(SUPPORTED_CHAINS[0].id).toBe(BASE_SEPOLIA_CHAIN_ID);
    expect(getContractAddress(8453)).toBeUndefined();
    expect(getUsdcAddress(8453)).toBeUndefined();
    expect(getUsdcAddress(BASE_SEPOLIA_CHAIN_ID)).toBe(BASE_SEPOLIA_USDC_ADDRESS);

    // Rejects mismatch between server and public escrow addresses
    expect(() =>
      resolveBaseSepoliaEscrowConfig({
        NEXT_PUBLIC_CHAIN_ID: '84532',
        NEXT_PUBLIC_USDC_ADDRESS: BASE_SEPOLIA_USDC_ADDRESS,
        NEXT_PUBLIC_USDC_DECIMALS: '6',
        COMPETITION_ESCROW_ADDRESS: ESCROW_ADDR,
        NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS: ADMIN_WALLET,
      })
    ).toThrow(/mismatch/i);

    // Rejects mainnet enablement
    expect(() =>
      resolveBaseSepoliaEscrowConfig({
        NEXT_PUBLIC_ENABLE_MAINNET: 'true',
      })
    ).toThrow(/Mainnet is disabled/i);

    // Exercise the config resolver with explicit test input; CI/recovery must not
    // depend on an untracked credential file or claim hosted variable readiness.
    const config = resolveBaseSepoliaEscrowConfig({
      NEXT_PUBLIC_CHAIN_ID: '84532',
      NEXT_PUBLIC_USDC_ADDRESS: BASE_SEPOLIA_USDC_ADDRESS,
      NEXT_PUBLIC_USDC_DECIMALS: '6',
      NEXT_PUBLIC_ENABLE_MAINNET: 'false',
      NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS: ESCROW_ADDR,
      COMPETITION_ESCROW_ADDRESS: ESCROW_ADDR,
      ESCROW_DEPLOYMENT_BLOCK: '70043887',
    });
    expect(config.chainId).toBe(BASE_SEPOLIA_CHAIN_ID);
    expect(config.escrowAddress?.toLowerCase()).toBe(ESCROW_ADDR.toLowerCase());
  });

  it('rejects wrong chainId or wrong contractAddress on receipts before touching DB', async () => {
    const dbTouch = jest.fn();
    const wrongChainRes = await verifyAndLinkEscrowCompetition(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: USER_ID },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => ({
          status: 'confirmed',
          chainId: 8453,
          contractAddress: ESCROW_ADDR,
          txHash: TX_HASH,
          blockNumber: 100n,
          confirmations: 20,
          events: [{ eventName: 'CompetitionCreated', args: { competitionId: 1n }, logIndex: 0 }],
        }),
        serviceClient: { from: dbTouch } as any,
      }
    );
    expect(wrongChainRes.ok).toBe(false);
    if (!wrongChainRes.ok) expect(wrongChainRes.error).toMatch(/chainId mismatch/i);
    expect(dbTouch).not.toHaveBeenCalled();

    const wrongAddrRes = await verifyAndLinkEscrowCompetition(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: USER_ID },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => ({
          status: 'confirmed',
          chainId: BASE_SEPOLIA_CHAIN_ID,
          contractAddress: ADMIN_WALLET,
          txHash: TX_HASH,
          blockNumber: 100n,
          confirmations: 20,
          events: [{ eventName: 'CompetitionCreated', args: { competitionId: 1n }, logIndex: 0 }],
        }),
        serviceClient: { from: dbTouch } as any,
      }
    );
    expect(wrongAddrRes.ok).toBe(false);
    if (!wrongAddrRes.ok) expect(wrongAddrRes.error).toMatch(/contract address mismatch/i);
    expect(dbTouch).not.toHaveBeenCalled();
  });

  it('preserves exact USDC base units (5% combined gross fee, 95% net prize pool) in admin funding & settlement plan', async () => {
    const compUpdates: Array<Record<string, unknown>> = [];
    const fakeService = {
      rpc: jest.fn(async () => ({ data: 'journal-1', error: null })),
      from: jest.fn((table: string) => {
        if (table === 'competitions') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: {
                    id: COMP_ID,
                    status: 'registration_open',
                    entry_fee: '10000000', // 10 USDC in integer base units
                    current_participants: 2,
                    escrow_competition_id: '7',
                    admin_prize_pool: '0',
                  },
                  error: null,
                }),
              }),
            }),
            update: (payload: Record<string, unknown>) => {
              compUpdates.push(payload);
              return { eq: async () => ({ error: null }) };
            },
          };
        }
        if (table === 'wallet_accounts') {
          return { select: () => ({ ilike: () => ({ maybeSingle: async () => ({
            data: { user_id: 'actual-funder', chain_id: 84532, status: 'ready' }, error: null,
          }) }) }) };
        }
        if (table === 'competition_admin_contributions') {
          return {
            upsert: async () => ({ error: null }),
            select: () => ({
              eq: () => ({
                eq: async () => ({
                  count: 1, data: [{ amount_base_units: '100000000' }], // 100 USDC gross admin funding
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === 'entries') {
          return {
            select: () => ({
              eq: () => ({
                eq: async () => ({
                  count: 2, data: [{ entry_stake: '10000000' }, { entry_stake: '10000000' }], // 20 USDC gross entries
                  error: null,
                }),
              }),
            }),
          };
        }
        return { upsert: async () => ({ error: null }) };
      }),
    } as any;

    const fundRes = await verifyAndRecordAdminPrizeFunding(
      { competitionId: COMP_ID, txHash: TX_HASH, adminUserId: USER_ID },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => ({
          status: 'confirmed',
          chainId: BASE_SEPOLIA_CHAIN_ID,
          contractAddress: ESCROW_ADDR,
          txHash: TX_HASH,
          blockNumber: 70044000n,
          confirmations: 15,
          events: [
            {
              eventName: 'AdminPrizeContributed',
              args: { competitionId: 7n, administrator: ADMIN_WALLET, amount: 100_000_000n },
              logIndex: 2,
            },
          ],
        }),
        serviceClient: fakeService,
      }
    );

    expect(fundRes.ok).toBe(true);
    expect(fakeService.rpc).toHaveBeenCalledWith('record_usdc_admin_prize_contribution', expect.objectContaining({ p_admin_user_id: 'actual-funder' }));
    // Combined gross = 20 USDC entries + 100 USDC admin = 120 USDC (120_000_000 base units)
    // 5% platform fee = 6 USDC (6_000_000); 95% net prize pool = 114 USDC (114_000_000)
    expect(compUpdates).toHaveLength(1);
    expect(compUpdates[0].gross_entry_pool).toBe('20000000');
    expect(compUpdates[0].admin_prize_pool).toBe('100.000000');
    expect(compUpdates[0].platform_fee).toBe('6000000');
    expect(compUpdates[0].prize_pool).toBe('114000000');
  });

  it('reconciles approved PrizeAllocated events and rejects competitionId mismatch', async () => {
    const W1 = '0x1111111111111111111111111111111111111111' as const;
    const W2 = '0x2222222222222222222222222222222222222222' as const;
    const W3 = '0x3333333333333333333333333333333333333333' as const;
    const W4 = '0x4444444444444444444444444444444444444444' as const;
    const W5 = '0x5555555555555555555555555555555555555555' as const;
    const W6 = '0x6666666666666666666666666666666666666666' as const;

    const prizeClaimRows: Array<Record<string, unknown>> = [];
    const makeSettlementService = () =>
      ({
        rpc: jest.fn(async () => ({ error: null })),
        from: jest.fn((table: string) => {
          if (table === 'competition_winner_approvals') {
            return { select: () => ({ eq: () => ({ eq: () => ({ order: async () => ({ error: null,
              data: [W1, W2, W3].map((winner_address, i) => ({ approval_batch_id: 'approved',
                user_id: `u${i + 1}`, rank: i + 1, winner_address, amount_base_units: [25000000,18000000,14000000][i] })),
            }) }) }) }) };
          }
          if (table === 'competitions') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: COMP_ID,
                      status: 'completed',
                      scoring_version: 'pct_change_v1',
                      entry_fee: '10000000', // 10 USDC base units
                      current_participants: 6,
                      winner_selection_mode: 'admin_selected',
                      escrow_competition_id: '9',
                    },
                    error: null,
                  }),
                }),
              }),
              update: () => ({ eq: async () => ({ error: null }) }),
            };
          }
          if (table === 'competition_scores') {
            return {
              select: () => ({
                eq: () => ({
                  order: async () => ({
                    data: [
                      { user_id: 'u1', entry_id: 'e1', rank: 1, total_score: 50 },
                      { user_id: 'u2', entry_id: 'e2', rank: 2, total_score: 40 },
                      { user_id: 'u3', entry_id: 'e3', rank: 3, total_score: 30 },
                      { user_id: 'u4', entry_id: 'e4', rank: 4, total_score: 10 },
                      { user_id: 'u5', entry_id: 'e5', rank: 5, total_score: 5 },
                      { user_id: 'u6', entry_id: 'e6', rank: 6, total_score: 1 },
                    ],
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'wallet_accounts') {
            return {
              select: () => ({
                in: () => ({
                  eq: async () => ({
                    data: [
                      ...[W1,W2,W3,W4,W5,W6].map((address,i) => ({ user_id: `u${i+1}`, address, chain_id: 84532 })),
                    ],
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'competition_admin_contributions') {
            return {
              select: () => ({
                eq: () => ({
                  eq: async () => ({ data: [], count: 0, error: null }),
                }),
              }),
            };
          }
          if (table === 'entries') {
            return {
              select: () => ({
                eq: () => ({ in: async () => ({
                  count: 6,
                  data: Array.from({length: 6}, (_,i) => ({ id: `e${i+1}`, user_id: `u${i+1}`, entry_stake: '10000000', status: 'confirmed' })),
                  error: null,
                }) }),
              }),
            };
          }
          if (table === 'competition_prize_claims') {
            return {
              upsert: async (row: Record<string, unknown>) => {
                prizeClaimRows.push(row);
                return { error: null };
              },
            };
          }
          return { upsert: async () => ({ error: null }) };
        }),
      }) as any;

    const planRes = await prepareEscrowSettlementForCompetition(COMP_ID, {
      serviceClient: makeSettlementService(),
    });
    expect(planRes.ok).toBe(true);
    if (!planRes.ok) return;
    // 6 * 10 USDC = 60 USDC gross -> 3 USDC (5%) fee, 57 USDC (57_000_000) net prize pool
    expect(planRes.plan.platformFeeBaseUnits).toBe(3_000_000n);
    expect(planRes.plan.totalDistributableBaseUnits).toBe(57_000_000n);

    // Wrong on-chain competitionId must fail closed
    const wrongIdRes = await verifyAndConfirmEscrowSettlement(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: USER_ID },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => ({
          status: 'confirmed',
          chainId: BASE_SEPOLIA_CHAIN_ID,
          contractAddress: ESCROW_ADDR,
          txHash: TX_HASH,
          blockNumber: 70045000n,
          confirmations: 20,
          events: [
            {
              eventName: 'CompetitionSettled',
              args: {
                competitionId: 999n,
                winnerCount: BigInt(planRes.plan.winners.length),
                totalDistributed: planRes.plan.totalDistributableBaseUnits,
                resultHash: planRes.plan.resultHash,
              },
              logIndex: 0,
            },
          ],
        }),
        serviceClient: makeSettlementService(),
      }
    );
    expect(wrongIdRes.ok).toBe(false);
    if (!wrongIdRes.ok) expect(wrongIdRes.error).toMatch(/does not match linked escrow_competition_id/);

    // Matching CompetitionSettled + PrizeAllocated events succeed and credit dust to winners[0]
    const settleRes = await verifyAndConfirmEscrowSettlement(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: USER_ID },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => ({
          status: 'confirmed',
          chainId: BASE_SEPOLIA_CHAIN_ID,
          contractAddress: ESCROW_ADDR,
          txHash: TX_HASH,
          blockNumber: 70045000n,
          confirmations: 20,
          events: [
            ...planRes.plan.winners.map((w, idx) => ({
              eventName: 'PrizeAllocated',
              args: {
                competitionId: 9n,
                winner: w,
                amount: planRes.plan.amounts[idx] + (idx === 0 ? planRes.plan.roundingDustBaseUnits : 0n),
              },
              logIndex: idx,
            })),
            {
              eventName: 'CompetitionSettled',
              args: {
                competitionId: 9n,
                winnerCount: BigInt(planRes.plan.winners.length),
                totalDistributed: planRes.plan.totalDistributableBaseUnits,
                resultHash: planRes.plan.resultHash,
              },
              logIndex: 10,
            },
          ],
        }),
        serviceClient: makeSettlementService(),
      }
    );
    expect(settleRes.ok).toBe(true);
    const totalClaimableRecorded = prizeClaimRows.reduce(
      (sum, row) => sum + BigInt(String(row.amount_base_units)),
      0n
    );
    expect(totalClaimableRecorded).toBe(57_000_000n);
  });

  it('enforces linked competitionId, 100% cancellation refund rules, and prize claim validation in lifecycle verification', async () => {
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const makeLifecycleService = (compStatus: string, claimAmount?: string) =>
      ({
        rpc: jest.fn(async (fn: string, args: Record<string, unknown>) => {
          rpcCalls.push({ fn, args });
          return { data: 'j-refund', error: null };
        }),
        from: jest.fn((table: string) => {
          if (table === 'competitions') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: COMP_ID,
                      status: compStatus,
                      entry_fee: '10000000',
                      current_participants: 1,
                      escrow_competition_id: '5',
                    },
                    error: null,
                  }),
                }),
              }),
              update: () => ({ eq: async () => ({ error: null }) }),
            };
          }
          if (table === 'wallet_accounts') {
            return {
              select: () => ({
                ilike: () => ({
                  maybeSingle: async () => ({ data: { user_id: USER_ID, chain_id: 84532, status: 'ready' }, error: null }),
                }),
                eq: () => ({
                  maybeSingle: async () => ({ data: { address: ADMIN_WALLET }, error: null }),
                }),
              }),
            };
          }
          if (table === 'competition_prize_claims') {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    maybeSingle: async () => ({
                      data: claimAmount ? { id: 'c1', amount_base_units: claimAmount, status: 'claimable' } : null,
                      error: null,
                    }),
                  }),
                }),
              }),
              update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
            };
          }
          if (table === 'entries') {
            return {
              update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
            };
          }
          return { upsert: async () => ({ error: null }) };
        }),
      }) as any;

    // 1. EntryRefunded before cancellation must be rejected
    const earlyRefund = await verifyAndRecordEscrowLifecycleTx(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: USER_ID, expectedType: 'refund' },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => ({
          status: 'confirmed',
          chainId: BASE_SEPOLIA_CHAIN_ID,
          contractAddress: ESCROW_ADDR,
          txHash: TX_HASH,
          blockNumber: 70046000n,
          confirmations: 15,
          events: [
            {
              eventName: 'EntryRefunded',
              args: { competitionId: 5n, participant: ADMIN_WALLET, amount: 10_000_000n },
              logIndex: 0,
            },
          ],
        }),
        serviceClient: makeLifecycleService('in_progress'),
      }
    );
    expect(earlyRefund.ok).toBe(false);
    if (!earlyRefund.ok) expect(earlyRefund.error).toMatch(/verify CompetitionCancelled first/i);

    // 2. EntryRefunded after cancellation triggers 100% gross refund RPC (0% fee retained)
    const cancelRefund = await verifyAndRecordEscrowLifecycleTx(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: USER_ID, expectedType: 'refund' },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => ({
          status: 'confirmed',
          chainId: BASE_SEPOLIA_CHAIN_ID,
          contractAddress: ESCROW_ADDR,
          txHash: TX_HASH,
          blockNumber: 70046000n,
          confirmations: 15,
          events: [
            {
              eventName: 'EntryRefunded',
              args: { competitionId: 5n, participant: ADMIN_WALLET, amount: 10_000_000n },
              logIndex: 0,
            },
          ],
        }),
        serviceClient: makeLifecycleService('cancelled'),
      }
    );
    expect(cancelRefund.ok).toBe(true);
    expect(rpcCalls.some((c) => c.fn === 'refund_usdc_competition_entry' && c.args.p_stake_base_units === '10000000')).toBe(true);

    // 3. PrizeClaimed with amount smaller than allocated prize must fail closed
    const shortClaim = await verifyAndRecordEscrowLifecycleTx(
      { competitionId: COMP_ID, txHash: TX_HASH, actorUserId: USER_ID, expectedType: 'prize_claim' },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => ({
          status: 'confirmed',
          chainId: BASE_SEPOLIA_CHAIN_ID,
          contractAddress: ESCROW_ADDR,
          txHash: TX_HASH,
          blockNumber: 70047000n,
          confirmations: 15,
          events: [
            {
              eventName: 'PrizeClaimed',
              args: { winner: ADMIN_WALLET, amount: 5_000_000n },
              logIndex: 0,
            },
          ],
        }),
        serviceClient: makeLifecycleService('settled', '10000000'),
      }
    );
    expect(shortClaim.ok).toBe(false);
    if (!shortClaim.ok) expect(shortClaim.error).toMatch(/less than allocated competition prize/i);

    // 4. Participant entry verification rejects mismatched competitionId
    const badEntry = await verifyAndRecordParticipantEscrowEntry(
      { competitionId: COMP_ID, txHash: TX_HASH, participantUserId: USER_ID },
      {
        getEscrowAddress: () => ESCROW_ADDR,
        verifyTx: async () => ({
          status: 'confirmed',
          chainId: BASE_SEPOLIA_CHAIN_ID,
          contractAddress: ESCROW_ADDR,
          txHash: TX_HASH,
          blockNumber: 70046500n,
          confirmations: 15,
          events: [
            {
              eventName: 'CompetitionEntered',
              args: {
                competitionId: 99n,
                participant: ADMIN_WALLET,
                squadId: 1n,
                entryFee: 10_000_000n,
                platformFee: 500_000n,
              },
              logIndex: 0,
            },
          ],
        }),
        serviceClient: makeLifecycleService('registration_open'),
      }
    );
    expect(badEntry.ok).toBe(false);
    if (!badEntry.ok) expect(badEntry.error).toMatch(/matching linked escrow_competition_id/i);
  });
});

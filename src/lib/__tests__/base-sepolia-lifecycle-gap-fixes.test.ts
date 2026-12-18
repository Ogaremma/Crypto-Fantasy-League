/** @jest-environment node */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { decodeFunctionData, keccak256, serializeTransaction } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

jest.mock('server-only', () => ({}));

const getSupabaseServiceClientMock = jest.fn();
jest.mock('@backend/supabase/server', () => ({
  getSupabaseServiceClient: () => getSupabaseServiceClientMock(),
  getSupabaseServerClient: jest.fn(),
}));

const assertTestnetOnlyMock = jest.fn();
jest.mock('../config', () => ({
  isSupabaseConfigured: () => true,
  isPrivyConfigured: () => false,
  assertTestnetOnly: (...args: unknown[]) => assertTestnetOnlyMock(...args),
  getEscrowContractAddress: () => '0x1b4B825394FD6C09fbaf5d9282Fca86bD9fBC923',
  getServerBaseSepoliaRpcUrl: () => 'https://sepolia.base.org',
  isDepositWatcherEnabled: () => process.env.DEPOSIT_WATCHER_ENABLED === 'true',
}));

import { prepareWalletApproval, verifyWalletSignature } from '../base-sepolia-approval';
import { prepareParticipantReview } from '../turnkey-approval';
import { COMPETITION_ESCROW_ABI } from '../escrow-abi';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS, DEPLOYED_BASE_SEPOLIA_ESCROW } from '../custodial-usdc';
import { validateRegistrationClientData, normalizeTransports, isTurnkeyPasskeyEnrollmentEnabled } from '@backend/wallet/passkey';
import { isParticipantTxEnabled, serializeApprovalRequest, deserializeApprovalRequest } from '@backend/wallet/tx-authorization';
import { isPaidUsdcEntryEnabled, createPendingPaidCompetitionEntry } from '@backend/escrow/competition-entry';
import { verifyAndRecordAggregatePrizeClaim, verifyAndRecordEscrowLifecycleTx } from '@backend/escrow/service';
import { enqueueTreasuryWithdrawalIntent, isTreasuryWithdrawalBridgeEnabled } from '@backend/signing/withdrawal-bridge';
import {
  createHostedAdminEscrowIntent,
  executeHostedAdminIntentViaTurnkey,
  isHostedEscrowAdminControlPlaneEnabled,
  isHostedEscrowAdminSigningEnabled,
  verifyTurnkeySignedEip1559Tx,
} from '@backend/signing/hosted-admin';
import { validateTreasuryTransferIntent, validateWithdrawalMatch } from '../../../workers/treasury-signer/src/policy';
import { getTurnkeyConfig, turnkeyCreateAuthenticators, turnkeySignTransaction } from '@backend/wallet/turnkey';

const signer = privateKeyToAccount(generatePrivateKey());
const other = privateKeyToAccount(generatePrivateKey());
const USER_ID = '11111111-2222-4333-8444-555555555555';
const ADMIN_ID = '22222222-3333-4444-8555-666666666666';
const COMP_A = '33333333-4444-4555-8666-777777777777';
const COMP_B = '44444444-5555-4666-8777-888888888888';
const WD_ID = '55555555-6666-4777-8888-999999999999';
const TX_HASH = ('0x' + 'd'.repeat(64)) as `0x${string}`;

function makeP256() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    privateHex: Buffer.from(ecdh.getPrivateKey()).toString('hex'),
    publicHex: Buffer.from(ecdh.getPublicKey(undefined, 'compressed')).toString('hex'),
  };
}

describe('Base Sepolia lifecycle completion & safety invariants', () => {
  const savedEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    delete process.env.TURNKEY_PASSKEY_ENABLED;
    delete process.env.TURNKEY_PROVISIONING_ENABLED;
    delete process.env.BASE_SEPOLIA_PARTICIPANT_TX_ENABLED;
    delete process.env.PAID_USDC_ENTRIES_ENABLED;
    delete process.env.HOSTED_ESCROW_ADMIN_CONTROL_PLANE_ENABLED;
    delete process.env.HOSTED_ESCROW_ADMIN_SIGNING_ENABLED;
    delete process.env.TREASURY_WITHDRAWAL_BRIDGE_ENABLED;
    jest.clearAllMocks();
  });

  afterEach(() => {
    for (const k of Object.keys(process.env)) {
      if (!(k in savedEnv)) delete process.env[k];
    }
    Object.assign(process.env, savedEnv);
    globalThis.fetch = originalFetch;
  });

  test('1. All new live execution flags default to fail-closed false', () => {
    expect(isTurnkeyPasskeyEnrollmentEnabled()).toBe(false);
    expect(isParticipantTxEnabled()).toBe(false);
    expect(isPaidUsdcEntryEnabled()).toBe(false);
    expect(isHostedEscrowAdminControlPlaneEnabled()).toBe(false);
    expect(isHostedEscrowAdminSigningEnabled()).toBe(false);
    expect(isTreasuryWithdrawalBridgeEnabled()).toBe(false);
  });

  test('2. Migration 20261218000013 is transactional, stores no private keys, and revokes PUBLIC/anon/authenticated on all RPCs', () => {
    const sqlPath = path.join(process.cwd(), 'supabase/migrations/20261218000013_base_sepolia_turnkey_and_lifecycle.sql');
    const sql = fs.readFileSync(sqlPath, 'utf8');
    expect(sql).toMatch(/^\s*BEGIN;/m);
    expect(sql).toMatch(/COMMIT;\s*$/m);
    const stripped = sql.replace(/--.*$/gm, '').replace(/'[^']*'/g, "''");
    expect(stripped).not.toMatch(/\b(private_key|seed_phrase|mnemonic|xprv|tprv)\b\s+(TEXT|BYTEA|JSONB?|VARCHAR|CHAR)/i);
    for (const fn of [
      'claim_turnkey_wallet_provisioning',
      'consume_wallet_tx_authorization',
      'create_pending_paid_competition_entry',
      'verify_and_credit_aggregate_competition_prizes',
    ]) {
      expect(sql).toContain(`CREATE OR REPLACE FUNCTION public.${fn}`);
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${fn}`);
      expect(sql).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}[^;]+TO service_role`));
    }
    // Ensure FOUND is not checked after the second SELECT inside claim_turnkey_wallet_provisioning.
    expect(sql).toContain('IF v_wallet.id IS NOT NULL THEN');
    // Ensure public.join_competition is not altered.
    expect(sql).not.toContain('CREATE OR REPLACE FUNCTION public.join_competition');
  });

  test('3. claimAggregate validates exact sum, binds competitions in review digest, and round-trips serialization', async () => {
    const req = {
      wallet: signer.address,
      nonce: 2,
      gas: 180_000n,
      maxFeePerGas: 1_000_000_000n,
      maxPriorityFeePerGas: 100_000n,
      operation: {
        kind: 'claimAggregate' as const,
        competitionIds: [1n, 2n],
        allocations: [5_000_000n, 7_500_000n],
        claimable: 12_500_000n,
      },
    };
    const plan = prepareWalletApproval(req);
    expect(plan.tx.to).toBe(DEPLOYED_BASE_SEPOLIA_ESCROW);
    const decoded = decodeFunctionData({ abi: COMPETITION_ESCROW_ABI, data: plan.tx.data });
    expect(decoded.functionName).toBe('claimPrize');

    const signed = await signer.signTransaction(plan.tx);
    await expect(verifyWalletSignature(req, signed)).resolves.toBe(keccak256(signed));

    const roundTripped = deserializeApprovalRequest(serializeApprovalRequest(req));
    expect(roundTripped).toEqual(req);

    // Changing a single competition ID must alter reviewDigest even though calldata is identical.
    const binding = {
      wallet: signer.address,
      organizationId: USER_ID,
      credentialId: 'AQID',
      rpId: 'cfl.test',
      authorizationId: ADMIN_ID,
      expiresAtMs: Date.now() + 60_000,
    };
    const d1 = prepareParticipantReview(req, binding).reviewDigest;
    const d2 = prepareParticipantReview(
      { ...req, operation: { ...req.operation, competitionIds: [1n, 3n] } },
      binding
    ).reviewDigest;
    expect(d1).not.toBe(d2);

    // Rejects sum mismatch, duplicates, and empty arrays.
    expect(() =>
      prepareWalletApproval({ ...req, operation: { ...req.operation, claimable: 12_000_000n } })
    ).toThrow(/do not equal/);
    expect(() =>
      prepareWalletApproval({ ...req, operation: { ...req.operation, competitionIds: [1n, 1n] } })
    ).toThrow(/duplicate/i);
    expect(() =>
      prepareWalletApproval({ ...req, operation: { kind: 'claimAggregate', competitionIds: [], allocations: [], claimable: 0n } })
    ).toThrow(/non-empty/);
  });

  test('4. Aggregate prize claim reconciliation credits exact sum across multiple competitions', async () => {
    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const upsertCalls: Array<Record<string, unknown>> = [];
    const service = {
      rpc: jest.fn(async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return {
          data: { status: 'credited', count: 2, totalBaseUnits: '15000000', journalEntryIds: ['j1', 'j2'] },
          error: null,
        };
      }),
      from: jest.fn((table: string) => {
        if (table === 'wallet_accounts') {
          return {
            select: () => ({
              ilike: () => ({
                maybeSingle: async () => ({ data: { user_id: USER_ID, chain_id: 84532, status: 'ready' }, error: null }),
              }),
            }),
          };
        }
        if (table === 'competitions') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { id: COMP_A, status: 'settled', entry_fee: '10000000', current_participants: 2, escrow_competition_id: '1' }, error: null }),
              }),
            }),
          };
        }
        if (table === 'competition_prize_claims') {
          const single = { id: 'c1', competition_id: COMP_A, user_id: USER_ID, amount_base_units: '10000000', status: 'claimable', credit_status: 'not_credited', claim_tx_hash: null };
          const all = [
            single,
            { id: 'c2', competition_id: COMP_B, user_id: USER_ID, amount_base_units: '5000000', status: 'claimable', credit_status: 'not_credited', claim_tx_hash: null },
          ];
          const chain: any = {
            select: () => chain,
            eq: () => chain,
            maybeSingle: async () => ({ data: single, error: null }),
            then: (resolve: (_v: unknown) => unknown) => Promise.resolve({ data: all, error: null }).then(resolve),
          };
          return chain;
        }
        if (table === 'escrow_transactions') {
          return {
            upsert: async (row: Record<string, unknown>) => {
              upsertCalls.push(row);
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table ${table}`);
      }),
    } as any;

    const receipt = {
      status: 'confirmed' as const,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      contractAddress: DEPLOYED_BASE_SEPOLIA_ESCROW,
      txHash: TX_HASH,
      blockNumber: 73_251_100n,
      confirmations: 15,
      events: [{ eventName: 'PrizeClaimed', args: { winner: signer.address, amount: 15_000_000n }, logIndex: 2 }],
    };

    const res = await verifyAndRecordEscrowLifecycleTx(
      { competitionId: COMP_A, txHash: TX_HASH, actorUserId: ADMIN_ID, expectedType: 'prize_claim' },
      { getEscrowAddress: () => DEPLOYED_BASE_SEPOLIA_ESCROW, verifyTx: async () => receipt, serviceClient: service }
    );
    expect(res.ok).toBe(true);
    expect(rpcCalls).toEqual([
      {
        fn: 'verify_and_credit_aggregate_competition_prizes',
        args: {
          p_competition_ids: [COMP_A, COMP_B],
          p_winner_address: signer.address.toLowerCase(),
          p_user_id: USER_ID,
          p_claimed_amount_base_units: '15000000',
          p_tx_hash: TX_HASH,
          p_log_index: 2,
        },
      },
    ]);
    expect(upsertCalls).toHaveLength(1);
    expect((upsertCalls[0].payload as any).competitionIds).toEqual([COMP_A, COMP_B]);

    // Direct call also validates empty competition list.
    const emptyRes = await verifyAndRecordAggregatePrizeClaim(
      { competitionIds: [], txHash: TX_HASH, actorUserId: ADMIN_ID },
      { getEscrowAddress: () => DEPLOYED_BASE_SEPOLIA_ESCROW, serviceClient: service }
    );
    expect(emptyRes.ok).toBe(false);
  });

  test('5. Treasury withdrawal intent bridge is fail-closed and produces intents accepted by workers/treasury-signer policy', async () => {
    const disabled = await enqueueTreasuryWithdrawalIntent({ withdrawalId: WD_ID, actorUserId: ADMIN_ID, actorRole: 'admin' });
    expect(disabled.ok).toBe(false);
    expect(disabled.status).toBe(503);

    process.env.TREASURY_WITHDRAWAL_BRIDGE_ENABLED = 'true';
    const withdrawalRow = {
      id: WD_ID,
      user_id: USER_ID,
      destination_address: other.address,
      amount_base_units: '25000000',
      chain_id: 84532,
      status: 'signing_disabled',
      mfa_verified: true,
      tx_hash: null,
      reserve_journal_entry_id: 'journal-res-1',
    };
    let insertedIntent: any = null;
    getSupabaseServiceClientMock.mockReturnValue({
      from: (table: string) => {
        if (table === 'usdc_withdrawals') {
          return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: withdrawalRow, error: null }) }) }) };
        }
        if (table === 'chain_tx_intents') {
          return {
            select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: insertedIntent, error: null }) }) }),
            insert: (row: any) => ({
              select: () => ({
                single: async () => {
                  insertedIntent = { id: 'intent-wd-1', confirmations_required: 12, ...row };
                  return { data: insertedIntent, error: null };
                },
              }),
            }),
          };
        }
        if (table === 'chain_tx_intent_events') {
          return { insert: async () => ({ error: null }) };
        }
        throw new Error(`Unexpected table ${table}`);
      },
    });

    const res = await enqueueTreasuryWithdrawalIntent({ withdrawalId: WD_ID, actorUserId: ADMIN_ID, actorRole: 'admin' });
    expect(res.ok).toBe(true);
    expect(res.created).toBe(true);
    expect(insertedIntent.requested_by_user_id).toBe(USER_ID);
    expect(insertedIntent.requested_by_role).toBe('admin');
    expect(insertedIntent.to_address).toBe(BASE_SEPOLIA_USDC_ADDRESS.toLowerCase());
    expect(insertedIntent.related_withdrawal_id).toBe(WD_ID);

    // Cross-verify against the actual hosted treasury-signer worker policy!
    expect(validateTreasuryTransferIntent(insertedIntent, { capBaseUnits: 1_000_000_000n })).toEqual({ allowed: true });
    expect(validateWithdrawalMatch(insertedIntent, withdrawalRow)).toEqual({ allowed: true });
  });

  test('6. WebAuthn clientDataJSON validation enforces type, challenge, HTTPS, and RP ID', () => {
    const challenge = 'a'.repeat(43);
    const encode = (obj: unknown) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
    expect(
      validateRegistrationClientData({
        clientDataJsonBase64Url: encode({ type: 'webauthn.create', challenge, origin: 'https://app.cfl.example' }),
        expectedChallenge: challenge,
        expectedRpId: 'cfl.example',
      }).ok
    ).toBe(true);
    expect(
      validateRegistrationClientData({
        clientDataJsonBase64Url: encode({ type: 'webauthn.get', challenge, origin: 'https://cfl.example' }),
        expectedChallenge: challenge,
        expectedRpId: 'cfl.example',
      }).ok
    ).toBe(false);
    expect(
      validateRegistrationClientData({
        clientDataJsonBase64Url: encode({ type: 'webauthn.create', challenge, origin: 'http://cfl.example' }),
        expectedChallenge: challenge,
        expectedRpId: 'cfl.example',
      }).ok
    ).toBe(false);
    expect(
      validateRegistrationClientData({
        clientDataJsonBase64Url: encode({ type: 'webauthn.create', challenge, origin: 'https://evilcfl.example' }),
        expectedChallenge: challenge,
        expectedRpId: 'cfl.example',
      }).ok
    ).toBe(false);
    expect(normalizeTransports(['internal', 'hybrid', 'unknown'])).toEqual([
      'AUTHENTICATOR_TRANSPORT_INTERNAL',
      'AUTHENTICATOR_TRANSPORT_HYBRID',
    ]);
  });

  test('7. Hosted admin signer and Turnkey tx helpers fail closed and reject tampered signed bytes', async () => {
    const disabledIntent = await createHostedAdminEscrowIntent({
      kind: 'escrow_cancel_competition',
      requestedBy: { userId: ADMIN_ID, role: 'admin' },
      competitionId: COMP_A,
      escrowCompetitionId: '1',
    });
    expect(disabledIntent.ok).toBe(false);

    const disabledExec = await executeHostedAdminIntentViaTurnkey({ intentId: COMP_A, dryRun: true });
    expect(disabledExec.ok).toBe(false);
    expect(disabledExec.status).toBe(503);

    const disabledPaid = await createPendingPaidCompetitionEntry({ userId: USER_ID, competitionId: COMP_A, stakeBaseUnits: 1_000_000n });
    expect(disabledPaid.ok).toBe(false);

    process.env.HOSTED_ESCROW_ADMIN_CONTROL_PLANE_ENABLED = 'true';
    const settleAsAdmin = await createHostedAdminEscrowIntent({
      kind: 'escrow_settle_competition',
      requestedBy: { userId: ADMIN_ID, role: 'admin' },
      competitionId: COMP_A,
      escrowCompetitionId: '1',
      winners: [signer.address],
      winnerAmountsBaseUnits: ['1000000'],
      resultHash: TX_HASH,
    });
    expect(settleAsAdmin.ok).toBe(false);
    expect(settleAsAdmin.error).toMatch(/super admin/i);

    const expectedTx = {
      type: 'eip1559' as const,
      chainId: 84532,
      nonce: 0,
      gas: 100_000n,
      maxFeePerGas: 1_000_000_000n,
      maxPriorityFeePerGas: 100_000n,
      to: DEPLOYED_BASE_SEPOLIA_ESCROW,
      data: '0x1234' as `0x${string}`,
      value: 0n,
    };
    const validSigned = await signer.signTransaction(expectedTx);
    await expect(verifyTurnkeySignedEip1559Tx({ expectedTx, expectedSigner: signer.address, signedTransaction: validSigned })).resolves.toBe(keccak256(validSigned));
    await expect(verifyTurnkeySignedEip1559Tx({ expectedTx, expectedSigner: other.address, signedTransaction: validSigned })).rejects.toThrow(/sender/i);
    const wrongNonceSigned = await signer.signTransaction({ ...expectedTx, nonce: 1 });
    await expect(verifyTurnkeySignedEip1559Tx({ expectedTx, expectedSigner: signer.address, signedTransaction: wrongNonceSigned })).rejects.toThrow(/does not match/i);

    // Verify Turnkey API helpers stamp & parse responses without calling broadcast endpoints.
    const key = makeP256();
    const cfg = getTurnkeyConfig({
      ...process.env,
      TURNKEY_ORGANIZATION_ID: USER_ID,
      TURNKEY_API_PUBLIC_KEY: key.publicHex,
      TURNKEY_API_PRIVATE_KEY: key.privateHex,
    })!;
    const fetchMock = jest.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ activity: { id: 'a1', status: 'ACTIVITY_STATUS_COMPLETED', result: { createAuthenticatorsResult: { authenticatorIds: ['auth-1'] } } } }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ activity: { id: 'a2', status: 'ACTIVITY_STATUS_COMPLETED', result: { signTransactionResult: { signedTransaction: validSigned.slice(2) } } } }),
      });
    globalThis.fetch = fetchMock as any;

    const authRes = await turnkeyCreateAuthenticators({
      cfg,
      organizationId: USER_ID,
      turnkeyUserId: ADMIN_ID,
      authenticatorName: 'Laptop',
      challenge: 'c'.repeat(43),
      attestation: { credentialId: 'AQID', clientDataJson: 'e30', attestationObject: 'o2NmbXRkbm9uZQ', transports: ['AUTHENTICATOR_TRANSPORT_INTERNAL'] },
    });
    expect(authRes.authenticatorId).toBe('auth-1');

    const signRes = await turnkeySignTransaction({
      cfg,
      signWith: signer.address,
      unsignedTransactionHex: serializeTransaction(expectedTx),
    });
    expect(signRes.signedTransaction).toBe(validSigned);
    expect(String(fetchMock.mock.calls[1][0])).toBe('https://api.turnkey.com/public/v1/submit/sign_transaction');
  });
});

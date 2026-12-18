/** @jest-environment node */
import { WebauthnStamper } from '@turnkey/webauthn-stamper';
import { decodeFunctionData, keccak256, zeroAddress } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { prepareWalletApproval, verifyWalletSignature, type ApprovalRequest, type WalletOperation } from '../base-sepolia-approval';
import { prepareParticipantReview, signWithParticipantPasskey, type ParticipantBinding } from '../turnkey-approval';
import { BASE_SEPOLIA_USDC_ADDRESS as token, DEPLOYED_BASE_SEPOLIA_ESCROW as escrow } from '../custodial-usdc';
import { COMPETITION_ESCROW_ABI, ERC20_METADATA_ABI } from '../escrow-abi';

jest.mock('@turnkey/webauthn-stamper', () => ({ WebauthnStamper: jest.fn() }));

const participant = privateKeyToAccount(generatePrivateKey());
const other = privateKeyToAccount(generatePrivateKey());
const squadId = '00000000-0000-0000-0000-00000000002a';
const stake = { competitionId: 9n, squadId, amount: 10_000_001n };
const approval = { kind: 'approveEntry', ...stake } as const;
function request(operation: WalletOperation = approval): ApprovalRequest {
  return { wallet: participant.address, operation, nonce: 0, gas: 150_000n, maxFeePerGas: 200_000_000n, maxPriorityFeePerGas: 0n };
}

describe('Base Sepolia offline approvals', () => {
  it.each<[WalletOperation, string, string, unknown[]]>([
    [approval, token, 'approve', [escrow, stake.amount]],
    [{ kind: 'enter', ...stake }, escrow, 'enterCompetitionWithStake', [9n, 42n, stake.amount]],
    [{ kind: 'approveFunding', competitionId: 9n, amount: 7n }, token, 'approve', [escrow, 7n]],
    [{ kind: 'fund', competitionId: 9n, amount: 7n }, escrow, 'contributeAdminPrize', [9n, 7n]],
    [{ kind: 'claim', competitionId: 9n, allocation: 23n, claimable: 23n }, escrow, 'claimPrize', []],
    [{ kind: 'refund', competitionId: 9n, amount: stake.amount }, escrow, 'claimRefund', [9n]],
    [{ kind: 'withdraw', destination: other.address, amount: 1n }, token, 'transfer', [other.address, 1n]],
  ])('encodes and verifies %p', async (operation, to, fn, args) => {
    const input = request(operation);
    const { tx } = prepareWalletApproval(input);
    expect(tx).toMatchObject({ chainId: 84532, to, value: 0n, type: 'eip1559' });
    const call = decodeFunctionData({ abi: to === token ? ERC20_METADATA_ABI : COMPETITION_ESCROW_ABI, data: tx.data });
    expect(call.functionName).toBe(fn);
    expect(call.args ?? []).toEqual(args);
    const signed = await participant.signTransaction(tx);
    await expect(verifyWalletSignature(input, signed)).resolves.toBe(keccak256(signed));
  });

  it('rejects valid signatures over different fields and a signature from another wallet', async () => {
    const input = request();
    const { tx, unsigned } = prepareWalletApproval(input);
    for (const changed of [{ chainId: 31337 }, { nonce: 1 }, { gas: tx.gas + 1n }, { maxFeePerGas: 1n },
      { maxPriorityFeePerGas: 1n }, { to: other.address }, { data: '0x1234' as const }, { value: 1n },
      { accessList: [{ address: other.address, storageKeys: [] }] }]) {
      const signed = await participant.signTransaction({ ...tx, ...changed });
      await expect(verifyWalletSignature(input, signed)).rejects.toThrow(/differs/);
    }
    await expect(verifyWalletSignature(input, await other.signTransaction(tx))).rejects.toThrow(/bound wallet/);
    await expect(verifyWalletSignature(input, unsigned)).rejects.toThrow();
    await expect(verifyWalletSignature(input, '0x02abcdef')).rejects.toThrow(/^Invalid signature or signed transaction differs from the approval\.$/);
  });

  it('rejects incomplete or imprecise amounts, missing context and unreconciled claims', () => {
    for (const operation of [{ ...approval, amount: 0n }, { ...approval, amount: 1_000_000_001n },
      { ...approval, amount: 1 }, { ...approval, competitionId: undefined }, { ...approval, squadId: undefined },
      { ...approval, squadId: '00000000-0000-0000-0000-000000000000' },
      { kind: 'claim', competitionId: 9n, allocation: 5n, claimable: 10n },
      ...[zeroAddress, participant.address, token, escrow].map(destination => ({ kind: 'withdraw', destination, amount: 1n }))]) {
      expect(() => prepareWalletApproval(request(operation as WalletOperation))).toThrow();
    }
    for (const invalid of [{ nonce: -1 }, { gas: undefined }, { maxFeePerGas: 10_000_000_001n }, { maxPriorityFeePerGas: 300_000_000n }]) {
      expect(() => prepareWalletApproval({ ...request(), ...invalid } as ApprovalRequest)).toThrow();
    }
  });
});

describe('participant passkey review', () => {
  const stamp = jest.fn();
  const activityId = '12222222-2222-4222-8222-222222222222';
  let binding: ParticipantBinding;
  let submit: jest.SpyInstance;
  beforeEach(() => {
    Object.defineProperty(globalThis, 'window', { configurable: true, value: { isSecureContext: true, location: { hostname: 'cfl.test' } } });
    binding = { wallet: participant.address, rpId: 'cfl.test', credentialId: 'AQID', expiresAtMs: Date.now() + 60_000,
      organizationId: '11111111-1111-4111-8111-111111111111', authorizationId: '33333333-3333-4333-8333-333333333333' };
    submit = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected network call'));
    stamp.mockResolvedValue({ stampHeaderName: 'X-Stamp-Webauthn', stampHeaderValue: 'mock' });
    (WebauthnStamper as jest.Mock).mockImplementation(() => ({ stamp }));
  });
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'window');
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('stops a changed plan or binding before requesting a passkey, even for identical calldata', async () => {
    const { reviewDigest, unsigned } = prepareParticipantReview(request(), binding);
    const anotherCompetition = request({ ...approval, competitionId: 10n });
    expect(prepareWalletApproval(anotherCompetition).unsigned).toBe(unsigned);
    for (const changed of [anotherCompetition, request({ ...approval, squadId: activityId }), request({ ...approval, amount: 8n }),
      { ...request(), nonce: 1 }, { ...request(), wallet: other.address }, request({ kind: 'approveFunding', ...stake }), request({ kind: 'fund', ...stake })]) {
      await expect(signWithParticipantPasskey(changed, binding, reviewDigest)).rejects.toThrow();
    }
    for (const changed of [{ authorizationId: activityId }, { organizationId: activityId }, { credentialId: 'BAUG' },
      { expiresAtMs: binding.expiresAtMs + 1 }, { expiresAtMs: Date.now() }, { rpId: 'other.test' }]) {
      await expect(signWithParticipantPasskey(request(), { ...binding, ...changed }, reviewDigest)).rejects.toThrow();
    }
    const claim = (amount: bigint) => request({ kind: 'claim', competitionId: 9n, allocation: amount, claimable: amount });
    await expect(signWithParticipantPasskey(claim(2n), binding, prepareParticipantReview(claim(1n), binding).reviewDigest)).rejects.toThrow(/changed/);
    expect(stamp).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
  });

  it('stops before submission if approval expires during the passkey prompt', async () => {
    const { reviewDigest } = prepareParticipantReview(request(), binding);
    stamp.mockImplementationOnce(async () => {
      jest.spyOn(Date, 'now').mockReturnValue(binding.expiresAtMs);
      return { stampHeaderName: 'X-Stamp-Webauthn', stampHeaderValue: 'mock' };
    });
    await expect(signWithParticipantPasskey(request(), binding, reviewDigest)).rejects.toThrow(/expired/);
    expect(submit).not.toHaveBeenCalled();
  });

  it('submits exactly the stamped bytes, verifies the result and rejects a mismatched activity', async () => {
    const { tx, unsigned, reviewDigest } = prepareParticipantReview(request(), binding);
    const signed = await participant.signTransaction(tx);
    const activity = { id: activityId, organizationId: binding.organizationId, type: 'ACTIVITY_TYPE_SIGN_TRANSACTION_V2',
      status: 'ACTIVITY_STATUS_COMPLETED', result: { signTransactionResult: { signedTransaction: signed.slice(2) } } };
    submit.mockResolvedValueOnce(Response.json({ activity }));
    await expect(signWithParticipantPasskey(request(), binding, reviewDigest)).resolves.toEqual({ signed, hash: keccak256(signed), activityId });
    expect(WebauthnStamper).toHaveBeenCalledWith(expect.objectContaining({ userVerification: 'required', rpId: 'cfl.test',
      allowCredentials: [{ type: 'public-key', id: new Uint8Array([1, 2, 3]) }] }));
    const payload = stamp.mock.calls[0][0];
    expect(JSON.parse(payload).parameters).toEqual({ signWith: participant.address, type: 'TRANSACTION_TYPE_ETHEREUM', unsignedTransaction: unsigned.slice(2) });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith('https://api.turnkey.com/public/v1/submit/sign_transaction', expect.objectContaining({ body: payload, credentials: 'omit', redirect: 'error' }));
    for (const changed of [{ status: 'ACTIVITY_STATUS_PENDING' }, { organizationId: activityId }, { type: 'other' }]) {
      submit.mockResolvedValueOnce(Response.json({ activity: { ...activity, ...changed } }));
      await expect(signWithParticipantPasskey(request(), binding, reviewDigest)).rejects.toThrow(/incomplete/);
    }
  });
});

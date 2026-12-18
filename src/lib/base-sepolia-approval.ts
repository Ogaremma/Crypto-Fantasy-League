import {
  encodeFunctionData, getAddress, isAddress, keccak256, maxUint256, parseTransaction, stringToHex,
  recoverTransactionAddress, serializeTransaction, zeroAddress, type Address, type Hex,
} from 'viem';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS, DEPLOYED_BASE_SEPOLIA_ESCROW } from './custodial-usdc';
import { COMPETITION_ESCROW_ABI, ERC20_METADATA_ABI } from './escrow-abi';

// Construct from reconciled records. Never accept a caller-supplied contract or arbitrary calldata.
type Stake = { competitionId: bigint; squadId: string; amount: bigint };
export type WalletOperation =
  | ({ kind: 'approveEntry' | 'enter' } & Stake)
  | { kind: 'approveFunding' | 'fund'; competitionId: bigint; amount: bigint }
  | { kind: 'claim'; competitionId: bigint; allocation: bigint; claimable: bigint }
  | { kind: 'claimAggregate'; competitionIds: bigint[]; allocations: bigint[]; claimable: bigint }
  | { kind: 'refund'; competitionId: bigint; amount: bigint }
  | { kind: 'withdraw'; destination: Address; amount: bigint };

export type ApprovalRequest = {
  wallet: Address;
  operation: WalletOperation;
  nonce: number;
  gas: bigint;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
};

const escrow = DEPLOYED_BASE_SEPOLIA_ESCROW;
const token = BASE_SEPOLIA_USDC_ADDRESS;
function address(value: Address) {
  if (typeof value !== 'string' || !isAddress(value) || value === zeroAddress) throw new Error('Invalid wallet address.');
  return getAddress(value);
}

function walletCall(op: WalletOperation, wallet: Address): { to: Address; data: Hex } {
  if (op.kind !== 'withdraw' && op.kind !== 'claimAggregate' && (typeof op.competitionId !== 'bigint' || op.competitionId <= 0n || op.competitionId > maxUint256)) {
    throw new Error('Missing escrow competition.');
  }
  if (op.kind !== 'claim' && op.kind !== 'claimAggregate' && (typeof op.amount !== 'bigint' || op.amount <= 0n || op.amount > 1_000_000_000n)) {
    throw new Error('USDC amount outside pilot limits.');
  }
  if ((op.kind === 'approveEntry' || op.kind === 'enter') && (typeof op.squadId !== 'string' ||
      !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(op.squadId) ||
      BigInt(`0x${op.squadId.replace(/-/g, '')}`) === 0n)) throw new Error('Invalid locked squad UUID.');
  switch (op.kind) {
    case 'approveEntry':
    case 'approveFunding':
      return { to: token, data: encodeFunctionData({ abi: ERC20_METADATA_ABI, functionName: 'approve', args: [escrow, op.amount] }) };
    case 'enter':
      return { to: escrow, data: encodeFunctionData({ abi: COMPETITION_ESCROW_ABI, functionName: 'enterCompetitionWithStake',
        args: [op.competitionId, BigInt(`0x${op.squadId.replace(/-/g, '')}`), op.amount] }) };
    case 'fund':
      return { to: escrow, data: encodeFunctionData({ abi: COMPETITION_ESCROW_ABI, functionName: 'contributeAdminPrize', args: [op.competitionId, op.amount] }) };
    case 'claim':
      if (typeof op.allocation !== 'bigint' || op.allocation <= 0n || op.allocation > maxUint256 || op.claimable !== op.allocation) {
        throw new Error('Reconcile aggregate claimable prizes before claiming.');
      }
      return { to: escrow, data: encodeFunctionData({ abi: COMPETITION_ESCROW_ABI, functionName: 'claimPrize' }) };
    case 'claimAggregate': {
      if (!Array.isArray(op.competitionIds) || !Array.isArray(op.allocations) ||
          op.competitionIds.length === 0 || op.competitionIds.length !== op.allocations.length) {
        throw new Error('Aggregate claim requires matching non-empty competitions and allocations.');
      }
      const seen = new Set<string>();
      let sum = 0n;
      for (let i = 0; i < op.competitionIds.length; i++) {
        const cid = op.competitionIds[i];
        const amt = op.allocations[i];
        if (typeof cid !== 'bigint' || cid <= 0n || cid > maxUint256 || seen.has(cid.toString())) {
          throw new Error('Invalid or duplicate competition in aggregate claim.');
        }
        if (typeof amt !== 'bigint' || amt <= 0n || amt > maxUint256) {
          throw new Error('Invalid allocation amount in aggregate claim.');
        }
        seen.add(cid.toString());
        sum += amt;
      }
      if (typeof op.claimable !== 'bigint' || sum !== op.claimable) {
        throw new Error('Aggregate prize allocations do not equal on-chain claimable balance.');
      }
      return { to: escrow, data: encodeFunctionData({ abi: COMPETITION_ESCROW_ABI, functionName: 'claimPrize' }) };
    }
    case 'refund':
      return { to: escrow, data: encodeFunctionData({ abi: COMPETITION_ESCROW_ABI, functionName: 'claimRefund', args: [op.competitionId] }) };
    case 'withdraw': {
      const recipient = address(op.destination);
      if ([wallet, token, escrow].some(a => a.toLowerCase() === recipient.toLowerCase())) throw new Error('Invalid withdrawal destination.');
      return { to: token, data: encodeFunctionData({ abi: ERC20_METADATA_ABI, functionName: 'transfer', args: [recipient, op.amount] }) };
    }
    default: throw new Error('Unsupported wallet operation.');
  }
}

export function prepareWalletApproval(input: ApprovalRequest) {
  const { nonce, gas, maxFeePerGas, maxPriorityFeePerGas } = input;
  const wallet = address(input.wallet);
  if (wallet === token || wallet === escrow) throw new Error('Invalid participant or operator address.');
  if (!Number.isSafeInteger(nonce) || nonce < 0 || typeof gas !== 'bigint' ||
      typeof maxFeePerGas !== 'bigint' || typeof maxPriorityFeePerGas !== 'bigint' || gas < 21_000n || gas > 1_000_000n ||
      maxFeePerGas <= 0n || maxFeePerGas > 10_000_000_000n || maxPriorityFeePerGas < 0n || maxPriorityFeePerGas > maxFeePerGas) {
    throw new Error('Invalid nonce or gas outside pilot limits.');
  }
  const tx = { type: 'eip1559' as const, chainId: BASE_SEPOLIA_CHAIN_ID, value: 0n,
    nonce, gas, maxFeePerGas, maxPriorityFeePerGas, ...walletCall(input.operation, wallet) };
  const unsigned = serializeTransaction(tx);
  // An unsigned EVM transaction omits its sender. Approvals also omit the
  // competition and squad, and claimPrize() omits the allocation entirely.
  const op = input.operation;
  const digest = keccak256(stringToHex(JSON.stringify([
    'cfl/wallet-review/v1', wallet, unsigned, op.kind,
    op.kind === 'withdraw'
      ? null
      : op.kind === 'claimAggregate'
        ? op.competitionIds.map((c) => c.toString())
        : op.competitionId.toString(),
    op.kind === 'approveEntry' || op.kind === 'enter'
      ? op.squadId.toLowerCase()
      : op.kind === 'claimAggregate'
        ? op.allocations.map((a) => a.toString())
        : null,
    (op.kind === 'claim' ? op.allocation : op.kind === 'claimAggregate' ? op.claimable : op.amount).toString(),
  ])));
  return { wallet, tx, unsigned, digest };
}

// Rebuild from the independently approved request. Reject even a valid signature
// if any transaction field (including the fee caps or nonce) changed.
export async function verifyWalletSignature(input: ApprovalRequest, signed: Hex) {
  const expected = prepareWalletApproval(input);
  if (typeof signed !== 'string' || signed.length > 4096 || !/^0x02(?:[0-9a-fA-F]{2})+$/.test(signed)) {
    throw new Error('Invalid EIP-1559 response.');
  }
  const serializedTransaction = signed as `0x02${string}`;
  let sender: Address;
  try {
    const { r, s, yParity } = parseTransaction(serializedTransaction);
    // EIP-2 requires a low-s signature. Only accept canonical signed bytes.
    if (!r || !s || yParity === undefined || BigInt(s) > 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n ||
        serializeTransaction(expected.tx, { r, s, yParity }) !== signed.toLowerCase()) {
      throw new Error();
    }
    sender = await recoverTransactionAddress({ serializedTransaction });
  } catch {
    // Decoder errors can include the entire signed transaction.
    throw new Error('Invalid signature or signed transaction differs from the approval.');
  }
  if (sender !== expected.wallet) {
    throw new Error('Signature does not match the bound wallet.');
  }
  return keccak256(signed);
}

import { createPublicClient, decodeEventLog, defineChain, getAddress, http, isAddress } from 'viem';

const baseSepoliaChain = defineChain({
  id: 84532,
  name: 'Base Sepolia',
  nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: {
    default: { http: ['https://sepolia.base.org'] },
  },
  blockExplorers: {
    default: { name: 'BaseScan', url: 'https://sepolia.basescan.org' },
  },
  testnet: true,
});
import {
  assertBaseSepoliaEscrowConfig,
  COMPETITION_ESCROW_ABI,
  ERC20_METADATA_ABI,
  resolveBaseSepoliaEscrowConfig,
} from '@/lib/escrow-abi';
import {
  BASE_SEPOLIA_CHAIN_ID,
  BASE_SEPOLIA_USDC_ADDRESS,
  MIN_DEPOSIT_CONFIRMATIONS,
  USDC_DECIMALS,
} from '@/lib/custodial-usdc';
import { getServerBaseSepoliaRpcUrl } from '@/lib/config';

export type EscrowTxVerificationStatus = 'pending' | 'confirmed' | 'reverted' | 'not_found';

export interface DecodedEscrowEvent {
  eventName: string;
  args: Record<string, unknown>;
  logIndex: number;
}

export interface VerifiedEscrowTxReceipt {
  status: EscrowTxVerificationStatus;
  chainId?: number;
  contractAddress?: `0x${string}`;
  txHash: `0x${string}`;
  txFrom?: `0x${string}` | null;
  txTo?: `0x${string}` | null;
  blockNumber: bigint | null;
  confirmations: number;
  events: DecodedEscrowEvent[];
}

export interface DeployedEscrowInspection {
  chainId: number;
  escrowAddress: `0x${string}`;
  hasBytecode: boolean;
  usdcAddress: `0x${string}`;
  usdcMatchesBaseSepoliaNative: boolean;
  usdcDecimals: number;
  usdcSymbol: string;
  platformFeeRecipient: `0x${string}`;
  paused: boolean;
  competitionCount: bigint;
  roles: {
    defaultAdminRole: `0x${string}`;
    competitionAdminRole: `0x${string}`;
    settlerRole: `0x${string}`;
    pauserRole: `0x${string}`;
  };
}

/**
 * Pure receipt classification helper so DB state NEVER claims success
 * unless the transaction succeeded on-chain AND met confirmation threshold.
 */
export function classifyEscrowTxReceipt(input: {
  receiptFound: boolean;
  receiptStatus?: 'success' | 'reverted';
  confirmations: number;
  minConfirmations?: number;
}): EscrowTxVerificationStatus {
  const minConf = Math.max(MIN_DEPOSIT_CONFIRMATIONS, input.minConfirmations ?? MIN_DEPOSIT_CONFIRMATIONS);
  if (!input.receiptFound) return 'not_found';
  if (input.receiptStatus === 'reverted') return 'reverted';
  if (input.confirmations < minConf) return 'pending';
  return 'confirmed';
}

export function getConfiguredEscrowAddress(): `0x${string}` | null {
  return resolveBaseSepoliaEscrowConfig().escrowAddress;
}

export function createBaseSepoliaEscrowReadClient(rpcUrl: string = getServerBaseSepoliaRpcUrl()) {
  return createPublicClient({
    chain: { ...baseSepoliaChain, id: BASE_SEPOLIA_CHAIN_ID },
    transport: http(rpcUrl),
  });
}

/**
 * Verifies a connected RPC strictly reports Base Sepolia (84532) before any read/reconciliation.
 */
export async function assertRpcIsBaseSepolia(client: ReturnType<typeof createBaseSepoliaEscrowReadClient>): Promise<number> {
  const chainId = await client.getChainId();
  if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
    throw new Error(`RPC chainId mismatch: expected Base Sepolia (${BASE_SEPOLIA_CHAIN_ID}), got ${chainId}.`);
  }
  return chainId;
}

/**
 * Inspects a deployed CompetitionEscrow contract on Base Sepolia (84532) and validates
 * bytecode presence, native USDC binding, 6 decimals, fee recipient, pause state, and role hashes.
 */
export async function inspectDeployedEscrowContract(
  escrowAddress: `0x${string}`,
  rpcUrl?: string
): Promise<DeployedEscrowInspection> {
  assertBaseSepoliaEscrowConfig({
    chainId: BASE_SEPOLIA_CHAIN_ID,
    usdcAddress: BASE_SEPOLIA_USDC_ADDRESS,
    usdcDecimals: USDC_DECIMALS,
    escrowAddress,
  });

  const client = createBaseSepoliaEscrowReadClient(rpcUrl);
  const chainId = await assertRpcIsBaseSepolia(client);

  const code = await client.getCode({ address: escrowAddress });
  const hasBytecode = Boolean(code && code !== '0x');
  if (!hasBytecode) {
    throw new Error(`No bytecode found at CompetitionEscrow address ${escrowAddress} on Base Sepolia (84532).`);
  }

  const [
    usdcAddress,
    platformFeeRecipient,
    paused,
    competitionCount,
    defaultAdminRole,
    competitionAdminRole,
    settlerRole,
    pauserRole,
  ] = await Promise.all([
    client.readContract({ address: escrowAddress, abi: COMPETITION_ESCROW_ABI, functionName: 'usdc' }),
    client.readContract({ address: escrowAddress, abi: COMPETITION_ESCROW_ABI, functionName: 'platformFeeRecipient' }),
    client.readContract({ address: escrowAddress, abi: COMPETITION_ESCROW_ABI, functionName: 'paused' }),
    client.readContract({ address: escrowAddress, abi: COMPETITION_ESCROW_ABI, functionName: 'competitionCount' }),
    client.readContract({ address: escrowAddress, abi: COMPETITION_ESCROW_ABI, functionName: 'DEFAULT_ADMIN_ROLE' }),
    client.readContract({ address: escrowAddress, abi: COMPETITION_ESCROW_ABI, functionName: 'COMPETITION_ADMIN_ROLE' }),
    client.readContract({ address: escrowAddress, abi: COMPETITION_ESCROW_ABI, functionName: 'SETTLER_ROLE' }),
    client.readContract({ address: escrowAddress, abi: COMPETITION_ESCROW_ABI, functionName: 'PAUSER_ROLE' }),
  ]);

  const [usdcDecimals, usdcSymbol] = await Promise.all([
    client.readContract({ address: usdcAddress, abi: ERC20_METADATA_ABI, functionName: 'decimals' }),
    client.readContract({ address: usdcAddress, abi: ERC20_METADATA_ABI, functionName: 'symbol' }),
  ]);

  return {
    chainId,
    escrowAddress,
    hasBytecode,
    usdcAddress,
    usdcMatchesBaseSepoliaNative: usdcAddress.toLowerCase() === BASE_SEPOLIA_USDC_ADDRESS.toLowerCase(),
    usdcDecimals: Number(usdcDecimals),
    usdcSymbol,
    platformFeeRecipient,
    paused,
    competitionCount,
    roles: {
      defaultAdminRole,
      competitionAdminRole,
      settlerRole,
      pauserRole,
    },
  };
}

export async function readCompetitionOnChain(
  escrowAddress: `0x${string}`,
  competitionId: bigint,
  rpcUrl?: string
) {
  if (!isAddress(escrowAddress)) throw new Error('Invalid CompetitionEscrow address.');
  const client = createBaseSepoliaEscrowReadClient(rpcUrl);
  await assertRpcIsBaseSepolia(client);
  return client.readContract({
    address: escrowAddress,
    abi: COMPETITION_ESCROW_ABI,
    functionName: 'getCompetition',
    args: [competitionId],
  });
}

export async function readClaimablePrizeOnChain(
  escrowAddress: `0x${string}`,
  winnerAddress: `0x${string}`,
  rpcUrl?: string
): Promise<bigint> {
  if (!isAddress(escrowAddress) || !isAddress(winnerAddress)) {
    throw new Error('Invalid EVM address.');
  }
  const client = createBaseSepoliaEscrowReadClient(rpcUrl);
  await assertRpcIsBaseSepolia(client);
  return client.readContract({
    address: escrowAddress,
    abi: COMPETITION_ESCROW_ABI,
    functionName: 'claimablePrizes',
    args: [winnerAddress],
  });
}

export async function readParticipantStakeOnChain(
  escrowAddress: `0x${string}`,
  competitionId: bigint,
  participantAddress: `0x${string}`,
  rpcUrl?: string
): Promise<bigint> {
  if (!isAddress(escrowAddress) || !isAddress(participantAddress)) {
    throw new Error('Invalid EVM address.');
  }
  const client = createBaseSepoliaEscrowReadClient(rpcUrl);
  await assertRpcIsBaseSepolia(client);
  return client.readContract({
    address: escrowAddress,
    abi: COMPETITION_ESCROW_ABI,
    functionName: 'participantStake',
    args: [competitionId, participantAddress],
  });
}

export async function readAdminContributionOnChain(
  escrowAddress: `0x${string}`,
  competitionId: bigint,
  adminAddress: `0x${string}`,
  rpcUrl?: string
): Promise<bigint> {
  if (!isAddress(escrowAddress) || !isAddress(adminAddress)) {
    throw new Error('Invalid EVM address.');
  }
  const client = createBaseSepoliaEscrowReadClient(rpcUrl);
  await assertRpcIsBaseSepolia(client);
  return client.readContract({
    address: escrowAddress,
    abi: COMPETITION_ESCROW_ABI,
    functionName: 'adminContributions',
    args: [competitionId, adminAddress],
  });
}

/**
 * Queries an actual EVM RPC for a CompetitionEscrow transaction receipt, verifies confirmation count,
 * and decodes all CompetitionEscrow events emitted by `escrowAddress`.
 */
export async function verifyEscrowTransactionOnChain(input: {
  escrowAddress: `0x${string}`;
  txHash: `0x${string}`;
  rpcUrl?: string;
  minConfirmations?: number;
}): Promise<VerifiedEscrowTxReceipt> {
  assertBaseSepoliaEscrowConfig({
    chainId: BASE_SEPOLIA_CHAIN_ID,
    usdcAddress: BASE_SEPOLIA_USDC_ADDRESS,
    usdcDecimals: USDC_DECIMALS,
    escrowAddress: input.escrowAddress,
  });
  const checksummedEscrow = getAddress(input.escrowAddress);
  const client = createBaseSepoliaEscrowReadClient(input.rpcUrl);
  await assertRpcIsBaseSepolia(client);
  const minConf = Math.max(MIN_DEPOSIT_CONFIRMATIONS, input.minConfirmations ?? MIN_DEPOSIT_CONFIRMATIONS);

  let receipt;
  try {
    receipt = await client.getTransactionReceipt({ hash: input.txHash });
  } catch {
    return {
      status: 'not_found',
      chainId: BASE_SEPOLIA_CHAIN_ID,
      contractAddress: checksummedEscrow,
      txHash: input.txHash,
      txFrom: null,
      txTo: null,
      blockNumber: null,
      confirmations: 0,
      events: [],
    };
  }

  if (receipt.transactionHash.toLowerCase() !== input.txHash.toLowerCase()) throw new Error('Escrow receipt hash mismatch.');
  const latestBlock = await client.getBlockNumber();
  const confirmations =
    latestBlock >= receipt.blockNumber ? Number(latestBlock - receipt.blockNumber + 1n) : 0;

  const status = classifyEscrowTxReceipt({
    receiptFound: true,
    receiptStatus: receipt.status,
    confirmations,
    minConfirmations: minConf,
  });

  const events: DecodedEscrowEvent[] = [];
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== checksummedEscrow.toLowerCase()) continue;
    if (log.removed || log.blockHash !== receipt.blockHash || log.transactionHash !== receipt.transactionHash) {
      throw new Error('Escrow log and receipt disagree. Retry after finality.');
    }
    try {
      const decoded = decodeEventLog({
        abi: COMPETITION_ESCROW_ABI,
        data: log.data,
        topics: log.topics,
      });
      events.push({
        eventName: decoded.eventName,
        args: (decoded.args ?? {}) as Record<string, unknown>,
        logIndex: log.logIndex,
      });
    } catch {
      // Ignore non-escrow logs
    }
  }

  return {
    status,
    chainId: BASE_SEPOLIA_CHAIN_ID,
    contractAddress: checksummedEscrow,
    txHash: input.txHash,
    txFrom: receipt.from ? getAddress(receipt.from) : null,
    txTo: receipt.to ? getAddress(receipt.to) : null,
    blockNumber: receipt.blockNumber,
    confirmations,
    events,
  };
}

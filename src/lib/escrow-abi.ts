import { isAddress } from 'viem';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS, USDC_DECIMALS } from './custodial-usdc';

export const COMPETITION_ESCROW_ABI_VERSION = 'CompetitionEscrow_v1' as const;

export const ERC20_METADATA_ABI = [
  {
    type: 'function',
    name: 'decimals',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint8' }],
  },
  {
    type: 'function',
    name: 'symbol',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'string' }],
  },
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'transfer',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'event',
    name: 'Transfer',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'from', type: 'address' },
      { indexed: true, name: 'to', type: 'address' },
      { indexed: false, name: 'value', type: 'uint256' },
    ],
  },
] as const;

export const COMPETITION_ESCROW_ABI = [
  {
    type: 'function',
    name: 'PLATFORM_FEE_BPS',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'BPS_DENOMINATOR',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'usdc',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'function',
    name: 'platformFeeRecipient',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'function',
    name: 'competitionCount',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'paused',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'DEFAULT_ADMIN_ROLE',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bytes32' }],
  },
  {
    type: 'function',
    name: 'COMPETITION_ADMIN_ROLE',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bytes32' }],
  },
  {
    type: 'function',
    name: 'SETTLER_ROLE',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bytes32' }],
  },
  {
    type: 'function',
    name: 'PAUSER_ROLE',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bytes32' }],
  },
  {
    type: 'function',
    name: 'getRoleAdmin',
    stateMutability: 'view',
    inputs: [{ name: 'role', type: 'bytes32' }],
    outputs: [{ name: '', type: 'bytes32' }],
  },
  {
    type: 'function',
    name: 'hasRole',
    stateMutability: 'view',
    inputs: [
      { name: 'role', type: 'bytes32' },
      { name: 'account', type: 'address' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'grantRole',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'role', type: 'bytes32' },
      { name: 'account', type: 'address' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'revokeRole',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'role', type: 'bytes32' },
      { name: 'account', type: 'address' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'renounceRole',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'role', type: 'bytes32' },
      { name: 'callerConfirmation', type: 'address' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'supportsInterface',
    stateMutability: 'view',
    inputs: [{ name: 'interfaceId', type: 'bytes4' }],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'pause',
    stateMutability: 'nonpayable',
    inputs: [],
    outputs: [],
  },
  {
    type: 'function',
    name: 'unpause',
    stateMutability: 'nonpayable',
    inputs: [],
    outputs: [],
  },
  {
    type: 'function',
    name: 'createCompetition',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'name', type: 'string' },
      { name: 'frequency', type: 'uint8' },
      { name: 'entryFee', type: 'uint256' },
      { name: 'maxParticipants', type: 'uint256' },
      { name: 'registrationOpensAt', type: 'uint256' },
      { name: 'registrationClosesAt', type: 'uint256' },
      { name: 'competitionStartsAt', type: 'uint256' },
      { name: 'competitionEndsAt', type: 'uint256' },
    ],
    outputs: [{ name: 'competitionId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'createFlexibleStakeCompetition',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'name', type: 'string' },
      { name: 'frequency', type: 'uint8' },
      { name: 'minEntryStake', type: 'uint256' },
      { name: 'maxEntryStake', type: 'uint256' },
      { name: 'maxParticipants', type: 'uint256' },
      { name: 'registrationOpensAt', type: 'uint256' },
      { name: 'registrationClosesAt', type: 'uint256' },
      { name: 'competitionStartsAt', type: 'uint256' },
      { name: 'competitionEndsAt', type: 'uint256' },
    ],
    outputs: [{ name: 'competitionId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'updateCompetitionStatus',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'competitionId', type: 'uint256' },
      { name: 'newStatus', type: 'uint8' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'enterCompetition',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'competitionId', type: 'uint256' },
      { name: 'squadId', type: 'uint256' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'enterCompetitionWithStake',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'competitionId', type: 'uint256' },
      { name: 'squadId', type: 'uint256' },
      { name: 'stakeAmount', type: 'uint256' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'contributeAdminPrize',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'competitionId', type: 'uint256' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'settleCompetition',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'competitionId', type: 'uint256' },
      { name: 'winners', type: 'address[]' },
      { name: 'amounts', type: 'uint256[]' },
      { name: 'cutoffTieCount', type: 'uint256' },
      { name: 'resultHash', type: 'bytes32' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'claimPrize',
    stateMutability: 'nonpayable',
    inputs: [],
    outputs: [],
  },
  {
    type: 'function',
    name: 'claimPlatformFees',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'competitionId', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'cancelCompetition',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'competitionId', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'claimRefund',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'competitionId', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'reclaimAdminContributionOnCancel',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'competitionId', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'entrySquadId',
    stateMutability: 'view',
    inputs: [
      { name: 'competitionId', type: 'uint256' },
      { name: 'participant', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'refundClaimed',
    stateMutability: 'view',
    inputs: [
      { name: 'competitionId', type: 'uint256' },
      { name: 'participant', type: 'address' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'adminContributions',
    stateMutability: 'view',
    inputs: [
      { name: 'competitionId', type: 'uint256' },
      { name: 'administrator', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'participantStake',
    stateMutability: 'view',
    inputs: [
      { name: 'competitionId', type: 'uint256' },
      { name: 'participant', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'getCompetition',
    stateMutability: 'view',
    inputs: [{ name: 'competitionId', type: 'uint256' }],
    outputs: [
      {
        name: '',
        type: 'tuple',
        components: [
          { name: 'id', type: 'uint256' },
          { name: 'name', type: 'string' },
          { name: 'frequency', type: 'uint8' },
          { name: 'entryFee', type: 'uint256' },
          { name: 'minEntryStake', type: 'uint256' },
          { name: 'maxEntryStake', type: 'uint256' },
          { name: 'maxParticipants', type: 'uint256' },
          { name: 'currentParticipants', type: 'uint256' },
          { name: 'registrationOpensAt', type: 'uint256' },
          { name: 'registrationClosesAt', type: 'uint256' },
          { name: 'competitionStartsAt', type: 'uint256' },
          { name: 'competitionEndsAt', type: 'uint256' },
          { name: 'status', type: 'uint8' },
          { name: 'participantEntryPool', type: 'uint256' },
          { name: 'platformFeeAccrued', type: 'uint256' },
          { name: 'netParticipantPool', type: 'uint256' },
          { name: 'adminPrizePool', type: 'uint256' },
          { name: 'totalDistributed', type: 'uint256' },
          { name: 'resultHash', type: 'bytes32' },
          { name: 'platformFeeClaimed', type: 'bool' },
        ],
      },
    ],
  },
  {
    type: 'function',
    name: 'claimablePrizes',
    stateMutability: 'view',
    inputs: [{ name: 'winner', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'hasEntered',
    stateMutability: 'view',
    inputs: [
      { name: 'competitionId', type: 'uint256' },
      { name: 'participant', type: 'address' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'event',
    name: 'CompetitionCreated',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'competitionId', type: 'uint256' },
      { indexed: false, name: 'name', type: 'string' },
      { indexed: false, name: 'frequency', type: 'uint8' },
      { indexed: false, name: 'entryFee', type: 'uint256' },
      { indexed: false, name: 'maxParticipants', type: 'uint256' },
      { indexed: false, name: 'registrationOpensAt', type: 'uint256' },
      { indexed: false, name: 'registrationClosesAt', type: 'uint256' },
      { indexed: false, name: 'competitionStartsAt', type: 'uint256' },
      { indexed: false, name: 'competitionEndsAt', type: 'uint256' },
    ],
  },
  {
    type: 'event',
    name: 'CompetitionEntered',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'competitionId', type: 'uint256' },
      { indexed: true, name: 'participant', type: 'address' },
      { indexed: true, name: 'squadId', type: 'uint256' },
      { indexed: false, name: 'entryFee', type: 'uint256' },
      { indexed: false, name: 'platformFee', type: 'uint256' },
    ],
  },
  {
    type: 'event',
    name: 'AdminPrizeContributed',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'competitionId', type: 'uint256' },
      { indexed: true, name: 'administrator', type: 'address' },
      { indexed: false, name: 'amount', type: 'uint256' },
    ],
  },
  {
    type: 'event',
    name: 'CompetitionSettled',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'competitionId', type: 'uint256' },
      { indexed: false, name: 'winnerCount', type: 'uint256' },
      { indexed: false, name: 'totalDistributed', type: 'uint256' },
      { indexed: true, name: 'resultHash', type: 'bytes32' },
    ],
  },
  {
    type: 'event',
    name: 'PrizeAllocated',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'competitionId', type: 'uint256' },
      { indexed: true, name: 'winner', type: 'address' },
      { indexed: false, name: 'amount', type: 'uint256' },
    ],
  },
  {
    type: 'event',
    name: 'PrizeClaimed',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'winner', type: 'address' },
      { indexed: false, name: 'amount', type: 'uint256' },
    ],
  },
  {
    type: 'event',
    name: 'PlatformFeeClaimed',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'competitionId', type: 'uint256' },
      { indexed: true, name: 'recipient', type: 'address' },
      { indexed: false, name: 'amount', type: 'uint256' },
    ],
  },
  {
    type: 'event',
    name: 'CompetitionStatusUpdated',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'competitionId', type: 'uint256' },
      { indexed: false, name: 'previousStatus', type: 'uint8' },
      { indexed: false, name: 'newStatus', type: 'uint8' },
    ],
  },
  {
    type: 'event',
    name: 'CompetitionCancelled',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'competitionId', type: 'uint256' },
      { indexed: true, name: 'cancelledBy', type: 'address' },
    ],
  },
  {
    type: 'event',
    name: 'EntryRefunded',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'competitionId', type: 'uint256' },
      { indexed: true, name: 'participant', type: 'address' },
      { indexed: false, name: 'amount', type: 'uint256' },
    ],
  },
  {
    type: 'event',
    name: 'AdminContributionReclaimed',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'competitionId', type: 'uint256' },
      { indexed: true, name: 'administrator', type: 'address' },
      { indexed: false, name: 'amount', type: 'uint256' },
    ],
  },
  {
    type: 'event',
    name: 'Paused',
    anonymous: false,
    inputs: [{ indexed: false, name: 'account', type: 'address' }],
  },
  {
    type: 'event',
    name: 'Unpaused',
    anonymous: false,
    inputs: [{ indexed: false, name: 'account', type: 'address' }],
  },
  {
    type: 'event',
    name: 'RoleAdminChanged',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'role', type: 'bytes32' },
      { indexed: true, name: 'previousAdminRole', type: 'bytes32' },
      { indexed: true, name: 'newAdminRole', type: 'bytes32' },
    ],
  },
  {
    type: 'event',
    name: 'RoleGranted',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'role', type: 'bytes32' },
      { indexed: true, name: 'account', type: 'address' },
      { indexed: true, name: 'sender', type: 'address' },
    ],
  },
  {
    type: 'event',
    name: 'RoleRevoked',
    anonymous: false,
    inputs: [
      { indexed: true, name: 'role', type: 'bytes32' },
      { indexed: true, name: 'account', type: 'address' },
      { indexed: true, name: 'sender', type: 'address' },
    ],
  },
  { type: 'error', name: 'AccessControlBadConfirmation', inputs: [] },
  {
    type: 'error',
    name: 'AccessControlUnauthorizedAccount',
    inputs: [
      { name: 'account', type: 'address' },
      { name: 'neededRole', type: 'bytes32' },
    ],
  },
  {
    type: 'error',
    name: 'AlreadyEntered',
    inputs: [
      { name: 'competitionId', type: 'uint256' },
      { name: 'participant', type: 'address' },
    ],
  },
  { type: 'error', name: 'AlreadySettled', inputs: [{ name: 'competitionId', type: 'uint256' }] },
  { type: 'error', name: 'CompetitionFull', inputs: [{ name: 'competitionId', type: 'uint256' }] },
  { type: 'error', name: 'CompetitionNotFound', inputs: [{ name: 'competitionId', type: 'uint256' }] },
  { type: 'error', name: 'DuplicateWinner', inputs: [{ name: 'winner', type: 'address' }] },
  { type: 'error', name: 'EnforcedPause', inputs: [] },
  { type: 'error', name: 'ExpectedPause', inputs: [] },
  { type: 'error', name: 'InvalidConstructorAddress', inputs: [] },
  { type: 'error', name: 'InvalidCutoffTie', inputs: [] },
  { type: 'error', name: 'InvalidMaxParticipants', inputs: [] },
  { type: 'error', name: 'InvalidResultHash', inputs: [] },
  { type: 'error', name: 'InvalidSchedule', inputs: [] },
  { type: 'error', name: 'InvalidSettlementInput', inputs: [] },
  { type: 'error', name: 'InvalidSquadId', inputs: [] },
  {
    type: 'error',
    name: 'InvalidStakeAmount',
    inputs: [
      { name: 'provided', type: 'uint256' },
      { name: 'minStake', type: 'uint256' },
      { name: 'maxStake', type: 'uint256' },
    ],
  },
  {
    type: 'error',
    name: 'InvalidStakeBounds',
    inputs: [
      { name: 'minStake', type: 'uint256' },
      { name: 'maxStake', type: 'uint256' },
    ],
  },
  {
    type: 'error',
    name: 'InvalidStatusTransition',
    inputs: [
      { name: 'from', type: 'uint8' },
      { name: 'to', type: 'uint8' },
    ],
  },
  {
    type: 'error',
    name: 'NotAParticipant',
    inputs: [
      { name: 'competitionId', type: 'uint256' },
      { name: 'account', type: 'address' },
    ],
  },
  { type: 'error', name: 'NothingToClaim', inputs: [] },
  {
    type: 'error',
    name: 'PayoutExceedsPool',
    inputs: [
      { name: 'requested', type: 'uint256' },
      { name: 'available', type: 'uint256' },
    ],
  },
  { type: 'error', name: 'ReentrancyGuardReentrantCall', inputs: [] },
  {
    type: 'error',
    name: 'RefundAlreadyClaimed',
    inputs: [
      { name: 'competitionId', type: 'uint256' },
      { name: 'participant', type: 'address' },
    ],
  },
  { type: 'error', name: 'RefundNotAvailable', inputs: [{ name: 'competitionId', type: 'uint256' }] },
  { type: 'error', name: 'RegistrationNotOpen', inputs: [{ name: 'competitionId', type: 'uint256' }] },
  { type: 'error', name: 'RegistrationWindowClosed', inputs: [{ name: 'competitionId', type: 'uint256' }] },
  { type: 'error', name: 'SafeERC20FailedOperation', inputs: [{ name: 'token', type: 'address' }] },
  {
    type: 'error',
    name: 'TooManyWinners',
    inputs: [
      { name: 'provided', type: 'uint256' },
      { name: 'maxAllowed', type: 'uint256' },
    ],
  },
  {
    type: 'error',
    name: 'UnallocatedPoolDustTooLarge',
    inputs: [
      { name: 'dust', type: 'uint256' },
      { name: 'maxAllowedDust', type: 'uint256' },
    ],
  },
  { type: 'error', name: 'ZeroAddress', inputs: [] },
  { type: 'error', name: 'ZeroAmount', inputs: [] },
] as const;

export interface BaseSepoliaEscrowConfig {
  chainId: typeof BASE_SEPOLIA_CHAIN_ID;
  usdcAddress: typeof BASE_SEPOLIA_USDC_ADDRESS;
  usdcDecimals: typeof USDC_DECIMALS;
  escrowAddress: `0x${string}` | null;
}

export function assertBaseSepoliaEscrowConfig(config: {
  chainId: number;
  usdcAddress: string;
  usdcDecimals: number;
  escrowAddress?: string;
}): void {
  if (config.chainId !== BASE_SEPOLIA_CHAIN_ID) {
    throw new Error(`Invalid chainId ${config.chainId}: only Base Sepolia (${BASE_SEPOLIA_CHAIN_ID}) is allowed.`);
  }
  if (config.usdcAddress.toLowerCase() !== BASE_SEPOLIA_USDC_ADDRESS.toLowerCase()) {
    throw new Error(`Invalid USDC address: must be Base Sepolia native USDC (${BASE_SEPOLIA_USDC_ADDRESS}).`);
  }
  if (config.usdcDecimals !== USDC_DECIMALS) {
    throw new Error(`Invalid USDC decimals ${config.usdcDecimals}: expected ${USDC_DECIMALS}.`);
  }
  if (config.escrowAddress !== undefined) {
    if (!isAddress(config.escrowAddress)) {
      throw new Error('Invalid CompetitionEscrow contract address.');
    }
    if (config.escrowAddress.toLowerCase() === '0x0000000000000000000000000000000000000000') {
      throw new Error('CompetitionEscrow contract address cannot be the zero address.');
    }
  }
}

export function resolveBaseSepoliaEscrowConfig(
  rawEnv: Record<string, string | undefined> = process.env
): BaseSepoliaEscrowConfig {
  const enableMainnetRaw = String(rawEnv.NEXT_PUBLIC_ENABLE_MAINNET ?? 'false').trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(enableMainnetRaw)) {
    throw new Error('Base Mainnet is disabled: CompetitionEscrow is restricted to Base Sepolia (84532).');
  }
  const chainId = Number(rawEnv.NEXT_PUBLIC_CHAIN_ID ?? BASE_SEPOLIA_CHAIN_ID);
  const usdcAddress = (rawEnv.NEXT_PUBLIC_USDC_ADDRESS ?? BASE_SEPOLIA_USDC_ADDRESS).trim();
  const usdcDecimals = Number(rawEnv.NEXT_PUBLIC_USDC_DECIMALS ?? USDC_DECIMALS);
  const serverEscrowRaw = (rawEnv.COMPETITION_ESCROW_ADDRESS ?? '').trim();
  const publicEscrowRaw = (rawEnv.NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS ?? '').trim();
  if (serverEscrowRaw && publicEscrowRaw && serverEscrowRaw.toLowerCase() !== publicEscrowRaw.toLowerCase()) {
    throw new Error(
      `CompetitionEscrow address mismatch between COMPETITION_ESCROW_ADDRESS (${serverEscrowRaw}) and NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS (${publicEscrowRaw}).`
    );
  }
  const escrowAddressRaw = serverEscrowRaw || publicEscrowRaw;

  assertBaseSepoliaEscrowConfig({
    chainId,
    usdcAddress,
    usdcDecimals,
    escrowAddress: escrowAddressRaw || undefined,
  });

  return {
    chainId: BASE_SEPOLIA_CHAIN_ID,
    usdcAddress: BASE_SEPOLIA_USDC_ADDRESS,
    usdcDecimals: USDC_DECIMALS,
    escrowAddress: escrowAddressRaw ? (escrowAddressRaw as `0x${string}`) : null,
  };
}

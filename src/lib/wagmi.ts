import { createConfig, http } from 'wagmi';
import { baseSepolia, base } from 'wagmi/chains';
import { env, CHAIN_CONFIG } from './config';

/**
 * Read-only wagmi configuration.
 *
 * Crypto Fantasy League uses Supabase Auth for identity and an embedded wallet
 * provider for signing. We deliberately do NOT register injected, MetaMask,
 * WalletConnect or Coinbase browser connectors, so the application never
 * attempts to connect an external browser wallet on page load.
 */
const rpcUrl = env.NEXT_PUBLIC_RPC_URL ?? 'https://sepolia.base.org';

export const wagmiConfig = createConfig({
  chains: [CHAIN_CONFIG],
  connectors: [],
  transports: {
    [CHAIN_CONFIG.id]: http(rpcUrl),
  },
  ssr: true,
});

export const SUPPORTED_CHAINS = [baseSepolia, base] as const;
export const TARGET_CHAIN = baseSepolia;

export const USDC_ABI = [
  {
    inputs: [{ internalType: 'address', name: 'spender', type: 'address' }, { internalType: 'uint256', name: 'amount', type: 'uint256' }],
    name: 'approve',
    outputs: [{ internalType: 'bool', name: '', type: 'bool' }],
    stateMutability: 'nonpayable',
    type: 'function',
  },
  {
    inputs: [{ internalType: 'address', name: 'owner', type: 'address' }, { internalType: 'address', name: 'spender', type: 'address' }],
    name: 'allowance',
    outputs: [{ internalType: 'uint256', name: '', type: 'uint256' }],
    stateMutability: 'view',
    type: 'function',
  },
  {
    inputs: [{ internalType: 'address', name: 'account', type: 'address' }],
    name: 'balanceOf',
    outputs: [{ internalType: 'uint256', name: '', type: 'uint256' }],
    stateMutability: 'view',
    type: 'function',
  },
  {
    inputs: [],
    name: 'decimals',
    outputs: [{ internalType: 'uint8', name: '', type: 'uint8' }],
    stateMutability: 'view',
    type: 'function',
  },
  {
    inputs: [],
    name: 'symbol',
    outputs: [{ internalType: 'string', name: '', type: 'string' }],
    stateMutability: 'view',
    type: 'function',
  },
  {
    inputs: [{ internalType: 'address', name: 'to', type: 'address' }, { internalType: 'uint256', name: 'amount', type: 'uint256' }],
    name: 'transfer',
    outputs: [{ internalType: 'bool', name: '', type: 'bool' }],
    stateMutability: 'nonpayable',
    type: 'function',
  },
  {
    inputs: [{ internalType: 'address', name: 'from', type: 'address' }, { internalType: 'address', name: 'to', type: 'address' }, { internalType: 'uint256', name: 'amount', type: 'uint256' }],
    name: 'transferFrom',
    outputs: [{ internalType: 'bool', name: '', type: 'bool' }],
    stateMutability: 'nonpayable',
    type: 'function',
  },
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: 'address', name: 'owner', type: 'address' },
      { indexed: true, internalType: 'address', name: 'spender', type: 'address' },
      { indexed: false, internalType: 'uint256', name: 'value', type: 'uint256' },
    ],
    name: 'Approval',
    type: 'event',
  },
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: 'address', name: 'from', type: 'address' },
      { indexed: true, internalType: 'address', name: 'to', type: 'address' },
      { indexed: false, internalType: 'uint256', name: 'value', type: 'uint256' },
    ],
    name: 'Transfer',
    type: 'event',
  },
] as const;

export const COMPETITION_CONTRACT_ABI = [
  {
    inputs: [
      { internalType: 'uint256', name: 'competitionId', type: 'uint256' },
      { internalType: 'uint256', name: 'squadId', type: 'uint256' },
    ],
    name: 'enterCompetition',
    outputs: [],
    stateMutability: 'nonpayable',
    type: 'function',
  },
  {
    inputs: [
      { internalType: 'uint256', name: 'competitionId', type: 'uint256' },
    ],
    name: 'enterCompetitionWithPermit',
    outputs: [],
    stateMutability: 'nonpayable',
    type: 'function',
  },
  {
    inputs: [{ internalType: 'uint256', name: 'competitionId', type: 'uint256' }],
    name: 'getCompetition',
    outputs: [
      { internalType: 'uint256', name: 'id', type: 'uint256' },
      { internalType: 'string', name: 'name', type: 'string' },
      { internalType: 'uint256', name: 'entryFee', type: 'uint256' },
      { internalType: 'uint256', name: 'maxParticipants', type: 'uint256' },
      { internalType: 'uint256', name: 'currentParticipants', type: 'uint256' },
      { internalType: 'uint256', name: 'registrationOpensAt', type: 'uint256' },
      { internalType: 'uint256', name: 'registrationClosesAt', type: 'uint256' },
      { internalType: 'uint256', name: 'competitionStartsAt', type: 'uint256' },
      { internalType: 'uint256', name: 'competitionEndsAt', type: 'uint256' },
      { internalType: 'uint8', name: 'status', type: 'uint8' },
      { internalType: 'uint256', name: 'prizePool', type: 'uint256' },
      { internalType: 'uint256', name: 'platformFee', type: 'uint256' },
    ],
    stateMutability: 'view',
    type: 'function',
  },
  {
    inputs: [{ internalType: 'address', name: 'user', type: 'address' }],
    name: 'getUserBalance',
    outputs: [{ internalType: 'uint256', name: '', type: 'uint256' }],
    stateMutability: 'view',
    type: 'function',
  },
  {
    inputs: [],
    name: 'deposit',
    outputs: [],
    stateMutability: 'nonpayable',
    type: 'function',
  },
  {
    inputs: [{ internalType: 'uint256', name: 'amount', type: 'uint256' }],
    name: 'withdraw',
    outputs: [],
    stateMutability: 'nonpayable',
    type: 'function',
  },
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: 'uint256', name: 'competitionId', type: 'uint256' },
      { indexed: true, internalType: 'address', name: 'user', type: 'address' },
      { indexed: false, internalType: 'uint256', name: 'squadId', type: 'uint256' },
      { indexed: false, internalType: 'uint256', name: 'entryFee', type: 'uint256' },
    ],
    name: 'CompetitionEntered',
    type: 'event',
  },
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: 'address', name: 'user', type: 'address' },
      { indexed: false, internalType: 'uint256', name: 'amount', type: 'uint256' },
    ],
    name: 'Deposited',
    type: 'event',
  },
  {
    anonymous: false,
    inputs: [
      { indexed: true, internalType: 'address', name: 'user', type: 'address' },
      { indexed: false, internalType: 'uint256', name: 'amount', type: 'uint256' },
    ],
    name: 'Withdrawn',
    type: 'event',
  },
] as const;

export function getContractAddress(chainId: number): `0x${string}` | undefined {
  if (chainId === baseSepolia.id) {
    return env.NEXT_PUBLIC_USDC_ADDRESS as `0x${string}`;
  }
  if (chainId === base.id) {
    return '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' as `0x${string}`;
  }
  return undefined;
}
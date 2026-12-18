import { createConfig, http } from 'wagmi';
import { baseSepolia } from 'wagmi/chains';
import { env, CHAIN_CONFIG, getEscrowContractAddress } from './config';
import { COMPETITION_ESCROW_ABI } from './escrow-abi';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS } from './custodial-usdc';

/**
 * Read-only wagmi configuration (Base Sepolia 84532 only).
 *
 * Crypto Fantasy League uses Supabase Auth for identity and an in-app wallet
 * architecture. We deliberately do NOT register injected, MetaMask,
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

export const SUPPORTED_CHAINS = [baseSepolia] as const;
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

/** Canonical CompetitionEscrow ABI matching contracts/src/CompetitionEscrow.sol */
export { COMPETITION_ESCROW_ABI };
export const COMPETITION_CONTRACT_ABI = COMPETITION_ESCROW_ABI;

/** Returns the configured Base Sepolia CompetitionEscrow address (rejects non-84532 chains). */
export function getContractAddress(chainId: number): `0x${string}` | undefined {
  if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
    return undefined;
  }
  return getEscrowContractAddress();
}

/** Returns Base Sepolia native USDC address (rejects non-84532 chains). */
export function getUsdcAddress(chainId: number): `0x${string}` | undefined {
  if (chainId !== BASE_SEPOLIA_CHAIN_ID) {
    return undefined;
  }
  return BASE_SEPOLIA_USDC_ADDRESS;
}
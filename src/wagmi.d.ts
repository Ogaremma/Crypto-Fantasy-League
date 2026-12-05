declare module 'wagmi' {
  export * from 'wagmi';
  export function createConfig(_config: any): any;
  export function http(_url: string): any;
  export const WagmiProvider: any;
}

declare module 'wagmi/chains' {
  export * from 'wagmi/chains';
  export const baseSepolia: any;
  export const base: any;
}

declare module 'wagmi/connectors' {
  export * from 'wagmi/connectors';
  export const injected: any;
  export const metaMask: any;
  export const walletConnect: any;
  export const coinbaseWallet: any;
}

declare module '@tanstack/react-query' {
  export * from '@tanstack/react-query';
  export const QueryClient: any;
  export const QueryClientProvider: any;
}
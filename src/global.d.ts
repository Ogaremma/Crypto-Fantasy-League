/// <reference types="next" />
/// <reference types="next/image-types/global" />

declare module '@tanstack/react-query' {
  export * from '@tanstack/react-query';
}

declare module 'wagmi' {
  export * from 'wagmi';
}

declare module 'wagmi/chains' {
  export * from 'wagmi/chains';
}

declare module 'wagmi/connectors' {
  export * from 'wagmi/connectors';
}

declare module '@supabase/ssr' {
  export { createBrowserClient, createServerClient } from '@supabase/ssr';
}
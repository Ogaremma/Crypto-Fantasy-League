'use client';

import { ThemeProvider } from './theme-provider';
import type { ReactNode } from 'react';

/**
 * Application-wide client providers.
 * Crypto Fantasy League uses Supabase Auth and an in-app custodial wallet model
 * (no external wallet connect or client-side wagmi/react-query hooks), so keeping
 * Providers minimal avoids shipping unused Web3/query bundles on every route.
 */
export function Providers({ children }: { children: ReactNode }) {
  return <ThemeProvider>{children}</ThemeProvider>;
}

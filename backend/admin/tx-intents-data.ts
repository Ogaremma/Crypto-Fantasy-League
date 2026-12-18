import 'server-only';

import { getSupabaseServiceClient } from '@backend/supabase/server';
import type { ChainTxIntentRow } from '@backend/signing/intent-store';

export type AdminTxIntentRow = ChainTxIntentRow;

function isMissingTxIntentsTableError(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const msg = String(error.message ?? '');
  return /chain_tx_intents|relation .* does not exist|could not find the table|schema cache/i.test(msg);
}

export async function getAdminChainTxIntents(
  limit = 100
): Promise<{ intents: AdminTxIntentRow[]; schemaAvailable: boolean; error: string | null }> {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return {
      intents: [],
      schemaAvailable: false,
      error: 'Admin data requires SUPABASE_SERVICE_ROLE_KEY (server-only).',
    };
  }
  try {
    const service = getSupabaseServiceClient();
    const { data, error } = await (service.from('chain_tx_intents' as any) as any)
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) {
      if (isMissingTxIntentsTableError(error)) {
        return { intents: [], schemaAvailable: false, error: null };
      }
      return { intents: [], schemaAvailable: true, error: error.message || 'Unable to load tx intents.' };
    }
    return { intents: (data ?? []) as AdminTxIntentRow[], schemaAvailable: true, error: null };
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Unable to load tx intents.';
    if (isMissingTxIntentsTableError({ message })) {
      return { intents: [], schemaAvailable: false, error: null };
    }
    return { intents: [], schemaAvailable: false, error: message };
  }
}

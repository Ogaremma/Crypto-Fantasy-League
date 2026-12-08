'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getSupabaseServerClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';

const SaveDraftSquadSchema = z.object({
  squadId: z.string().uuid().optional().nullable(),
  name: z.string().trim().max(60).optional().nullable(),
  captainCoinId: z.string().uuid(),
  coinIds: z.array(z.string().uuid()).min(1).max(20),
  substituteCoinIds: z.array(z.string().uuid()).max(19).default([]),
});

export type SaveDraftSquadState = {
  ok: boolean;
  message: string;
  squadId?: string;
  totalFP?: number;
  coinCount?: number;
  savedAt?: string;
};

export async function saveDraftSquadAction(
  _prev: SaveDraftSquadState,
  formData: FormData
): Promise<SaveDraftSquadState> {
  if (!isSupabaseConfigured()) {
    return { ok: false, message: 'Supabase is not configured. Draft squad was not saved.' };
  }

  const raw = {
    squadId: formData.get('squadId') || null,
    name: formData.get('name') || null,
    captainCoinId: formData.get('captainCoinId'),
    coinIds: formData.getAll('coinIds'),
    substituteCoinIds: formData.getAll('substituteCoinIds'),
  };

  const parsed = SaveDraftSquadSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, message: 'Invalid squad payload. Draft squad was not saved.' };
  }

  const { squadId, name, captainCoinId, coinIds, substituteCoinIds } = parsed.data;
  const unique = new Set(coinIds);
  if (unique.size !== coinIds.length) {
    return { ok: false, message: 'Duplicate coins are not allowed.' };
  }
  if (!unique.has(captainCoinId)) {
    return { ok: false, message: 'Captain must be one of the selected coins.' };
  }
  const uniqueSubs = [...new Set(substituteCoinIds)];
  if (uniqueSubs.some((id) => !unique.has(id))) {
    return { ok: false, message: 'Substitutes must be part of the selected squad.' };
  }
  if (uniqueSubs.includes(captainCoinId)) {
    return { ok: false, message: 'Captain must be a starting character, not a substitute.' };
  }
  if (uniqueSubs.length >= coinIds.length) {
    return { ok: false, message: 'Squad must have at least one starting character.' };
  }

  try {
    const supabase = await getSupabaseServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return { ok: false, message: 'You must be logged in to save a squad.' };
    }

    const { data, error } = await (supabase.rpc as any)('save_draft_squad', {
      p_squad_id: squadId ?? null,
      p_name: name ?? null,
      p_captain_coin_id: captainCoinId,
      p_coin_ids: coinIds,
      p_substitute_coin_ids: uniqueSubs,
    });

    if (error) {
      return { ok: false, message: error.message || 'Failed to save squad.' };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.squad_id) {
      return { ok: false, message: 'Squad save did not return a confirmation. Nothing was confirmed as saved.' };
    }

    revalidatePath('/build-squad');
    revalidatePath('/dashboard');
    revalidatePath('/competitions');

    return {
      ok: true,
      message: 'Squad saved to your account.',
      squadId: row.squad_id,
      totalFP: row.total_fp,
      coinCount: row.coin_count ?? coinIds.length,
      savedAt: row.saved_at,
    };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to save squad.' };
  }
}

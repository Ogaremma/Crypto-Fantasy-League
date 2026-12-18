'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getSupabaseServerClient } from '@backend/supabase/server';
import { getCurrentUser } from '@backend/auth/guards';
import { isSupabaseConfigured } from '@/lib/config';
import { TEAM_SIZE } from '@/lib/tiers';

const SaveDraftSquadSchema = z.object({
  squadId: z.string().uuid().optional().nullable(),
  name: z.string().trim().max(60).optional().nullable(),
  captainCoinId: z.string().uuid(),
  coinIds: z.array(z.string().uuid()).length(TEAM_SIZE),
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
    return { ok: false, message: 'Supabase is not configured. Draft team was not saved.' };
  }

  const raw = {
    squadId: formData.get('squadId') || null,
    name: formData.get('name') || null,
    captainCoinId: formData.get('captainCoinId'),
    coinIds: formData.getAll('coinIds'),
  };

  const parsed = SaveDraftSquadSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      message: `A team needs exactly ${TEAM_SIZE} coins, one from each tier. Team was not saved.`,
    };
  }

  const { squadId, name, captainCoinId, coinIds } = parsed.data;
  const unique = new Set(coinIds);
  if (unique.size !== coinIds.length) {
    return { ok: false, message: 'Duplicate coins are not allowed.' };
  }
  if (!unique.has(captainCoinId)) {
    return { ok: false, message: 'Captain must be one of the selected coins.' };
  }
  // Tier and 500-point budget rules are enforced atomically by save_draft_squad against current rankings.

  try {
    const user = await getCurrentUser();
    if (!user) {
      return { ok: false, message: 'You must be logged in to save a team.' };
    }

    const supabase = await getSupabaseServerClient();
    const { data, error } = await (supabase.rpc as any)('save_draft_squad', {
      p_squad_id: squadId ?? null,
      p_name: name ?? null,
      p_captain_coin_id: captainCoinId,
      p_coin_ids: coinIds,
    });

    if (error) {
      const msg = error.message || 'Failed to save team.';
      if (/Could not find the function.*save_draft_squad|column.*tier.*does not exist/i.test(msg)) {
        return {
          ok: false,
          message:
            'Saving five-tier teams requires database migration 20261211000000_five_tier_team_structure.sql to be applied to this Supabase project.',
        };
      }
      return { ok: false, message: msg };
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.squad_id) {
      return { ok: false, message: 'Team save did not return a confirmation. Nothing was confirmed as saved.' };
    }

    revalidatePath('/build-squad');
    revalidatePath('/dashboard');
    revalidatePath('/competitions');

    return {
      ok: true,
      message: 'Team saved to your account.',
      squadId: row.squad_id,
      totalFP: row.total_fp,
      coinCount: row.coin_count ?? coinIds.length,
      savedAt: row.saved_at,
    };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to save team.' };
  }
}

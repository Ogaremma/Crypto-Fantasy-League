-- Fix: The prevent_competition_squad_mutation trigger function incorrectly uses
-- the squad_coins row ID instead of the parent squad_id when checking immutability.

CREATE OR REPLACE FUNCTION public.prevent_competition_squad_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_squad_id UUID;
  v_competition_id UUID;
  v_is_snapshot BOOLEAN;
BEGIN
  IF TG_TABLE_NAME = 'squads' THEN
    v_squad_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE COALESCE(NEW.id, OLD.id) END;
    v_competition_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.competition_id ELSE COALESCE(OLD.competition_id, NEW.competition_id) END;
    v_is_snapshot := CASE WHEN TG_OP = 'DELETE' THEN OLD.is_snapshot ELSE COALESCE(OLD.is_snapshot, NEW.is_snapshot, false) END;
  ELSE
    -- For squad_coins, use the squad_id column, not the squad_coins row ID
    v_squad_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.squad_id ELSE COALESCE(NEW.squad_id, OLD.squad_id) END;
    SELECT s.competition_id, s.is_snapshot INTO v_competition_id, v_is_snapshot
    FROM public.squads s WHERE s.id = v_squad_id;
  END IF;

  -- Draft squads remain editable via RPC. Competition snapshots are immutable once created.
  IF v_competition_id IS NOT NULL OR v_is_snapshot = true THEN
    RAISE EXCEPTION 'Competition squad snapshots are immutable'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

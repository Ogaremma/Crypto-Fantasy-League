-- Additive Migration: 4-tier role hierarchy (super_admin, admin, moderator, user),
-- concurrency-safe role management RPC with mandatory audit logging, and initial
-- authorized Super Admin bootstrap for Ogar Emma and Wisdom Ade.

-- PostgreSQL requires ALTER TYPE ... ADD VALUE to commit before the new enum
-- label can be referenced inside functions or queries.
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'moderator';

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Concurrency-safe Role Management RPC (SERVICE ROLE ONLY)
--    Enforces the 4-tier hierarchy and writes an immutable audit log atomically.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.manage_user_role(
  p_actor_id UUID,
  p_target_user_id UUID,
  p_next_role public.app_role,
  p_reason TEXT,
  p_allow_admin_grant BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
  target_user_id UUID,
  previous_role public.app_role,
  next_role public.app_role,
  audit_log_id BIGINT,
  updated_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_actor public.profiles%ROWTYPE;
  v_target public.profiles%ROWTYPE;
  v_super_count INTEGER := 0;
  v_audit_id BIGINT;
  v_now TIMESTAMPTZ := now();
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  IF p_actor_id IS NULL OR p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'actor_id and target_user_id are required' USING ERRCODE = '22023';
  END IF;

  IF p_actor_id = p_target_user_id THEN
    RAISE EXCEPTION 'Users cannot grant themselves administrative privileges or change their own role'
      USING ERRCODE = '42501';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'A role-change reason of at least 3 characters is required' USING ERRCODE = '22023';
  END IF;

  -- Global serialization lock for role changes prevents concurrent last-super-admin demotion races.
  PERFORM pg_advisory_xact_lock(hashtext('role_change:global'));

  SELECT * INTO v_actor FROM public.profiles WHERE id = p_actor_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Actor profile not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_actor.status <> 'active' THEN
    RAISE EXCEPTION 'Actor account is not active' USING ERRCODE = '42501';
  END IF;
  IF v_actor.role NOT IN ('admin', 'super_admin') THEN
    RAISE EXCEPTION 'Only authorized administrators can manage roles' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target user profile not found' USING ERRCODE = 'P0002';
  END IF;

  -- Enforce 4-tier hierarchy:
  IF v_actor.role = 'super_admin' THEN
    IF v_target.role = 'super_admin' AND p_next_role <> 'super_admin' THEN
      SELECT count(*) INTO v_super_count
      FROM public.profiles
      WHERE role = 'super_admin' AND status = 'active';
      IF v_super_count <= 1 THEN
        RAISE EXCEPTION 'At least one active super administrator must remain' USING ERRCODE = '22023';
      END IF;
    END IF;
  ELSE
    -- Ordinary admin rules:
    IF p_next_role = 'super_admin' OR v_target.role = 'super_admin' THEN
      RAISE EXCEPTION 'Only a super administrator can grant or revoke Super Admin privileges'
        USING ERRCODE = '42501';
    END IF;
    IF v_target.role = 'admin' THEN
      RAISE EXCEPTION 'Only a super administrator can modify or revoke an Admin account'
        USING ERRCODE = '42501';
    END IF;
    IF p_next_role = 'admin' AND p_allow_admin_grant IS NOT TRUE THEN
      RAISE EXCEPTION 'Admin grant requires explicit authorized delegation or Super Admin authority'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  UPDATE public.profiles
  SET role = p_next_role,
      updated_at = v_now
  WHERE id = p_target_user_id;

  INSERT INTO public.admin_audit_logs (
    actor_id, actor_role, action, target_type, target_id, details, created_at
  ) VALUES (
    v_actor.id,
    v_actor.role,
    'user.role_update',
    'profile',
    p_target_user_id::TEXT,
    jsonb_build_object(
      'previous', v_target.role,
      'next', p_next_role,
      'reason', trim(p_reason),
      'delegated_admin_grant', p_allow_admin_grant
    ),
    v_now
  )
  RETURNING id INTO v_audit_id;

  RETURN QUERY SELECT p_target_user_id, v_target.role, p_next_role, v_audit_id, v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.manage_user_role(UUID, UUID, public.app_role, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_user_role(UUID, UUID, public.app_role, TEXT, BOOLEAN) TO service_role;

-- ---------------------------------------------------------------------------
-- 2) Initial Authorized Super Admin Bootstrap (idempotent, safe on local & prod)
--    Grants super_admin ONLY if the authorized auth.users + profiles rows exist.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  v_rec RECORD;
BEGIN
  FOR v_rec IN
    SELECT * FROM (VALUES
      ('899067cc-69f8-4ab8-9918-6cb2ba001e70'::uuid, 'Initial authorized Super Admin grant — Ogar Emma'),
      ('5fa023fb-b7e8-4063-af45-ce9d871a38d4'::uuid, 'Initial authorized Super Admin grant — Wisdom Ade')
    ) AS t(uid, reason)
  LOOP
    IF EXISTS (SELECT 1 FROM auth.users u WHERE u.id = v_rec.uid) THEN
      -- Ensure profile row exists if user already signed up
      INSERT INTO public.profiles (id, role, status)
      VALUES (v_rec.uid, 'user', 'active')
      ON CONFLICT (id) DO NOTHING;

      IF EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE p.id = v_rec.uid AND p.role IS DISTINCT FROM 'super_admin'
      ) THEN
        PERFORM public.bootstrap_admin(v_rec.uid, 'super_admin', v_rec.reason);
      END IF;
    END IF;
  END LOOP;
END;
$$;

COMMIT;

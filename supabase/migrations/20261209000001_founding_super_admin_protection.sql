-- Additive Migration (LOCAL TESTING ONLY — do not apply to production without approval):
-- Permanent PostgreSQL enforcement of Founding Super Admin protection:
--   - Ogar Emma:  899067cc-69f8-4ab8-9918-6cb2ba001e70
--   - Wisdom Ade: 5fa023fb-b7e8-4063-af45-ce9d871a38d4

BEGIN;

CREATE OR REPLACE FUNCTION public.is_founding_super_admin(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_user_id IN (
    '899067cc-69f8-4ab8-9918-6cb2ba001e70'::uuid,
    '5fa023fb-b7e8-4063-af45-ce9d871a38d4'::uuid
  );
$$;

REVOKE ALL ON FUNCTION public.is_founding_super_admin(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_founding_super_admin(UUID) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 1) Trigger permanently blocking suspension, demotion, or deletion of Founders
--    Applies even to service_role and other Super Admins.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.protect_founding_super_admins()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF public.is_founding_super_admin(OLD.id) THEN
      RAISE EXCEPTION 'Founding Super Admin accounts cannot be deleted' USING ERRCODE = '42501';
    END IF;
    RETURN OLD;
  END IF;

  IF public.is_founding_super_admin(OLD.id) THEN
    IF NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'Founding Super Admin account ID cannot be modified' USING ERRCODE = '42501';
    END IF;
    IF NEW.role IS DISTINCT FROM 'super_admin'::public.app_role AND OLD.role = 'super_admin'::public.app_role THEN
      RAISE EXCEPTION 'Founding Super Admin role cannot be demoted or revoked' USING ERRCODE = '42501';
    END IF;
    IF NEW.status IS DISTINCT FROM 'active'::public.account_status THEN
      RAISE EXCEPTION 'Founding Super Admin accounts cannot be suspended or deleted' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_founding_super_admins ON public.profiles;
CREATE TRIGGER trg_protect_founding_super_admins
BEFORE UPDATE OR DELETE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.protect_founding_super_admins();

-- ---------------------------------------------------------------------------
-- 2) Update manage_user_role to enforce Founding Super Admin hierarchy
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
  v_actor_is_founder BOOLEAN := false;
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

  IF public.is_founding_super_admin(p_target_user_id) THEN
    RAISE EXCEPTION 'Founding Super Admin accounts are permanently protected and cannot be modified'
      USING ERRCODE = '42501';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'A role-change reason of at least 3 characters is required' USING ERRCODE = '22023';
  END IF;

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

  v_actor_is_founder := public.is_founding_super_admin(v_actor.id);

  IF p_next_role = 'super_admin' OR v_target.role = 'super_admin' THEN
    IF NOT v_actor_is_founder THEN
      RAISE EXCEPTION 'Only Founding Super Admins can appoint or revoke Super Admins' USING ERRCODE = '42501';
    END IF;
    IF v_target.role = 'super_admin' AND p_next_role <> 'super_admin' THEN
      SELECT count(*) INTO v_super_count FROM public.profiles WHERE role = 'super_admin' AND status = 'active';
      IF v_super_count <= 1 THEN
        RAISE EXCEPTION 'At least one active super administrator must remain' USING ERRCODE = '22023';
      END IF;
    END IF;
  ELSIF v_target.role = 'admin' THEN
    IF NOT v_actor_is_founder THEN
      RAISE EXCEPTION 'Only Founding Super Admins can modify or revoke an appointed Admin account' USING ERRCODE = '42501';
    END IF;
  ELSIF p_next_role = 'admin' THEN
    IF NOT v_actor_is_founder AND p_allow_admin_grant IS NOT TRUE THEN
      RAISE EXCEPTION 'Only Founding Super Admins can grant Admin roles without explicit delegation' USING ERRCODE = '42501';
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
      'actor_is_founder', v_actor_is_founder,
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
-- 3) Atomic User Status Management RPC with Founding Protection & Audit Log
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.manage_user_status(
  p_actor_id UUID,
  p_target_user_id UUID,
  p_next_status public.account_status,
  p_reason TEXT
)
RETURNS TABLE (
  target_user_id UUID,
  previous_status public.account_status,
  next_status public.account_status,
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
  v_audit_id BIGINT;
  v_now TIMESTAMPTZ := now();
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_actor_id = p_target_user_id THEN
    RAISE EXCEPTION 'Users cannot suspend or change their own account status' USING ERRCODE = '42501';
  END IF;
  IF public.is_founding_super_admin(p_target_user_id) THEN
    RAISE EXCEPTION 'Founding Super Admin accounts are permanently protected and cannot be suspended or removed'
      USING ERRCODE = '42501';
  END IF;
  IF p_next_status = 'deleted' THEN
    RAISE EXCEPTION 'Permanent account deletion is blocked from application RPCs' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('role_change:global'));

  SELECT * INTO v_actor FROM public.profiles WHERE id = p_actor_id FOR UPDATE;
  IF NOT FOUND OR v_actor.status <> 'active' OR v_actor.role NOT IN ('admin', 'super_admin') THEN
    RAISE EXCEPTION 'Only active administrators can manage account status' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_target FROM public.profiles WHERE id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target user profile not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_target.role IN ('admin', 'super_admin') AND NOT public.is_founding_super_admin(v_actor.id) THEN
    RAISE EXCEPTION 'Only Founding Super Admins can suspend or change an appointed administrator account'
      USING ERRCODE = '42501';
  END IF;

  UPDATE public.profiles
  SET status = p_next_status, updated_at = v_now
  WHERE id = p_target_user_id;

  INSERT INTO public.admin_audit_logs (
    actor_id, actor_role, action, target_type, target_id, details, created_at
  ) VALUES (
    v_actor.id,
    v_actor.role,
    'user.status_update',
    'profile',
    p_target_user_id::TEXT,
    jsonb_build_object(
      'previous', v_target.status,
      'next', p_next_status,
      'reason', coalesce(nullif(trim(p_reason), ''), 'Admin status update')
    ),
    v_now
  )
  RETURNING id INTO v_audit_id;

  RETURN QUERY SELECT p_target_user_id, v_target.status, p_next_status, v_audit_id, v_now;
END;
$$;

REVOKE ALL ON FUNCTION public.manage_user_status(UUID, UUID, public.account_status, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.manage_user_status(UUID, UUID, public.account_status, TEXT) TO service_role;

COMMIT;

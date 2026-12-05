-- Milestone 4: Supabase Auth profiles, usernames, roles, wallets and audit logs
-- Run this migration after the existing initial schema and RLS migrations.
--
-- Identity model:
--   auth.users.id (immutable Supabase Auth UUID)
--     -> public.profiles.id (same UUID, 1:1)
--     -> public.wallet_accounts.user_id (1:1 for the current embedded-wallet model)
--
-- Role changes are never accepted from client-editable metadata. They are
-- protected by a trigger and can only be performed by service-role/server-side
-- operations or controlled SQL.

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    CREATE TYPE app_role AS ENUM ('user', 'admin', 'super_admin');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    CREATE TYPE account_status AS ENUM ('active', 'suspended', 'deleted');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
    CREATE TYPE wallet_status AS ENUM ('not_configured', 'pending', 'ready', 'failed', 'disabled');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------
-- profiles.id is the immutable Supabase Auth user id. Cascade profile cleanup
-- when an auth user is deleted; existing orphaned demo rows must be removed
-- before applying this migration.
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_id_auth_fkey;
ALTER TABLE profiles ADD CONSTRAINT profiles_id_auth_fkey
    FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE profiles ALTER COLUMN address DROP NOT NULL;

ALTER TABLE profiles ADD COLUMN IF NOT EXISTS display_name TEXT;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS role app_role NOT NULL DEFAULT 'user';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS status account_status NOT NULL DEFAULT 'active';
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE profiles ADD COLUMN IF NOT EXISTS username_updated_at TIMESTAMPTZ;

-- Username length/format. Uniqueness is case-insensitive and enforced below.
ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_username_format;
ALTER TABLE profiles ADD CONSTRAINT profiles_username_format
    CHECK (username IS NULL OR username ~ '^[A-Za-z0-9_]{3,20}$')
    NOT VALID;

ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_display_name_length;
ALTER TABLE profiles ADD CONSTRAINT profiles_display_name_length
    CHECK (display_name IS NULL OR char_length(display_name) BETWEEN 2 AND 40)
    NOT VALID;

CREATE OR REPLACE FUNCTION public.is_reserved_username(candidate TEXT)
RETURNS BOOLEAN
LANGUAGE sql
IMMUTABLE
AS $$
    SELECT lower(trim(candidate)) = ANY (ARRAY[
        'admin', 'administrator', 'superadmin', 'super_admin', 'root', 'system',
        'support', 'help', 'security', 'staff', 'official', 'moderator', 'owner',
        'api', 'auth', 'login', 'logout', 'signup', 'signin', 'register',
        'dashboard', 'settings', 'profile', 'profiles', 'competitions',
        'competition', 'leaderboard', 'squad', 'squads', 'entries', 'wallet',
        'wallets', 'billing', 'payments', 'cfl', 'cryptofantasyleague', 'me',
        'you', 'null', 'undefined'
    ]);
$$;

ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_username_not_reserved;
ALTER TABLE profiles ADD CONSTRAINT profiles_username_not_reserved
    CHECK (username IS NULL OR NOT public.is_reserved_username(username))
    NOT VALID;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_key
    ON profiles (lower(username))
    WHERE username IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_profiles_role ON profiles(role);
CREATE INDEX IF NOT EXISTS idx_profiles_status ON profiles(status);

-- ---------------------------------------------------------------------------
-- Wallet associations
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS wallet_accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE REFERENCES profiles(id) ON DELETE CASCADE,
    provider TEXT NOT NULL DEFAULT 'privy',
    provider_user_id TEXT,
    provider_wallet_id TEXT,
    address TEXT,
    chain_id INTEGER NOT NULL DEFAULT 8453,
    status wallet_status NOT NULL DEFAULT 'not_configured',
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT wallet_address_format CHECK (address IS NULL OR address ~ '^0x[a-fA-F0-9]{40}$'),
    CONSTRAINT wallet_chain_is_base CHECK (chain_id IN (8453, 84532))
);

CREATE UNIQUE INDEX IF NOT EXISTS wallet_accounts_provider_wallet_key
    ON wallet_accounts (provider, provider_wallet_id)
    WHERE provider_wallet_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS wallet_accounts_provider_user_key
    ON wallet_accounts (provider, provider_user_id)
    WHERE provider_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_wallet_accounts_address ON wallet_accounts(address);
CREATE INDEX IF NOT EXISTS idx_wallet_accounts_status ON wallet_accounts(status);

-- ---------------------------------------------------------------------------
-- Admin audit logs
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id BIGSERIAL PRIMARY KEY,
    actor_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
    actor_role app_role,
    action TEXT NOT NULL,
    target_type TEXT,
    target_id TEXT,
    details JSONB NOT NULL DEFAULT '{}'::JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created_at ON admin_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_actor ON admin_audit_logs(actor_id);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_action ON admin_audit_logs(action);

-- ---------------------------------------------------------------------------
-- Username availability RPC (safe for public use; returns only boolean)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_username_available(candidate TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    normalized TEXT := lower(trim(candidate));
BEGIN
    IF normalized IS NULL OR normalized !~ '^[a-z0-9_]{3,20}$' THEN
        RETURN FALSE;
    END IF;

    IF public.is_reserved_username(normalized) THEN
        RETURN FALSE;
    END IF;

    RETURN NOT EXISTS (
        SELECT 1 FROM public.profiles p
        WHERE lower(p.username) = normalized
    );
END;
$$;

REVOKE ALL ON FUNCTION public.is_username_available(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_username_available(TEXT) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Public profile RPC (returns only safe public fields; never email)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_public_profile(username_input TEXT)
RETURNS TABLE (
    id UUID,
    username TEXT,
    display_name TEXT,
    avatar_url TEXT,
    status account_status,
    competitions_entered INTEGER,
    competitions_won INTEGER,
    created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        p.id,
        p.username,
        p.display_name,
        p.avatar_url,
        p.status,
        p.competitions_entered,
        p.competitions_won,
        p.created_at
    FROM public.profiles p
    WHERE lower(p.username) = lower(trim(username_input))
      AND p.status = 'active'
    LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_public_profile(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_profile(TEXT) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Profile creation on Supabase Auth signup
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    desired_username TEXT;
    desired_display_name TEXT;
    safe_username TEXT;
BEGIN
    desired_username := NULLIF(trim(NEW.raw_user_meta_data->>'username'), '');
    desired_display_name := NULLIF(trim(NEW.raw_user_meta_data->>'display_name'), '');

    safe_username := desired_username;

    IF safe_username IS NOT NULL THEN
        IF safe_username !~ '^[A-Za-z0-9_]{3,20}$'
           OR public.is_reserved_username(safe_username)
           OR EXISTS (
               SELECT 1 FROM public.profiles p
               WHERE lower(p.username) = lower(safe_username)
           ) THEN
            -- Never fail auth signup because of a taken/invalid username.
            -- The user completes username selection during onboarding.
            safe_username := NULL;
        END IF;
    END IF;

    INSERT INTO public.profiles (
        id,
        username,
        display_name,
        address,
        onboarding_completed
    )
    VALUES (
        NEW.id,
        safe_username,
        desired_display_name,
        NULL,
        safe_username IS NOT NULL AND desired_display_name IS NOT NULL
    )
    ON CONFLICT (id) DO NOTHING;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Protect sensitive profile columns from client updates
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_profile_privilege_changes()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    -- auth.role() is 'authenticated' for browser clients and 'service_role' for
    -- trusted server operations. Direct SQL (SQL editor) has a NULL role and is
    -- treated as trusted project-owner access.
    IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
        IF NEW.role IS DISTINCT FROM OLD.role THEN
            RAISE EXCEPTION 'Changing profile role is not permitted';
        END IF;

        IF NEW.status IS DISTINCT FROM OLD.status THEN
            RAISE EXCEPTION 'Changing account status is not permitted';
        END IF;

        IF NEW.id IS DISTINCT FROM OLD.id THEN
            RAISE EXCEPTION 'Changing profile id is not permitted';
        END IF;

        IF NEW.address IS DISTINCT FROM OLD.address THEN
            RAISE EXCEPTION 'Wallet addresses must be managed by the wallet service';
        END IF;

        IF NEW.usdc_balance IS DISTINCT FROM OLD.usdc_balance
           OR NEW.total_winnings IS DISTINCT FROM OLD.total_winnings
           OR NEW.competitions_entered IS DISTINCT FROM OLD.competitions_entered
           OR NEW.competitions_won IS DISTINCT FROM OLD.competitions_won THEN
            RAISE EXCEPTION 'Financial counters cannot be edited from the client';
        END IF;
    END IF;

    IF NEW.username IS DISTINCT FROM OLD.username THEN
        NEW.username_updated_at := NOW();
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS prevent_profile_privilege_changes ON profiles;
CREATE TRIGGER prevent_profile_privilege_changes
    BEFORE UPDATE ON profiles
    FOR EACH ROW EXECUTE FUNCTION public.prevent_profile_privilege_changes();

-- ---------------------------------------------------------------------------
-- Secure bootstrap function for the two initial administrators
-- ---------------------------------------------------------------------------
-- Callable only by the service role (not anon/authenticated). Prefer running
-- the documented SQL in scripts/admin-bootstrap.sql in the Supabase SQL editor.
CREATE OR REPLACE FUNCTION public.bootstrap_admin(
    p_user_id UUID,
    p_role app_role,
    p_reason TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF p_role NOT IN ('admin', 'super_admin') THEN
        RAISE EXCEPTION 'bootstrap_admin only assigns admin or super_admin';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user_id) THEN
        RAISE EXCEPTION 'No Supabase Auth user exists with that id';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = p_user_id) THEN
        RAISE EXCEPTION 'No profile exists for that auth user. Ask the user to sign up first.';
    END IF;

    UPDATE public.profiles
       SET role = p_role,
           updated_at = NOW()
     WHERE id = p_user_id;

    INSERT INTO public.admin_audit_logs (actor_id, actor_role, action, target_type, target_id, details)
    VALUES (
        NULL,
        p_role,
        'admin_bootstrap_role_assigned',
        'profile',
        p_user_id::TEXT,
        jsonb_build_object('role', p_role, 'reason', p_reason)
    );
END;
$$;

REVOKE ALL ON FUNCTION public.bootstrap_admin(UUID, app_role, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.bootstrap_admin(UUID, app_role, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public.bootstrap_admin(UUID, app_role, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.bootstrap_admin(UUID, app_role, TEXT) TO service_role;

-- ---------------------------------------------------------------------------
-- RLS for new tables
-- ---------------------------------------------------------------------------
ALTER TABLE wallet_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin_audit_logs ENABLE ROW LEVEL SECURITY;

-- Users may read only their own wallet record. Writes are service-role only.
DROP POLICY IF EXISTS "Users can view own wallet" ON wallet_accounts;
CREATE POLICY "Users can view own wallet" ON wallet_accounts
    FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Service role full access wallets" ON wallet_accounts;
CREATE POLICY "Service role full access wallets" ON wallet_accounts
    FOR ALL USING (auth.role() = 'service_role');

-- Audit logs are readable/writable by server-side service operations only.
DROP POLICY IF EXISTS "Service role full access audit logs" ON admin_audit_logs;
CREATE POLICY "Service role full access audit logs" ON admin_audit_logs
    FOR ALL USING (auth.role() = 'service_role');

-- ---------------------------------------------------------------------------
-- Keep updated_at current on wallet records
-- ---------------------------------------------------------------------------
DROP TRIGGER IF EXISTS update_wallet_accounts_updated_at ON wallet_accounts;
CREATE TRIGGER update_wallet_accounts_updated_at
    BEFORE UPDATE ON wallet_accounts
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ---------------------------------------------------------------------------
-- Notes / limits
-- ---------------------------------------------------------------------------
-- * This migration intentionally does not store email addresses in profiles.
--   Emails remain in auth.users and are never exposed by public RPCs.
-- * Public leaderboards are still exposed through the existing entries policies.
-- * Financial balances remain illustrative until a reconciled ledger exists.
-- * Wallet private keys are never stored in Supabase. Only public addresses and
--   provider identifiers are stored.

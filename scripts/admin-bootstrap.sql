-- Crypto Fantasy League — initial administrator bootstrap
--
-- Run this in the Supabase SQL editor ONLY after:
--   1. The auth_profiles_roles_wallets migration has been applied.
--   2. Both administrators have signed up and confirmed their email.
--   3. You have copied their immutable auth.users IDs from Authentication > Users.
--
-- Replace the placeholders below. Never commit real user IDs or secrets.
-- This script is intentionally not executable from the app or browser.
--
-- Verify the users first:
--   SELECT id, email, email_confirmed_at
--   FROM auth.users
--   WHERE email IN ('super-admin@example.com', 'admin@example.com');

BEGIN;

SELECT public.bootstrap_admin(
  '<SUPER_ADMIN_AUTH_USER_ID>'::uuid,
  'super_admin',
  'Initial super administrator bootstrap'
);

SELECT public.bootstrap_admin(
  '<ADMIN_AUTH_USER_ID>'::uuid,
  'admin',
  'Initial administrator bootstrap'
);

COMMIT;

-- Verify:
--   SELECT p.id, p.username, p.role, p.status
--   FROM public.profiles p
--   WHERE p.id IN (
--     '<SUPER_ADMIN_AUTH_USER_ID>'::uuid,
--     '<ADMIN_AUTH_USER_ID>'::uuid
--   );
--
-- Audit rows:
--   SELECT actor_id, actor_role, action, target_type, target_id, details, created_at
--   FROM public.admin_audit_logs
--   ORDER BY created_at DESC;
--
-- If a user has not signed up yet, bootstrap_admin raises an exception. Ask them
-- to sign up, then rerun this script. Do not insert directly into auth.users.

# Supabase Auth setup

The application uses Supabase Auth as the primary identity provider. Wallet
connection is not required to sign up, log in, browse or build a squad.

## Required environment

```dotenv
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable-key>
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
NEXT_PUBLIC_DEMO_MODE=false
```

Legacy projects can use `NEXT_PUBLIC_SUPABASE_ANON_KEY` instead of the publishable
key. The service role key is server-only and must never use a `NEXT_PUBLIC_` prefix.

## Migration

Apply the migrations in order:

1. `supabase/migrations/20241203000000_initial_schema.sql`
2. `supabase/migrations/20241203000001_rls_policies.sql`
3. `supabase/migrations/20241203000002_seed_coins.sql`
4. `supabase/migrations/20241204000000_auth_profiles_roles_wallets.sql`

The last migration adds roles, username constraints, wallet records, audit logs and the
profile-creation trigger.

## Authentication URLs

In Supabase Dashboard > Authentication > URL Configuration:

- Site URL: `http://localhost:3000` for local development, or the production origin.
- Redirect URLs:
  - `http://localhost:3000/auth/callback`
  - `http://localhost:3000/auth/confirm`
  - The equivalent production URLs.

Email templates should use the default confirmation URL or a token-hash URL compatible
with `/auth/confirm`.

## Google provider

1. Create an OAuth client in Google Cloud Console.
2. Add the Supabase callback URL as an authorized redirect URI.
3. Enable Google in Supabase Dashboard > Authentication > Providers.
4. Add the client ID and secret in the dashboard.
5. Test `/login` > Continue with Google.

Google sign-in is not functional until these dashboard steps are complete.

## Email, password reset and MFA

- Configure SMTP in Supabase Dashboard > Authentication > Emails for reliable
  confirmation and reset delivery.
- Customize confirmation and recovery templates.
- Enable TOTP under Authentication > Multi-Factor if MFA is required.
- Signed-in users can enroll an authenticator app from `/settings` under
  Security. Enrollment creates an unverified TOTP factor, displays the QR
  code/setup key, and verifies the six-digit code before marking it enabled.
- The app includes the reset, verification and MFA enrollment UI; dashboard
  configuration is still required for end-to-end email delivery and factor
  enforcement.

## Administrator bootstrap

1. Both administrators sign up and confirm their email.
2. Copy their `auth.users` IDs from the dashboard.
3. Edit `scripts/admin-bootstrap.sql`, replace the placeholders, and run it in the SQL
   editor.
4. Verify the assigned roles and the `admin_audit_logs` entries.

Never insert directly into `auth.users` and never expose the service role key to the
browser.

## Routes

- `/signup`, `/login`, `/forgot-password`, `/reset-password`, `/verify-email`
- `/onboarding` — protected, requires a profile username
- `/dashboard`, `/build-squad`, `/entries`, `/settings` — protected when Supabase is
  configured
- `/admin/**` — server-protected; requires `admin` or `super_admin`
- `/profile/[username]` — public, username-only profile

When Supabase is not configured, middleware allows demo exploration. Admin routes fail
closed.

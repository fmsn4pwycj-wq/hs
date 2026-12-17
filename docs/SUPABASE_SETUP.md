# Supabase setup

You need: a free Supabase account, Node.js 18+, and (for functions) the Supabase CLI (`npm i -g supabase` or `brew install supabase/tap/supabase`).

## 1. Create the project
supabase.com → **New project** → pick a strong database password and the region closest to you both.

## 2. Lock down Auth
Dashboard → **Authentication → Sign In / Providers**:
- **Allow new users to sign up: OFF** (critical: there is no public registration).
- Email provider: enabled. **Confirm email: OFF** (accounts are pre-confirmed by the admin script).
- All social providers: off.

Dashboard → **Authentication → Rate Limits**: keep the defaults (they throttle password guessing).

## 3. Run the migrations
Dashboard → **SQL Editor**. Paste and run each file **in order**:

1. `supabase/migrations/20261217000001_schema.sql`
2. `supabase/migrations/20261217000002_security.sql`
3. `supabase/migrations/20261217000003_storage_realtime.sql`
4. `supabase/migrations/20261217000004_jobs_and_push.sql` (do step 6 first, or re-run its last two `cron.schedule` lines afterwards)

(With the CLI instead: `supabase link --project-ref <ref>` then `supabase db push`.)

## 4. Realtime
Dashboard → **Realtime → Settings**: turn **"Allow public access" OFF**. Only private, policy-checked channels (`conv:<id>`) will work.

## 5. Create the two accounts
On your own computer, in the project folder:

```bash
npm install
# put these two lines in .env (never commit it):
#   SUPABASE_URL=https://<ref>.supabase.co
#   SUPABASE_SERVICE_ROLE_KEY=<Project Settings → API → service_role secret>
#   VITE_AUTH_EMAIL_DOMAIN=hs.app.invalid
npm run create-users
```

It asks for each username, display name, and password (typed hidden, min 12 chars), creates both users, the single conversation and memberships. A database trigger refuses a third authorized user. **Then remove `SUPABASE_SERVICE_ROLE_KEY` from `.env`.**

## 6. Vault secrets (lets the database trigger push + cleanup)
SQL Editor:
```sql
select vault.create_secret('https://<ref>.supabase.co/functions/v1', 'hs_functions_url');
select vault.create_secret('<same value as INTERNAL_SECRET below>', 'hs_internal_secret');
```
Generate the secret with `openssl rand -hex 32`.

## 7. Deploy Edge Functions
```bash
supabase login
supabase link --project-ref <ref>
npx web-push generate-vapid-keys        # keep both keys
supabase secrets set \
  INTERNAL_SECRET=<hex from step 6> \
  ALLOWED_ORIGIN=https://<your-vercel-domain> \
  VAPID_PUBLIC_KEY=<public> VAPID_PRIVATE_KEY=<private> VAPID_SUBJECT=mailto:you@example.com
supabase functions deploy push-dispatch --no-verify-jwt
supabase functions deploy cleanup --no-verify-jwt
supabase functions deploy open-view-once
supabase functions deploy ice-servers
```
`push-dispatch` and `cleanup` skip JWT checks because only the database calls them. They verify the `x-hs-internal` secret with a constant-time comparison instead.

## 8. TURN relay (recommended for reliable calls)
STUN alone fails on many mobile/corporate networks (symmetric NAT). Pick one:
- **Cloudflare Realtime TURN** (has a free allowance): Cloudflare dashboard → Realtime → TURN → create key →
  `supabase secrets set CF_TURN_KEY_ID=... CF_TURN_API_TOKEN=...`
- **Any TURN server** (e.g. Metered, self-hosted coturn):
  `supabase secrets set TURN_URLS="turn:host:3478,turns:host:5349" TURN_USERNAME=... TURN_CREDENTIAL=...`

Credentials stay server-side; the app fetches them per call from `ice-servers`.

## 9. Verify
- Table Editor shows **RLS enabled** on every table in `public`.
- Storage shows buckets `vault` and `personal`, both **private**.
- Database → Cron jobs shows `hs-purge-expired` and `hs-storage-cleanup`.

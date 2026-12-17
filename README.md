# H♥S — Just You & Me

A private, end-to-end encrypted messaging web app for exactly two people.
React + TypeScript + Tailwind · Supabase (Postgres, Auth, Realtime, Storage, Edge Functions) · WebRTC · PWA.

*Designed by Saleh Baraa Mahasna*

---

## What's inside

```
src/
  lib/crypto.ts        E2E encryption (libsodium): identity keys, envelopes, files, signalling, safety numbers
  lib/chat.tsx         Messaging store: pagination, realtime, outbox/retry, receipts, reactions, edits, deletes
  lib/call.tsx         WebRTC calls with encrypted signalling over private Realtime channels
  lib/app.tsx          Session context, preferences, realtime channel, presence, key pinning
  lib/media.ts         Validation, image compression (strips EXIF), encrypted upload/download, view-once
  lib/lock.ts          Local PIN (Argon2id) + WebAuthn biometrics app lock
  lib/push.ts, sw.ts   Web Push subscription + service worker (app-shell cache only)
  screens/             Login, KeySetup, Lock, Home, Chat, CallOverlay, Memories, Settings
  components/          UI kit, chat bubble, composer + voice recorder, theme picker, cropper
supabase/
  migrations/          4 SQL migrations: schema, RLS/RPCs, storage + realtime policies, cron + push
  functions/           Edge Functions: push-dispatch, cleanup, open-view-once, ice-servers
  tests/               RLS/security test suite (runs on a throwaway Postgres)
scripts/create-users.mjs   Secure admin script that creates the two accounts
tests/crypto.test.ts       Crypto unit tests
docs/                      Setup, deployment, security model, testing, status checklist
```

## Quick start

1. **Supabase** — follow [`docs/SUPABASE_SETUP.md`](docs/SUPABASE_SETUP.md) (≈20 min).
2. **Create the two accounts** — `npm install && npm run create-users` (see the setup doc, step 5).
3. **Deploy** — follow [`docs/DEPLOY_VERCEL.md`](docs/DEPLOY_VERCEL.md).
4. Both of you open the same URL, sign in, and each create a private **encryption passphrase**.
5. Open *Settings → Security & privacy* on both phones and compare the **safety number** in person.

Local development:

```bash
cp .env.example .env     # fill in VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_VAPID_PUBLIC_KEY
npm install
npm run dev
```

## Environment variables

| Variable | Where | How to get it |
|---|---|---|
| `VITE_SUPABASE_URL` | Vercel + `.env` | Supabase → Project Settings → API → Project URL |
| `VITE_SUPABASE_ANON_KEY` | Vercel + `.env` | Supabase → Project Settings → API → `anon` `public` key (safe: everything is protected by RLS) |
| `VITE_AUTH_EMAIL_DOMAIN` | Vercel + `.env` | Any value, e.g. `hs.app.invalid`. Usernames become `username@<domain>` inside Supabase Auth. Must match when creating users. |
| `VITE_VAPID_PUBLIC_KEY` | Vercel + `.env` | `npx web-push generate-vapid-keys` → *Public Key* |
| `VITE_MAX_IMAGE_MB`, `VITE_MAX_VIDEO_MB`, `VITE_MAX_FILE_MB`, `VITE_STORAGE_QUOTA_MB` | optional | Upload limits / storage warning threshold |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | **your computer only** | Used only by `npm run create-users`. Never put the service-role key in Vercel or any `VITE_` variable. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Supabase Function secrets | from `web-push generate-vapid-keys`; subject = `mailto:you@example.com` |
| `INTERNAL_SECRET` | Supabase Function secrets **and** Vault (`hs_internal_secret`) | `openssl rand -hex 32` |
| `ALLOWED_ORIGIN` | Supabase Function secrets | your site URL, e.g. `https://hs-yourname.vercel.app` |
| `CF_TURN_KEY_ID`, `CF_TURN_API_TOKEN` *or* `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Supabase Function secrets (optional, recommended) | see [`docs/SUPABASE_SETUP.md`](docs/SUPABASE_SETUP.md) step 8 |

## Docs

- [`docs/SUPABASE_SETUP.md`](docs/SUPABASE_SETUP.md): database, auth, storage, realtime, functions, secrets, accounts
- [`docs/DEPLOY_VERCEL.md`](docs/DEPLOY_VERCEL.md): hosting
- [`docs/SECURITY.md`](docs/SECURITY.md): encryption design, threat model, **known limitations**, browser and iOS limits
- [`docs/TESTING.md`](docs/TESTING.md): automated tests and the two-device manual test plan
- [`docs/STATUS.md`](docs/STATUS.md): what is complete, what is not, and what you must configure
- [`docs/COSTS.md`](docs/COSTS.md): free-tier limits and what could cost money

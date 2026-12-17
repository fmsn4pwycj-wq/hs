# Deploy on Vercel

1. Push this folder to a **private** GitHub repository (`.env` is git-ignored; keep it that way).
2. vercel.com → **Add New → Project** → import the repo. Framework: **Vite** (auto-detected). Build command `npm run build`, output `dist`.
3. **Environment Variables** (Production + Preview):
   `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_AUTH_EMAIL_DOMAIN`, `VITE_VAPID_PUBLIC_KEY`.
   Do **not** add the service-role key, VAPID private key, TURN credentials or INTERNAL_SECRET.
4. Deploy. Copy the URL (e.g. `https://hs-yourname.vercel.app`).
5. Set it as the functions' allowed origin: `supabase secrets set ALLOWED_ORIGIN=https://hs-yourname.vercel.app` and redeploy `open-view-once` and `ice-servers`.
6. Supabase → Authentication → URL Configuration → **Site URL** = your Vercel URL.

`vercel.json` already adds HTTPS-only (HSTS), a strict Content-Security-Policy, `X-Frame-Options: DENY`, `no-referrer`, and SPA routing.
If you use a custom domain, nothing else changes. Just update `ALLOWED_ORIGIN` and the Site URL.

### Install on phones
- **iPhone (iOS 16.4+)**: open the URL in Safari → Share → **Add to Home Screen** → open H♥S from the icon → Settings → Notifications → Enable.
- **Android**: Chrome menu → **Install app**.

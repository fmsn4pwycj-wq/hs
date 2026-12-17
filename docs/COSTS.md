# Running costs

Prices and free allowances change. Check each provider's current pricing page before relying on these.

- **Supabase Free**: about 500 MB database, 1 GB file storage, limited egress and Edge Function invocations. **Free projects pause after about a week of inactivity**. Open the app regularly or upgrade. The Storage screen warns at 80% of `VITE_STORAGE_QUOTA_MB` (default 1024).
- **Vercel Hobby**: free for personal, non-commercial use.
- **TURN relay**: the only component that can generate real traffic costs. Relayed video can use hundreds of MB per hour. Cloudflare and Metered have free allowances, then they charge per GB. Calls that connect directly (most Wi-Fi) use no TURN.
- **Web Push** (Apple/Google/Mozilla push services): free.
- Biggest storage drivers are videos. Use timed media or disappearing messages and delete old albums to stay within the free tier. Expired objects are removed automatically by the `cleanup` function.

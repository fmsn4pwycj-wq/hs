# Testing

## Automated (already run by the developer, see "Results" below)

```bash
npm run typecheck      # TypeScript strict
npm run build          # production build + service worker
npm run test:crypto    # libsodium E2EE unit tests
PGURL=postgres://postgres@localhost:5432/postgres npm run test:db   # RLS/security suite on a THROWAWAY Postgres
```
`test:db` loads small stand-ins for Supabase's `auth`, `storage` and `realtime` schemas, applies all migrations, and checks 20 security properties: the third user is rejected, anon is denied, an outsider sees nothing, sender spoofing is blocked, sends are idempotent, envelopes are validated, only the sender can edit or delete for everyone, delete-for-me hides rows only for that user, attachment and storage paths are restricted, view-once media is never directly readable and is claimable exactly once, Realtime channels are restricted, expired messages are hidden and purged into the deletion queue, memories require re-encryption, remote revocation works immediately, and rate limits apply.

### Results at delivery (17 Dec 2026)
- Typecheck: passed. Build: passed.
- Crypto tests: 11/11 passed.
- RLS/security suite: all passed on PostgreSQL 17 with Supabase stand-ins (not on a real Supabase project).
- UI smoke test (headless Chrome, mocked Supabase API): login, passphrase unlock, home, chat with **real decryption of encrypted fixtures**, message actions, long-press theme picker, independent chat/app themes, settings and safety-number screens all rendered without errors.
- **Not yet tested**: anything needing a live Supabase project or two real devices (real-time delivery, push, calls, storage uploads, Edge Functions). Run the manual plan below.

## Manual two-device plan (do after setup)
Use two browsers or phones, signed in as each user.

| # | Check | Expected |
|---|---|---|
| 1 | Open the URL in a private window, not signed in. Try the REST API with only the anon key: `curl "$URL/rest/v1/messages" -H "apikey: $ANON"` | Login screen only. The API returns `permission denied`. |
| 2 | Both users set passphrases, then compare the safety number | Same 60 digits on both phones |
| 3 | Send text, emoji, Arabic + English mixed | Appears instantly on the other device. Ticks go ✓ → ✓✓ → blue ✓✓ when read. |
| 4 | Close device B, send 3 messages from A, reopen B | All 3 appear in order. The unread counter shows 3. |
| 5 | Turn A's network off, send, turn it back on | The message shows a clock, then sends automatically. No duplicates. |
| 6 | Typing / recording indicators, online / last seen | Live, and hidden when "show online" is off |
| 7 | Photo, video, PDF, voice note (hold, slide to cancel, slide up to lock, preview) | Upload, play, download. Storage → `vault` shows only unreadable blobs. |
| 8 | View-once photo | Opens once, shows "Opened", and the object is deleted from Storage |
| 9 | Timed media (1h) and disappearing messages (1h) | Gone after expiry (cron runs every 5 min) |
| 10 | Reply, edit, react, pin, favorite, delete for me, delete for everyone, search | Works on both sides as expected |
| 11 | Long-press chat background ~1 s | Theme sheet opens. Changing themes on A does not change B. |
| 12 | Voice and video call (Wi-Fi ↔ mobile data) | Connects. Mute, camera, flip and end all work. Declined or missed calls appear in the chat. Retest with TURN on. |
| 13 | Enable notifications, background the app, send from the other user | Push shows "New message" with no content |
| 14 | Settings → Connected devices → sign out the other device | That device is logged out within seconds and can no longer read data |
| 15 | Set a PIN, enable Face ID, set auto-lock to 1 min | Locks and unlocks correctly |
| 16 | Switch to Arabic | Full RTL layout. Bubbles mirror. Dates are localized. |

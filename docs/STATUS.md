# Feature status

✅ implemented in code · ⚙️ needs your external configuration · ⚠️ limited by platform · ❌ not implemented

| Area | Status |
|---|---|
| Branding: logo, beating-heart splash, icons, favicon, designer credit | ✅ |
| 4 themes, independent app and chat themes, long-press theme picker, wallpaper + opacity, font size, watermark | ✅ |
| Conversation name and photo (upload, crop, replace, remove), hide preview, online toggle, per-user prefs | ✅ |
| Username/password login, no sign-up, 2-account cap | ✅ + ⚙️ disable sign-ups and run `create-users` |
| PIN (4/6), biometrics (WebAuthn), auto-lock, lock now | ✅ (local lock) |
| Device list + remote revocation | ✅ |
| Home: name, photo, preview, time, unread, online, search, settings | ✅ |
| Text, emoji, images, video, files, voice; reply, edit, copy, react, search, pin, favorite, delete for me and for everyone | ✅ |
| Timestamps, date separators, sent/delivered/read, typing, recording, online, last seen, unread | ✅ |
| Persistence, offline delivery, reconnect + gap fill, duplicate prevention (idempotent RPC), ordering (seq), retry | ✅ |
| Voice notes: hold, cancel, lock, duration, preview, waveform, speed, pause/resume | ✅ |
| WebRTC voice and video: ring, accept, decline, duration, mute, camera, flip, end, reconnect (ICE restart), missed calls | ✅ |
| TURN relay | ⚙️ optional secrets (`ice-servers`) |
| Speaker/output selection | ⚠️ only where `setSinkId` exists (not iOS) |
| View-once (atomic server claim), timed media, disappearing messages, server purge | ✅ + ⚙️ cron/Vault (migration 4, step 6) |
| Memories: photo/video albums, covers, captions, favorites, important dates | ✅ (all E2E encrypted) |
| Web Push for messages, voice, calls, missed calls (no content) | ✅ + ⚙️ VAPID + functions + Vault |
| Background call ringing like a native phone call | ⚠️ not possible for web apps (push notification only) |
| Custom background notification sounds | ⚠️ OS-controlled. In-app sounds and ringtones are customizable. |
| E2E encryption (libsodium, sender-authenticated, files, signalling, safety numbers) | ✅ |
| Forward secrecy / double ratchet | ❌ not implemented (see SECURITY.md) |
| Screenshot prevention | ⚠️ impossible in browsers (not claimed) |
| Arabic/English, RTL/LTR, localized dates | ✅ |
| PWA install, offline indicator, app-shell-only cache | ✅ |
| Image compression, efficient Opus/AAC voice, upload limits, lazy loading, pagination, storage meter + warning | ✅ |
| Video compression | ❌ (videos are uploaded as-is up to the limit, default 50 MB) |
| Unsent messages survive a tab close | ❌ (outbox is in memory, so plaintext is never persisted) |
| Tested against a live Supabase project and two real devices | ❌ pending: see TESTING.md |

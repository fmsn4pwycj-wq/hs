# Security model

## Access control (server-enforced)
- No sign-up path exists in the app, and Supabase sign-ups must be disabled. Accounts are created only by `scripts/create-users.mjs` with the service-role key on the admin's computer. A trigger caps `authorized_users` at 2.
- **RLS on every table.** `is_authorized()` requires the caller to be one of the two users **and** on a non-revoked session. `anon` has no table or function grants at all.
- Messages, attachments, receipts and devices can only be changed through `SECURITY DEFINER` RPCs that check ownership (only the sender can edit or delete for everyone). Direct UPDATE/DELETE grants are revoked.
- Storage: private buckets. Objects in `vault` are readable only when a live, non-expired DB row references them. View-once objects are never directly readable. Downloads use 60-second signed URLs.
- Realtime: private `conv:<id>` channels guarded by `realtime.messages` policies. postgres_changes are filtered by RLS.
- Rate limits: 60 messages/min, 20 attachments/min, 30 memory uploads/min per account (DB triggers). Supabase Auth rate-limits logins. Edge functions add per-user limits.
- **Remote revocation**: `revoke_device` marks the device revoked (it loses all data access immediately through `is_authorized()`) and deletes its Auth session (refresh token dies). The revoked client detects it live and wipes its local keys.
- XSS: React escapes all text. Only `http(s)` links become anchors (`rel="noopener noreferrer"`). There is no `dangerouslySetInnerHTML`. Strict CSP blocks inline and foreign scripts.

## End-to-end encryption
Built only from **libsodium** primitives (audited library). No custom algorithms.

| Purpose | Construction |
|---|---|
| Identity | X25519 key pair per user (`crypto_box`) |
| Key backup | Secret key encrypted with `crypto_secretbox` under an Argon2id (`crypto_pwhash`, MODERATE) key from the user's **encryption passphrase**. The server stores only this ciphertext. |
| Message / memory payload | Random 32-byte key → `crypto_secretbox` (XSalsa20-Poly1305). That key is wrapped per member with `crypto_box_easy(sender_sk, recipient_pk)`, which authenticates the sender. |
| Files, photos, video, voice | Encrypted client-side with their own random secretbox key, carried inside the encrypted message. The bucket only ever receives `application/octet-stream` ciphertext. |
| Call signalling | SDP/ICE `crypto_box`-encrypted between identity keys, so the server cannot swap DTLS fingerprints. Media is DTLS-SRTP peer-to-peer. TURN only relays ciphertext. |
| Verification | 60-digit **safety number** (BLAKE2b of both public keys) to compare in person. Partner key is pinned locally, and a change shows a warning. |
| On-device key storage | Unlocked secret key kept in IndexedDB encrypted under a **non-extractable** WebCrypto AES-GCM key. Wiped on logout or revocation. |

Push notifications contain **no message content** (just "New message", "Incoming call"). Even the message type is hidden unless the user opts in.

### Honest limitations
- **No forward secrecy / no double ratchet.** This is not the Signal Protocol. If a user's secret key *and* passphrase-protected backup are both compromised, past messages can be decrypted. Treat this as strong E2EE without forward secrecy.
- The design has not been independently audited. The library is audited, the composition is not.
- **Metadata is visible to the server**: who sent, when, message kind, sizes, reactions (emoji), reply links, pin state, call times.
- **Search is client-side** (the server only has ciphertext). Searching loads and decrypts history in the browser.
- **Lost passphrase = lost history.** "Reset keys" creates new keys. Older messages become undecryptable.
- **Web apps trust the server that delivers the JavaScript.** A malicious or compromised host (Vercel/GitHub account) could ship code that leaks keys. This is inherent to browser E2EE. Protect those accounts with 2FA.
- An XSS bug could use (not export) the on-device key. CSP and React escaping mitigate this.
- **Screenshots and screen recordings cannot be prevented** by any browser app. View-once and timed media only disable in-app download and sharing controls, and the server releases view-once ciphertext exactly once (atomic claim, then the object is deleted).
- The **app PIN/biometric lock is a local screen lock**, not server authentication. Biometrics use WebAuthn platform authenticators (Face ID / Touch ID / Android biometrics) where the browser supports them.

## Browser and iOS limitations
- **iOS Web Push** needs iOS/iPadOS 16.4+, the app **added to the Home Screen**, and permission granted from inside the installed app. Safari tabs cannot receive push.
- **Incoming calls in the background**: a web app cannot show a native ringing call screen (no CallKit). You get a push notification ("Incoming call"). Tapping it opens the app, and the caller keeps re-inviting for 45 s. If the phone is locked or the app is suspended, it will **not ring like a phone call**, and there may be delays.
- iOS suspends backgrounded PWAs: an ongoing call may drop if you leave the app or lock the screen for long.
- Custom notification sounds for **background** pushes are not possible on the web. In-app sounds and ringtones are customizable.
- Speaker/earpiece output switching (`setSinkId`) works on Chrome/Edge desktop and some Android browsers. It does not work on iOS Safari, so the button is hidden there.
- Front/rear camera switching depends on the device exposing `facingMode`.

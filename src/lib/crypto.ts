/**
 * H♥S end-to-end encryption — built only from libsodium primitives (no custom crypto).
 *
 * Identity:   each user has one X25519 key pair (crypto_box). The secret key is stored on the
 *             server ONLY encrypted with a key derived from the user's private encryption
 *             passphrase via Argon2id (crypto_pwhash) + XSalsa20-Poly1305 (crypto_secretbox).
 * Messages:   a fresh random 32-byte content key encrypts the payload (crypto_secretbox).
 *             The content key is then wrapped for every member with crypto_box_easy
 *             (sender secret key + recipient public key) — this authenticates the sender.
 * Files:      encrypted client-side with their own random secretbox key; the key travels inside
 *             the encrypted message body.
 * Signalling: WebRTC offers/answers/ICE are crypto_box-encrypted so the server cannot tamper with
 *             DTLS fingerprints (prevents a server-side man-in-the-middle on calls).
 *
 * Limitations (documented in README): no forward secrecy / no ratchet (unlike Signal);
 * metadata (who/when/kind/size) is visible to the server.
 */
import sodium from 'libsodium-wrappers-sumo';
import { idbGet, idbSet, idbWipe } from './idb';

let readyPromise: Promise<void> | null = null;
export const sodiumReady = () => (readyPromise ??= sodium.ready);

const b64 = (u: Uint8Array) => sodium.to_base64(u, sodium.base64_variants.ORIGINAL);
const unb64 = (s: string) => sodium.from_base64(s, sodium.base64_variants.ORIGINAL);

export interface KeyRecord {
  public_key: string;
  encrypted_secret_key: string;
  kdf_salt: string;
  kdf_nonce: string;
  kdf_opslimit: number;
  kdf_memlimit: number;
}

export interface Identity { publicKey: Uint8Array; secretKey: Uint8Array; }

function deriveKey(passphrase: string, salt: Uint8Array, ops: number, mem: number) {
  return sodium.crypto_pwhash(
    sodium.crypto_secretbox_KEYBYTES, passphrase, salt, ops, mem, sodium.crypto_pwhash_ALG_ARGON2ID13,
  );
}

export async function createIdentity(passphrase: string): Promise<{ identity: Identity; record: KeyRecord }> {
  await sodiumReady();
  const kp = sodium.crypto_box_keypair();
  return { identity: { publicKey: kp.publicKey, secretKey: kp.privateKey }, record: wrapIdentity(kp.publicKey, kp.privateKey, passphrase) };
}

export function wrapIdentity(publicKey: Uint8Array, secretKey: Uint8Array, passphrase: string): KeyRecord {
  const salt = sodium.randombytes_buf(sodium.crypto_pwhash_SALTBYTES);
  const ops = sodium.crypto_pwhash_OPSLIMIT_MODERATE;
  const mem = sodium.crypto_pwhash_MEMLIMIT_MODERATE; // 256 MiB — strong but fine on phones
  const k = deriveKey(passphrase, salt, ops, mem);
  const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
  const enc = sodium.crypto_secretbox_easy(secretKey, nonce, k);
  sodium.memzero(k);
  return {
    public_key: b64(publicKey), encrypted_secret_key: b64(enc), kdf_salt: b64(salt), kdf_nonce: b64(nonce),
    kdf_opslimit: ops, kdf_memlimit: mem,
  };
}

export async function unlockIdentity(rec: KeyRecord, passphrase: string): Promise<Identity> {
  await sodiumReady();
  const k = deriveKey(passphrase, unb64(rec.kdf_salt), rec.kdf_opslimit, Number(rec.kdf_memlimit));
  try {
    const sk = sodium.crypto_secretbox_open_easy(unb64(rec.encrypted_secret_key), unb64(rec.kdf_nonce), k);
    const pk = sodium.crypto_scalarmult_base(sk);
    if (b64(pk) !== rec.public_key) throw new Error('mismatch');
    return { publicKey: pk, secretKey: sk };
  } catch {
    throw new Error('WRONG_PASSPHRASE');
  } finally {
    sodium.memzero(k);
  }
}

export interface Envelope { ciphertext: string; nonce: string; wrapped_keys: Record<string, string>; }

/** Encrypt a JSON payload for all members. `members` maps userId -> base64 public key. */
export function seal(payload: unknown, me: Identity, members: Record<string, string>): Envelope {
  const key = sodium.crypto_secretbox_keygen();
  const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
  const ct = sodium.crypto_secretbox_easy(sodium.from_string(JSON.stringify(payload)), nonce, key);
  const wrapped: Record<string, string> = {};
  for (const [uid, pub] of Object.entries(members)) {
    const n = sodium.randombytes_buf(sodium.crypto_box_NONCEBYTES);
    const w = sodium.crypto_box_easy(key, n, unb64(pub), me.secretKey);
    const out = new Uint8Array(n.length + w.length);
    out.set(n); out.set(w, n.length);
    wrapped[uid] = b64(out);
  }
  sodium.memzero(key);
  return { ciphertext: b64(ct), nonce: b64(nonce), wrapped_keys: wrapped };
}

/** Decrypt an envelope. `senderPublicKey` authenticates who wrapped the key. */
export function open<T = unknown>(env: Envelope, myId: string, me: Identity, senderPublicKey: string): T {
  const w = env.wrapped_keys?.[myId];
  if (!w) throw new Error('NO_KEY_FOR_ME');
  const raw = unb64(w);
  const n = raw.slice(0, sodium.crypto_box_NONCEBYTES);
  const key = sodium.crypto_box_open_easy(raw.slice(sodium.crypto_box_NONCEBYTES), n, unb64(senderPublicKey), me.secretKey);
  const pt = sodium.crypto_secretbox_open_easy(unb64(env.ciphertext), unb64(env.nonce), key);
  sodium.memzero(key);
  return JSON.parse(sodium.to_string(pt)) as T;
}

export interface FileKey { k: string; n: string; }

export function encryptBytes(data: Uint8Array): { cipher: Uint8Array; fileKey: FileKey } {
  const key = sodium.crypto_secretbox_keygen();
  const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
  const cipher = sodium.crypto_secretbox_easy(data, nonce, key);
  return { cipher, fileKey: { k: b64(key), n: b64(nonce) } };
}

export function decryptBytes(cipher: Uint8Array, fk: FileKey): Uint8Array {
  return sodium.crypto_secretbox_open_easy(cipher, unb64(fk.n), unb64(fk.k));
}

/** Direct authenticated box for small real-time payloads (call signalling). */
export function boxTo(payload: unknown, me: Identity, theirPub: string): string {
  const n = sodium.randombytes_buf(sodium.crypto_box_NONCEBYTES);
  const c = sodium.crypto_box_easy(sodium.from_string(JSON.stringify(payload)), n, unb64(theirPub), me.secretKey);
  const out = new Uint8Array(n.length + c.length);
  out.set(n); out.set(c, n.length);
  return b64(out);
}

export function unboxFrom<T>(data: string, me: Identity, theirPub: string): T {
  const raw = unb64(data);
  const pt = sodium.crypto_box_open_easy(raw.slice(sodium.crypto_box_NONCEBYTES), raw.slice(0, sodium.crypto_box_NONCEBYTES), unb64(theirPub), me.secretKey);
  return JSON.parse(sodium.to_string(pt)) as T;
}

/** Safety number: both users see the same 60 digits iff they have each other's real keys. */
export function safetyNumber(pubA: string, pubB: string): string {
  const [x, y] = [pubA, pubB].sort();
  const h = sodium.crypto_generichash(30, sodium.from_string(`HS-safety-v1|${x}|${y}`));
  let digits = '';
  for (let i = 0; i < 30; i += 5) {
    const chunk = h.slice(i, i + 5).reduce((acc, b) => acc * 256 + b, 0);
    digits += String(chunk % 1e10).padStart(10, '0');
  }
  return digits.match(/.{5}/g)!.join(' ');
}

export function randomId(): string { return crypto.randomUUID(); }

// ---------------------------------------------------------------------------
// Device key cache: the unlocked secret key is kept on this device encrypted under a
// NON-EXTRACTABLE WebCrypto AES-GCM key stored in IndexedDB, so the raw key is never
// written to disk in the clear. Cleared on logout / remote revocation.
// ---------------------------------------------------------------------------
export async function wipeDeviceKeys() { await idbWipe(); }

export async function storeIdentityOnDevice(userId: string, id: Identity) {
  const wrapKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, wrapKey, id.secretKey as BufferSource);
  await idbSet(`id:${userId}`, { wrapKey, iv, enc, pub: b64(id.publicKey) });
}

export async function loadIdentityFromDevice(userId: string, expectedPub: string): Promise<Identity | null> {
  await sodiumReady();
  try {
    const rec = await idbGet<{ wrapKey: CryptoKey; iv: Uint8Array; enc: ArrayBuffer; pub: string }>(`id:${userId}`);
    if (!rec || rec.pub !== expectedPub) return null;
    const sk = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv as BufferSource }, rec.wrapKey, rec.enc));
    return { publicKey: unb64(rec.pub), secretKey: sk };
  } catch { return null; }
}

export const toB64 = b64;
export const fromB64 = unb64;

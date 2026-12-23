// Device-local app lock: optional PIN (Argon2id hash via libsodium) and optional platform
// biometrics (WebAuthn, e.g. Face ID / Touch ID / fingerprint). This is a local screen lock
// on top of the Supabase session — it does not replace server-side authentication.
import sodium from 'libsodium-wrappers-sumo';
import { sodiumReady } from './crypto';

export interface LockSettings { pinHash?: string; pinLength?: 4 | 6; bioCredId?: string; autoLockMin: number; }
const KEY = 'hs.lock';

export function getLockSettings(): LockSettings {
  try { return { autoLockMin: 5, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { autoLockMin: 5 }; }
}
export function saveLockSettings(s: LockSettings) { localStorage.setItem(KEY, JSON.stringify(s)); }
export const lockEnabled = (s = getLockSettings()) => Boolean(s.pinHash || s.bioCredId);

export async function hashPin(pin: string) {
  await sodiumReady();
  return sodium.crypto_pwhash_str(pin, sodium.crypto_pwhash_OPSLIMIT_INTERACTIVE, sodium.crypto_pwhash_MEMLIMIT_INTERACTIVE);
}
export async function verifyPin(pin: string, hash: string) {
  await sodiumReady();
  try { return sodium.crypto_pwhash_str_verify(hash, pin); } catch { return false; }
}

// Simple local brute-force throttle.
export function pinBackoffMs(): number {
  const f = JSON.parse(localStorage.getItem('hs.lock.fails') || '{"n":0,"t":0}');
  if (f.n < 5) return 0;
  return Math.max(0, f.t + Math.min(300000, 2 ** (f.n - 5) * 30000) - Date.now());
}
export function recordPinResult(ok: boolean) {
  if (ok) { localStorage.removeItem('hs.lock.fails'); return; }
  const f = JSON.parse(localStorage.getItem('hs.lock.fails') || '{"n":0,"t":0}');
  localStorage.setItem('hs.lock.fails', JSON.stringify({ n: f.n + 1, t: Date.now() }));
}

export async function biometricsAvailable(): Promise<boolean> {
  try {
    return !!window.PublicKeyCredential && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch { return false; }
}

const b64u = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export async function registerBiometrics(userId: string, username: string): Promise<string> {
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rp: { name: 'Just You & Me', id: location.hostname },
      user: { id: new TextEncoder().encode(userId), name: username, displayName: username },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
      timeout: 60000, attestation: 'none',
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('cancelled');
  return b64u(cred.rawId);
}

export async function verifyBiometrics(credId: string): Promise<boolean> {
  try {
    const a = (await navigator.credentials.get({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: [{ type: 'public-key', id: unb64u(credId) }],
        userVerification: 'required', timeout: 60000, rpId: location.hostname,
      },
    })) as PublicKeyCredential | null;
    const flags = a ? new Uint8Array((a.response as AuthenticatorAssertionResponse).authenticatorData)[32] : 0;
    return !!a && (flags & 0x04) !== 0; // UV flag: user was verified (biometric / device PIN)
  } catch { return false; }
}

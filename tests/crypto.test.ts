// Run: npm run test:crypto
import { boxTo, createIdentity, decryptBytes, encryptBytes, open, safetyNumber, seal, sodiumReady, unboxFrom, unlockIdentity, wrapIdentity } from '../src/lib/crypto';

const assert = (c: unknown, m: string) => { if (!c) { console.error('FAIL', m); process.exit(1); } console.log('PASS', m); };

(async () => {
  await sodiumReady();
  const a = await createIdentity('alice passphrase 123');
  const b = await createIdentity('bob passphrase 456');
  const members = { A: a.record.public_key, B: b.record.public_key };

  const env = seal({ t: 'مرحبا ❤️ hello' }, a.identity, members);
  assert(open<{ t: string }>(env, 'B', b.identity, a.record.public_key).t === 'مرحبا ❤️ hello', 'recipient decrypts (Arabic + emoji)');
  assert(open<{ t: string }>(env, 'A', a.identity, a.record.public_key).t === 'مرحبا ❤️ hello', 'sender decrypts own copy');
  let threw = false; try { open(env, 'B', b.identity, b.record.public_key); } catch { threw = true; }
  assert(threw, 'wrong sender key is rejected (sender authentication)');
  const tampered = { ...env, ciphertext: env.ciphertext.slice(0, -4) + 'AAAA' };
  threw = false; try { open(tampered, 'B', b.identity, a.record.public_key); } catch { threw = true; }
  assert(threw, 'tampered ciphertext is rejected');
  const c = await createIdentity('eve passphrase 789');
  threw = false; try { open(env, 'B', c.identity, a.record.public_key); } catch { threw = true; }
  assert(threw, 'third party cannot decrypt');

  const unlocked = await unlockIdentity(a.record, 'alice passphrase 123');
  assert(Buffer.compare(Buffer.from(unlocked.secretKey), Buffer.from(a.identity.secretKey)) === 0, 'passphrase unlocks identity');
  threw = false; try { await unlockIdentity(a.record, 'wrong'); } catch { threw = true; }
  assert(threw, 'wrong passphrase rejected');
  const rewrapped = wrapIdentity(a.identity.publicKey, a.identity.secretKey, 'new pass 000000');
  assert((await unlockIdentity(rewrapped, 'new pass 000000')).publicKey.length === 32, 'passphrase change re-wrap');

  const data = new TextEncoder().encode('file bytes '.repeat(1000));
  const { cipher, fileKey } = encryptBytes(data);
  assert(Buffer.compare(Buffer.from(decryptBytes(cipher, fileKey)), Buffer.from(data)) === 0, 'file encrypt/decrypt');

  const box = boxTo({ t: 'offer', sdp: 'v=0' }, a.identity, b.record.public_key);
  assert(unboxFrom<{ sdp: string }>(box, b.identity, a.record.public_key).sdp === 'v=0', 'signalling box roundtrip');

  const s1 = safetyNumber(a.record.public_key, b.record.public_key);
  const s2 = safetyNumber(b.record.public_key, a.record.public_key);
  assert(s1 === s2 && /^(\d{5} ){11}\d{5}$/.test(s1), `safety number symmetric (${s1})`);
  console.log('ALL CRYPTO TESTS PASSED');
})();

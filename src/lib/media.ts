import { ALLOWED, LIMITS } from './config';
import { decryptBytes, encryptBytes, randomId, type FileKey } from './crypto';
import { callFunction, supabase } from './supabase';

export type Category = 'image' | 'video' | 'file' | 'audio';

export interface AttMeta {
  path: string; key: FileKey; mime: string; size: number; cat: Category;
  name?: string; w?: number; h?: number; dur?: number; thumb?: string; wave?: number[];
  /** only for not-yet-sent local messages */
  localUrl?: string;
}

export function categorize(f: File): Category {
  if (f.type.startsWith('image/')) return 'image';
  if (f.type.startsWith('video/')) return 'video';
  return 'file';
}

/** Validates type & size before anything is encrypted or uploaded. Returns an error key or null. */
export function validateFile(f: File, cat: Category): 'fileTooLarge' | 'fileTypeNotAllowed' | null {
  const mb = f.size / 1048576;
  if (cat === 'image') { if (!ALLOWED.image.test(f.type)) return 'fileTypeNotAllowed'; if (mb > LIMITS.imageMB) return 'fileTooLarge'; }
  else if (cat === 'video') { if (!ALLOWED.video.test(f.type)) return 'fileTypeNotAllowed'; if (mb > LIMITS.videoMB) return 'fileTooLarge'; }
  else if (cat === 'audio') { if (mb > LIMITS.audioMB) return 'fileTooLarge'; }
  else { if (!ALLOWED.file.test(f.type)) return 'fileTypeNotAllowed'; if (mb > LIMITS.fileMB) return 'fileTooLarge'; }
  if (f.size === 0) return 'fileTypeNotAllowed';
  return null;
}

/** Re-encodes images to JPEG (max dimension) — shrinks size and strips EXIF/GPS metadata. */
export async function compressImage(file: Blob, maxDim = LIMITS.imageMaxDim, quality = 0.82): Promise<{ blob: Blob; w: number; h: number; thumb: string }> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxDim / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  const blob = await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode'))), 'image/jpeg', quality));
  const tc = document.createElement('canvas'); const ts = 24 / Math.max(w, h);
  tc.width = Math.max(1, Math.round(w * ts)); tc.height = Math.max(1, Math.round(h * ts));
  tc.getContext('2d')!.drawImage(bmp, 0, 0, tc.width, tc.height);
  const thumb = tc.toDataURL('image/jpeg', 0.5);
  bmp.close();
  return { blob: file.type === 'image/gif' ? file : blob, w, h, thumb };
}

export async function videoInfo(file: Blob): Promise<{ w: number; h: number; dur: number; thumb?: string }> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    v.preload = 'metadata'; v.muted = true; v.playsInline = true; v.src = url;
    const done = (thumb?: string) => { URL.revokeObjectURL(url); resolve({ w: v.videoWidth, h: v.videoHeight, dur: v.duration || 0, thumb }); };
    v.onloadeddata = () => {
      try {
        const c = document.createElement('canvas'); const s = 160 / Math.max(v.videoWidth || 1, v.videoHeight || 1);
        c.width = Math.max(1, Math.round(v.videoWidth * s)); c.height = Math.max(1, Math.round(v.videoHeight * s));
        c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
        done(c.toDataURL('image/jpeg', 0.6));
      } catch { done(); }
    };
    v.onerror = () => done();
    setTimeout(() => done(), 4000);
  });
}

/** Encrypt and upload to the private vault bucket. Path: <prefix>/<conv>/<me>/<uuid> */
export async function uploadEncrypted(prefix: 'chat' | 'memories', conversationId: string, userId: string, data: Blob, onProgress?: (p: number) => void): Promise<{ path: string; key: FileKey; size: number }> {
  const bytes = new Uint8Array(await data.arrayBuffer());
  const { cipher, fileKey } = encryptBytes(bytes);
  const path = `${prefix}/${conversationId}/${userId}/${randomId()}`;
  onProgress?.(0.1);
  const { error } = await supabase.storage.from('vault').upload(path, new Blob([cipher as BlobPart], { type: 'application/octet-stream' }), {
    contentType: 'application/octet-stream', upsert: false, cacheControl: '0',
  });
  if (error) throw error;
  onProgress?.(1);
  return { path, key: fileKey, size: cipher.byteLength };
}

// Decrypted media lives only in memory (object URLs) — never in persistent caches.
const cache = new Map<string, Promise<string>>();

export function getDecryptedUrl(att: Pick<AttMeta, 'path' | 'key' | 'mime'>): Promise<string> {
  let p = cache.get(att.path);
  if (!p) {
    p = (async () => {
      const { data, error } = await supabase.storage.from('vault').createSignedUrl(att.path, 60);
      if (error || !data) throw error ?? new Error('signed url');
      const r = await fetch(data.signedUrl, { cache: 'no-store' });
      if (!r.ok) throw new Error(String(r.status));
      const plain = decryptBytes(new Uint8Array(await r.arrayBuffer()), att.key);
      return URL.createObjectURL(new Blob([plain as BlobPart], { type: att.mime }));
    })();
    p.catch(() => cache.delete(att.path));
    cache.set(att.path, p);
  }
  return p;
}

/** View-once: fetched through the Edge Function exactly once; caller must revoke the URL. */
export async function openViewOnce(attachmentId: string, meta: AttMeta): Promise<string> {
  const r = await callFunction('open-view-once', { attachmentId });
  if (!r.ok) throw new Error(r.status === 410 ? 'GONE' : 'FAILED');
  const plain = decryptBytes(new Uint8Array(await r.arrayBuffer()), meta.key);
  return URL.createObjectURL(new Blob([plain as BlobPart], { type: meta.mime }));
}

export function clearMediaCache() {
  for (const p of cache.values()) p.then((u) => URL.revokeObjectURL(u)).catch(() => {});
  cache.clear();
}

// Personal (non-shared) images: wallpaper & conversation photo.
const personalCache = new Map<string, Promise<string>>();
export function getPersonalUrl(path: string): Promise<string> {
  let p = personalCache.get(path);
  if (!p) {
    p = (async () => {
      const { data, error } = await supabase.storage.from('personal').download(path);
      if (error || !data) throw error;
      return URL.createObjectURL(data);
    })();
    p.catch(() => personalCache.delete(path));
    personalCache.set(path, p);
  }
  return p;
}
export async function uploadPersonal(userId: string, kind: 'wallpaper' | 'avatar', blob: Blob): Promise<string> {
  const path = `${userId}/${kind}-${randomId()}.jpg`;
  const { error } = await supabase.storage.from('personal').upload(path, blob, { contentType: 'image/jpeg', upsert: false });
  if (error) throw error;
  return path;
}
export async function removePersonal(path?: string | null) {
  if (path) await supabase.storage.from('personal').remove([path]);
}

export function humanSize(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(1)} MB`;
  return `${(n / 1073741824).toFixed(2)} GB`;
}

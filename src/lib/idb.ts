// Minimal IndexedDB key-value store used for device-local secrets/settings (never for messages).
const DB = 'hs-secure';
function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
export async function idbGet<T>(k: string): Promise<T | undefined> {
  const db = await open();
  return new Promise((res, rej) => {
    const r = db.transaction('kv').objectStore('kv').get(k);
    r.onsuccess = () => res(r.result as T); r.onerror = () => rej(r.error);
  });
}
export async function idbSet(k: string, v: unknown) {
  const db = await open();
  return new Promise<void>((res, rej) => {
    const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k);
    t.oncomplete = () => res(); t.onerror = () => rej(t.error);
  });
}
export async function idbDel(k: string) {
  const db = await open();
  return new Promise<void>((res, rej) => {
    const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k);
    t.oncomplete = () => res(); t.onerror = () => rej(t.error);
  });
}
export async function idbWipe() {
  await new Promise<void>((res) => { const r = indexedDB.deleteDatabase(DB); r.onsuccess = r.onerror = r.onblocked = () => res(); });
}

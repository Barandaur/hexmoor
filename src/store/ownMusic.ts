export interface OwnTrack {
  id: string;
  name: string;
  blob: Blob;
}

const DB = 'hexmoor-music';
const STORE = 'tracks';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const r = fn(db.transaction(STORE, mode).objectStore(STORE));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export const listOwnTracks = () => tx<OwnTrack[]>('readonly', (s) => s.getAll() as IDBRequest<OwnTrack[]>);
export const addOwnTrack = (file: File) =>
  tx('readwrite', (s) => s.put({ id: `${Date.now().toString(36)}-${file.name}`, name: file.name.replace(/\.[^.]+$/, ''), blob: file }));
export const removeOwnTrack = (id: string) => tx('readwrite', (s) => s.delete(id));

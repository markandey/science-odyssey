// IndexedDB storage for projects (classes, samples, trained weights).
const DB_NAME = 'science-odyssey';
const STORE = 'projects';
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    const req = fn(store);
    t.oncomplete = () => resolve(req ? req.result : undefined);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export const listProjects = async () =>
  (await tx('readonly', (s) => s.getAll())).sort((a, b) => b.updatedAt - a.updatedAt);
export const getProject = (id) => tx('readonly', (s) => s.get(id));
export const saveProject = (p) => { p.updatedAt = Date.now(); return tx('readwrite', (s) => s.put(p)); };
export const deleteProject = (id) => tx('readwrite', (s) => s.delete(id));

export async function requestPersistence() {
  try { if (navigator.storage?.persist) return await navigator.storage.persist(); } catch (_) { /* ignore */ }
  return false;
}

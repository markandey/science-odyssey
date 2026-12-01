// IndexedDB storage: gesture projects (classes, samples, trained weights) + Cam Lab designs.
const DB_NAME = 'science-odyssey';
const STORE = 'projects';
const CAM_STORE = 'camDesigns';
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(CAM_STORE)) db.createObjectStore(CAM_STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); dbPromise = null; }; // let a newer app version upgrade
        resolve(db);
      };
      req.onblocked = () => console.warn('Database upgrade waiting for another open tab to close');
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(mode, fn, storeName = STORE) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const store = t.objectStore(storeName);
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

export const listCamDesigns = async () =>
  (await tx('readonly', (s) => s.getAll(), CAM_STORE)).sort((a, b) => b.updatedAt - a.updatedAt);
export const getCamDesign = (id) => tx('readonly', (s) => s.get(id), CAM_STORE);
export const saveCamDesign = (d) => { d.updatedAt = Date.now(); return tx('readwrite', (s) => s.put(d), CAM_STORE); };
export const deleteCamDesign = (id) => tx('readwrite', (s) => s.delete(id), CAM_STORE);

export async function requestPersistence() {
  try { if (navigator.storage?.persist) return await navigator.storage.persist(); } catch (_) { /* ignore */ }
  return false;
}

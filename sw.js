// precache-version: 8e592b129aa6
// Science Odyssey service worker.
// The precache manifest is EMBEDDED below (no importScripts). That way a cached
// sw.js can never run with a stale sw-assets.js, which is a common GitHub Pages bug:
// Pages sends Cache-Control: max-age=600, so the HTTP cache may keep old files for 10 minutes.
/* __SO_MANIFEST_START__ */
self.SO_VERSION = "8e592b129aa6";
self.SO_ASSETS = [
 "./",
 "./css/app.css",
 "./icons/apple-touch-icon.png",
 "./icons/icon-192.png",
 "./icons/icon-512.png",
 "./icons/icon-maskable-512.png",
 "./index.html",
 "./js/app.js",
 "./js/camlab-core.js",
 "./js/camlab.js",
 "./js/db.js",
 "./js/export.js",
 "./js/features.js",
 "./js/model.js",
 "./js/vision.js",
 "./manifest.json",
 "./templates/README.md",
 "./templates/main.py",
 "./templates/requirements.txt",
 "./vendor/THIRD_PARTY_NOTICES.md",
 "./vendor/confetti/confetti.browser.js",
 "./vendor/fonts/CabinSketch-Bold.woff2",
 "./vendor/fonts/CabinSketch-Regular.woff2",
 "./vendor/fonts/OFL-CabinSketch.txt",
 "./vendor/fonts/OFL-PatrickHand.txt",
 "./vendor/fonts/PatrickHand-Regular.woff2",
 "./vendor/jszip/jszip.min.js",
 "./vendor/mediapipe/vision_bundle.mjs",
 "./vendor/mediapipe/wasm/vision_wasm_internal.js",
 "./vendor/mediapipe/wasm/vision_wasm_internal.wasm",
 "./vendor/models/hand_landmarker.task",
 "./vendor/models/pose_landmarker_lite.task",
 "./vendor/tfjs/tf.min.js",
 "./version.json"
];
self.SO_HASHES = {
 "./css/app.css": "32c00b62b64669b4",
 "./icons/apple-touch-icon.png": "5d640cd82f2b44e6",
 "./icons/icon-192.png": "fe1e6b280ee4ce45",
 "./icons/icon-512.png": "a66b4dc10617d7a7",
 "./icons/icon-maskable-512.png": "b60e913f775e4550",
 "./index.html": "edf8c39b2473b137",
 "./js/app.js": "032b69029924eb9c",
 "./js/camlab-core.js": "27cd3dc82ef6bb78",
 "./js/camlab.js": "4e432fa6e5affa9e",
 "./js/db.js": "002d2b1e5420b49e",
 "./js/export.js": "5b4d59bc74249a14",
 "./js/features.js": "55b5f2dbd4316f1e",
 "./js/model.js": "9991e66cf327a36c",
 "./js/vision.js": "a9d0b685361c9425",
 "./manifest.json": "f5c506ca695e4e2e",
 "./templates/README.md": "48b7095ec942cb99",
 "./templates/main.py": "15da372768488ab2",
 "./templates/requirements.txt": "8bb2655aab6640ee",
 "./vendor/THIRD_PARTY_NOTICES.md": "c2ecb52fcd528148",
 "./vendor/confetti/confetti.browser.js": "49f4bcbc56e7ceb5",
 "./vendor/fonts/CabinSketch-Bold.woff2": "cd82b731fa9f6cf8",
 "./vendor/fonts/CabinSketch-Regular.woff2": "2eb20c8192d2c1fe",
 "./vendor/fonts/OFL-CabinSketch.txt": "f6fc9fbae062e4ef",
 "./vendor/fonts/OFL-PatrickHand.txt": "377f4f9c19e93522",
 "./vendor/fonts/PatrickHand-Regular.woff2": "a48984db51522242",
 "./vendor/jszip/jszip.min.js": "7f839b2d4688b845",
 "./vendor/mediapipe/vision_bundle.mjs": "fb0c02c296f44ce0",
 "./vendor/mediapipe/wasm/vision_wasm_internal.js": "2aa5fd3fdd3d8208",
 "./vendor/mediapipe/wasm/vision_wasm_internal.wasm": "225bc06c0f51a9cf",
 "./vendor/models/hand_landmarker.task": "fbc2a30080c3c557",
 "./vendor/models/pose_landmarker_lite.task": "59929e1d1ee95287",
 "./vendor/tfjs/tf.min.js": "300dfae273d20b40",
 "./version.json": "011dd5ea58e34551",
 "./": "edf8c39b2473b137"
};
/* __SO_MANIFEST_END__ */

const PREFIX = 'science-odyssey-';
const CACHE = `${PREFIX}${self.SO_VERSION}`;
const HASHES_KEY = './__so_hashes__.json';
const APP_TIMEOUT_MS = 2500;

const isLocal = (url) => url.origin === self.location.origin;
const pathOf = (url) => url.pathname;
const isVendor = (url) => /\/(vendor|models)\//.test(url.pathname);
const isVersionPing = (url) => url.pathname.endsWith('/version.json');
const isNavigate = (req, url) => req.mode === 'navigate' || url.pathname.endsWith('/') || url.pathname.endsWith('/index.html') || url.pathname.endsWith('.html');
// App shell (HTML/JS/CSS/JSON/templates/icons): network-first so online users get a fresh build.
// Large vendor/model files stay cache-first and are reused by content hash.
const isAppShell = (req, url) => isLocal(url) && !isVendor(url) && !/\.(wasm|task)$/.test(url.pathname);

// Files unchanged since the last version are copied from the *Cache Storage* of the
// previous SW (not the HTTP cache), so we don't re-download 30 MB of models.
async function findReusable() {
  const reuse = new Map();
  for (const key of await caches.keys()) {
    if (!key.startsWith(PREFIX) || key === CACHE) continue;
    const old = await caches.open(key);
    const res = await old.match(HASHES_KEY);
    if (!res) continue;
    const oldHashes = await res.json();
    for (const url of self.SO_ASSETS) {
      if (!reuse.has(url) && oldHashes[url] && oldHashes[url] === self.SO_HASHES[url]) reuse.set(url, old);
    }
  }
  return reuse;
}

async function fetchFresh(url) {
  // 'reload' bypasses the HTTP cache (sends Cache-Control: max-age=0) and updates it.
  const res = await fetch(new Request(url, { cache: 'reload' }));
  if (!res.ok) throw new Error(`Failed to precache ${url}: ${res.status}`);
  return res;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    const reuse = await findReusable().catch(() => new Map());
    await Promise.all(self.SO_ASSETS.map(async (url) => {
      const old = reuse.get(url);
      const hit = old && (await old.match(url, { ignoreSearch: true }));
      if (hit) return cache.put(url, hit);
      return cache.put(url, await fetchFresh(url));
    }));
    await cache.put(HASHES_KEY, new Response(JSON.stringify(self.SO_HASHES), { headers: { 'Content-Type': 'application/json' } }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data === 'skipWaiting') self.skipWaiting();
});

async function networkFirst(req, cache, { timeout = APP_TIMEOUT_MS, fallbackToShell = false } = {}) {
  const network = fetch(req, { cache: 'no-store' }).then(async (res) => {
    if (res && res.ok && res.type !== 'opaque') {
      // Store under the path without a cache-busting query so offline lookups work.
      const clean = new URL(req.url);
      if (clean.searchParams.has('_so') || clean.searchParams.has('t') || clean.searchParams.has('v')) {
        const stored = new URL(clean);
        stored.searchParams.delete('_so'); stored.searchParams.delete('t'); stored.searchParams.delete('v');
        await cache.put(stored.pathname + stored.search, res.clone());
      } else {
        await cache.put(req, res.clone());
      }
    }
    return res;
  });
  const raced = Promise.race([
    network,
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeout)),
  ]);
  try {
    const res = await raced;
    if (res && res.ok) return res;
  } catch (_) { /* use cache */ }
  // A late network success should still be cached (network promise keeps running).
  const hit = await cache.match(req, { ignoreSearch: true })
    || (fallbackToShell && (await cache.match('./index.html') || await cache.match('./')));
  if (hit) return hit;
  try { return await network; } catch (e) { throw e; }
}

async function cacheFirst(req, cache) {
  const hit = await cache.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const res = await fetch(req, { cache: 'reload' });
  if (res.ok) await cache.put(req, res.clone());
  return res;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (!isLocal(url)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // version.json is how the page learns a new build exists: always go to the
    // network (no HTTP cache) when online, so max-age=600 cannot hide an update.
    if (isVersionPing(url)) {
      try {
        const res = await fetch(req, { cache: 'no-store' });
        if (res.ok) await cache.put('./version.json', res.clone());
        return res;
      } catch (_) {
        return (await cache.match('./version.json')) || Response.error();
      }
    }
    if (isNavigate(req, url) || isAppShell(req, url)) {
      return networkFirst(req, cache, { fallbackToShell: isNavigate(req, url) });
    }
    return cacheFirst(req, cache);
  })());
});

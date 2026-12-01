// Camera + MediaPipe landmarkers (all files served locally from /vendor).
import { FilesetResolver, HandLandmarker, PoseLandmarker, DrawingUtils } from '../vendor/mediapipe/vision_bundle.mjs';

const WASM_DIR = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
const MODEL_URLS = {
  hand: new URL('../vendor/models/hand_landmarker.task', import.meta.url).href,
  pose: new URL('../vendor/models/pose_landmarker_lite.task', import.meta.url).href,
};
const GPU_TIMEOUT_MS = 20000;
let filesetPromise = null;
const landmarkers = {}; // mode -> Promise<{ lm, delegate }>

const withTimeout = (p, ms, what) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} timed out after ${ms} ms`)), ms)),
]);

function loadFileset() {
  if (!filesetPromise) {
    filesetPromise = FilesetResolver.forVisionTasks(WASM_DIR).catch((e) => { filesetPromise = null; throw e; });
  }
  return filesetPromise;
}

function hasWebGL(kind) {
  try { return !!document.createElement('canvas').getContext(kind); } catch (_) { return false; }
}

export class AIError extends Error {
  constructor(kind, cause) { super(kind); this.kind = kind; this.cause = cause; }
}

async function create(mode, delegate) {
  // Test hook: simulate a GPU that MediaPipe can't use (common on blocklisted/old graphics drivers).
  if (delegate === 'GPU' && window.__SO_FAIL_GPU__) throw new Error('simulated GPU delegate failure');
  const fileset = await loadFileset();
  const baseOptions = { modelAssetPath: MODEL_URLS[mode], delegate };
  const lm = mode === 'pose'
    ? await PoseLandmarker.createFromOptions(fileset, { baseOptions, runningMode: 'VIDEO', numPoses: 1 })
    : await HandLandmarker.createFromOptions(fileset, { baseOptions, runningMode: 'VIDEO', numHands: 1 });
  return { lm, delegate };
}

// Returns { lm, delegate }. Tries the GPU first (fast), falls back to CPU (works everywhere).
// A failed load is NOT cached, so "Try again" really retries.
export function getLandmarker(mode, { forceCPU = false } = {}) {
  if (forceCPU) {
    const prev = landmarkers[mode];
    landmarkers[mode] = (async () => {
      try { (await prev)?.lm?.close?.(); } catch (_) { /* ignore */ }
      return create(mode, 'CPU');
    })();
  }
  if (!landmarkers[mode]) {
    landmarkers[mode] = (async () => {
      // MediaPipe on the web always needs WebGL (even its CPU mode uses it to read video frames).
      if (!hasWebGL('webgl2') && !hasWebGL('webgl')) throw new AIError('nowebgl');
      if (localStorage.getItem('so-ai-delegate') !== 'CPU') {
        try { return await withTimeout(create(mode, 'GPU'), GPU_TIMEOUT_MS, 'GPU landmarker'); } catch (e) {
          console.warn('GPU delegate unavailable, using CPU:', e?.message || e);
        }
      }
      return create(mode, 'CPU');
    })();
  }
  const p = landmarkers[mode];
  p.catch(() => { if (landmarkers[mode] === p) delete landmarkers[mode]; });
  return p;
}

// Start downloading/compiling early (e.g. while the user picks a project) — errors ignored here.
export function preloadLandmarker(mode) { getLandmarker(mode).catch(() => {}); }

export function detect(landmarker, video, ts) {
  const res = landmarker.detectForVideo(video, ts);
  return res.landmarks?.[0] || null; // same field name for hands and pose
}

// ---------- camera ----------
export class CameraError extends Error {
  constructor(kind, cause) { super(kind); this.kind = kind; this.cause = cause; }
}

function classify(e) {
  const n = e?.name || '';
  if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError') return 'denied';
  if (n === 'NotFoundError' || n === 'DevicesNotFoundError' || n === 'OverconstrainedError') return 'nocamera';
  if (n === 'NotReadableError' || n === 'TrackStartError' || n === 'AbortError') return 'busy';
  return 'unknown';
}

function waitForMetadata(video, ms) {
  if (video.readyState >= 1 && video.videoWidth > 0) return Promise.resolve();
  return withTimeout(new Promise((resolve) => {
    const done = () => { if (video.videoWidth > 0) { video.removeEventListener('loadedmetadata', done); video.removeEventListener('resize', done); resolve(); } };
    video.addEventListener('loadedmetadata', done);
    video.addEventListener('resize', done);
  }), ms, 'camera metadata');
}

async function getStream() {
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new CameraError('insecure');
  const attempts = [
    { video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false },
    { video: true, audio: false }, // some webcams reject the size/facing hints
  ];
  let lastErr;
  for (const c of attempts) {
    try { return await navigator.mediaDevices.getUserMedia(c); } catch (e) {
      lastErr = e;
      const kind = classify(e);
      if (kind === 'denied' || kind === 'insecure') break; // retrying won't help
      if (kind === 'busy') await new Promise((r) => setTimeout(r, 500)); // driver may need a moment
    }
  }
  throw new CameraError(classify(lastErr), lastErr);
}

// Resolves once frames are flowing (metadata loaded, size known, playing).
export async function startCamera(video) {
  const stream = await getStream();
  video.muted = true; video.playsInline = true; video.autoplay = true;
  video.setAttribute('playsinline', ''); video.setAttribute('muted', '');
  video.srcObject = stream;
  try {
    await waitForMetadata(video, 10000);
  } catch (e) {
    stopCamera(stream);
    throw new CameraError('nosignal', e);
  }
  try { await video.play(); } catch (e) {
    if (e?.name === 'NotAllowedError') { // autoplay blocked: needs a tap
      const err = new CameraError('needtap', e); err.stream = stream; throw err;
    }
    if (e?.name !== 'AbortError') console.warn('video.play()', e);
  }
  return stream;
}

export function stopCamera(stream) { stream?.getTracks().forEach((t) => t.stop()); }

export function drawLandmarks(canvas, mode, lms, color) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!lms) return;
  const du = new DrawingUtils(ctx);
  const conns = mode === 'pose' ? PoseLandmarker.POSE_CONNECTIONS : HandLandmarker.HAND_CONNECTIONS;
  du.drawConnectors(lms, conns, { color: '#ffffff', lineWidth: 6 });
  du.drawConnectors(lms, conns, { color, lineWidth: 3 });
  du.drawLandmarks(lms, { color: '#ffffff', fillColor: color, radius: mode === 'pose' ? 5 : 4, lineWidth: 2 });
}

// Camera + MediaPipe landmarkers (all files served locally from /vendor).
import { FilesetResolver, HandLandmarker, PoseLandmarker, DrawingUtils } from '../vendor/mediapipe/vision_bundle.mjs';

const WASM_DIR = new URL('../vendor/mediapipe/wasm', import.meta.url).href;
const MODEL_URLS = {
  hand: new URL('../vendor/models/hand_landmarker.task', import.meta.url).href,
  pose: new URL('../vendor/models/pose_landmarker_lite.task', import.meta.url).href,
};
let filesetPromise;
const landmarkers = {};

async function create(mode, delegate) {
  const fileset = await (filesetPromise ??= FilesetResolver.forVisionTasks(WASM_DIR));
  const baseOptions = { modelAssetPath: MODEL_URLS[mode], delegate };
  if (mode === 'pose') {
    return PoseLandmarker.createFromOptions(fileset, { baseOptions, runningMode: 'VIDEO', numPoses: 1 });
  }
  return HandLandmarker.createFromOptions(fileset, { baseOptions, runningMode: 'VIDEO', numHands: 1 });
}

export async function getLandmarker(mode) {
  if (!landmarkers[mode]) {
    landmarkers[mode] = (async () => {
      try { return await create(mode, 'GPU'); } catch (e) {
        console.warn('GPU delegate unavailable, using CPU', e);
        return create(mode, 'CPU');
      }
    })();
  }
  return landmarkers[mode];
}

export function detect(mode, landmarker, video, ts) {
  const res = landmarker.detectForVideo(video, ts);
  return res.landmarks?.[0] || null; // same field name for hands and pose
}

export async function startCamera(video) {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }, audio: false,
  });
  video.srcObject = stream;
  await video.play();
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

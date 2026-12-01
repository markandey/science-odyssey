// Feature extraction shared contract.
// !! Must stay byte-for-byte equivalent (in math) to hand_features()/pose_features()
// !! in templates/main.py. tests/test_parity.py checks this.
//
// Input: MediaPipe normalized landmarks [{x, y, z}, ...] where x is 0..1 of image
// width, y is 0..1 of image height and z uses roughly the same scale as x.
// `aspect` = imageWidth / imageHeight of the frame the landmarks came from.
//
// Steps (both modes):
//  1. Make coordinates square ("isotropic"): X = x*aspect, Y = y, Z = z*aspect.
//  2. Move the origin to an anchor point (hand: wrist #0, pose: middle of hips #23/#24).
//  3. Divide by the largest 2D (X,Y) distance from the anchor, so size/distance from
//     the camera does not matter.
//  4. Flatten to [X0, Y0, Z0, X1, Y1, Z1, ...].

export const MODES = {
  hand: { points: 21, dim: 63, label: 'Hands', emoji: '✋' },
  pose: { points: 33, dim: 99, label: 'Body', emoji: '🕺' },
};

function normalize(landmarks, aspect, cx, cy, cz) {
  const n = landmarks.length;
  let scale = 0;
  const rel = new Array(n * 3);
  for (let i = 0; i < n; i++) {
    const p = landmarks[i];
    const dx = p.x * aspect - cx;
    const dy = p.y - cy;
    const dz = p.z * aspect - cz;
    rel[i * 3] = dx; rel[i * 3 + 1] = dy; rel[i * 3 + 2] = dz;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d > scale) scale = d;
  }
  if (scale < 1e-6) scale = 1;
  for (let i = 0; i < rel.length; i++) rel[i] = rel[i] / scale;
  return rel;
}

export function handFeatures(landmarks, aspect) {
  if (!landmarks || landmarks.length !== 21) return null;
  const w = landmarks[0];
  return normalize(landmarks, aspect, w.x * aspect, w.y, w.z * aspect);
}

export function poseFeatures(landmarks, aspect) {
  if (!landmarks || landmarks.length !== 33) return null;
  const l = landmarks[23], r = landmarks[24];
  const cx = (l.x * aspect + r.x * aspect) / 2;
  const cy = (l.y + r.y) / 2;
  const cz = (l.z * aspect + r.z * aspect) / 2;
  return normalize(landmarks, aspect, cx, cy, cz);
}

export function extractFeatures(mode, landmarks, aspect) {
  return mode === 'pose' ? poseFeatures(landmarks, aspect) : handFeatures(landmarks, aspect);
}

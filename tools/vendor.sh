#!/usr/bin/env bash
# Re-downloads the vendored libraries + MediaPipe models into ./vendor (needs node/npm + curl).
# The app itself never touches a CDN: everything is served from ./vendor and cached by the service worker.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
cd "$TMP" && npm init -y >/dev/null
npm i --no-audit --no-fund @mediapipe/tasks-vision@1.2.3 @tensorflow/tfjs@4.22.0 jszip@3.10.2 canvas-confetti@1.9.4
N="$TMP/node_modules"; V="$ROOT/vendor"
mkdir -p "$V/mediapipe/wasm" "$V/models" "$V/tfjs" "$V/jszip" "$V/confetti"
cp "$N/@mediapipe/tasks-vision/vision_bundle.mjs" "$V/mediapipe/"
cp "$N"/@mediapipe/tasks-vision/wasm/vision_wasm_internal.* "$V/mediapipe/wasm/"
cp "$N/@tensorflow/tfjs/dist/tf.min.js" "$V/tfjs/"
cp "$N/jszip/dist/jszip.min.js" "$V/jszip/"
cp "$N/canvas-confetti/dist/confetti.browser.js" "$V/confetti/"
cd "$V/models"
curl -sSfLO https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/latest/hand_landmarker.task
curl -sSfLO https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task
rm -rf "$TMP"
python3 "$ROOT/tools/build_precache.py"

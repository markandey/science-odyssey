#!/usr/bin/env python3
"""
Science Odyssey - "{{PROJECT_NAME}}" on Raspberry Pi
====================================================
Made with the Science Odyssey AI Gesture Lab on {{CREATED}}.

What it does:
  1. Reads the camera (USB webcam via OpenCV, or Pi Camera with --picamera2).
  2. Finds {{MODE_WORDS}} with MediaPipe (same model as the web app).
  3. Turns the landmarks into the SAME normalized numbers the web app used.
  4. Runs your trained brain (model.json) with plain numpy.
  5. Calls do_something(label, confidence) -> that's where YOUR code goes!

Run:   python3 main.py              (prints what it sees)
       python3 main.py --show       (also opens a preview window)
       python3 main.py --picamera2  (use the Raspberry Pi Camera Module)
       python3 main.py --selftest   (checks the brain matches the web app)
"""
import argparse
import collections
import json
import os
import sys
import time

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))


# ---------------------------------------------------------------------------
# Feature extraction - must match js/features.js in the web app exactly.
# ---------------------------------------------------------------------------
def _normalize(landmarks, aspect, cx, cy, cz):
    rel = []
    scale = 0.0
    for p in landmarks:
        dx = p.x * aspect - cx
        dy = p.y - cy
        dz = p.z * aspect - cz
        rel.extend((dx, dy, dz))
        d = (dx * dx + dy * dy) ** 0.5
        if d > scale:
            scale = d
    if scale < 1e-6:
        scale = 1.0
    return np.array(rel, dtype=np.float64) / scale


def hand_features(landmarks, aspect):
    """landmarks: 21 points with .x .y .z (MediaPipe normalized). aspect = width/height."""
    if landmarks is None or len(landmarks) != 21:
        return None
    w = landmarks[0]
    return _normalize(landmarks, aspect, w.x * aspect, w.y, w.z * aspect)


def pose_features(landmarks, aspect):
    """landmarks: 33 points with .x .y .z (MediaPipe normalized). aspect = width/height."""
    if landmarks is None or len(landmarks) != 33:
        return None
    l, r = landmarks[23], landmarks[24]
    cx = (l.x * aspect + r.x * aspect) / 2
    cy = (l.y + r.y) / 2
    cz = (l.z * aspect + r.z * aspect) / 2
    return _normalize(landmarks, aspect, cx, cy, cz)


# ---------------------------------------------------------------------------
# The brain: a tiny dense neural network, run with numpy only.
# ---------------------------------------------------------------------------
class DenseClassifier:
    def __init__(self, path):
        with open(path) as f:
            spec = json.load(f)
        if spec.get("format") != "science-odyssey-dense-v1":
            raise ValueError("Unknown model format: %r" % spec.get("format"))
        self.mode = spec["mode"]
        self.labels = spec["labels"]
        self.input_dim = spec["input_dim"]
        self.layers = [
            (np.array(l["kernel"], dtype=np.float64), np.array(l["bias"], dtype=np.float64), l["activation"])
            for l in spec["layers"]
        ]

    def predict(self, features):
        x = np.asarray(features, dtype=np.float64).reshape(-1)
        for kernel, bias, act in self.layers:
            x = x @ kernel + bias
            if act == "relu":
                x = np.maximum(x, 0)
            elif act == "softmax":
                e = np.exp(x - np.max(x))
                x = e / e.sum()
            elif act == "sigmoid":
                x = 1 / (1 + np.exp(-x))
            elif act in ("linear", None):
                pass
            else:
                raise ValueError("Unsupported activation: %s" % act)
        return x  # probabilities, same order as self.labels


# ---------------------------------------------------------------------------
# >>>>>>>>>>>>>>>>>>>>>>>>>>  DO SOMETHING HERE  <<<<<<<<<<<<<<<<<<<<<<<<<<<<
# This runs every time the AI becomes confident about a NEW label.
# Ideas: light an LED, move a servo, play a sound, send a message...
# ---------------------------------------------------------------------------
# Example LED on GPIO pin 17 (uncomment these 2 lines + the led lines below):
# from gpiozero import LED
# led = LED(17)

def do_something(label, confidence):
    print(">>> I see: %s  (%d%% sure)" % (label, round(confidence * 100)))
    # {{LABEL_BRANCHES}} (the web app replaces this line with one branch per label)


# ---------------------------------------------------------------------------
# Camera + MediaPipe plumbing (you usually don't need to change this).
# ---------------------------------------------------------------------------
def open_camera(args):
    import cv2

    if args.picamera2:
        from picamera2 import Picamera2  # sudo apt install -y python3-picamera2

        cam = Picamera2()
        cam.configure(cam.create_preview_configuration(main={"format": "RGB888", "size": (args.width, args.height)}))
        cam.start()

        def read():
            # Picamera2 "RGB888" arrays are BGR ordered, like OpenCV.
            return cam.capture_array()

        return read, cam.stop

    cap = cv2.VideoCapture(args.camera)
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, args.width)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, args.height)
    if not cap.isOpened():
        sys.exit("Could not open camera %s. Try --camera 1 or --picamera2" % args.camera)

    def read():
        ok, frame = cap.read()
        return frame if ok else None

    return read, cap.release


def make_landmarker(mode):
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions, vision

    if mode == "pose":
        opts = vision.PoseLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=os.path.join(HERE, "pose_landmarker_lite.task")),
            running_mode=vision.RunningMode.VIDEO,
            num_poses=1,
        )
        lm = vision.PoseLandmarker.create_from_options(opts)
        get = lambda res: res.pose_landmarks[0] if res.pose_landmarks else None
    else:
        opts = vision.HandLandmarkerOptions(
            base_options=BaseOptions(model_asset_path=os.path.join(HERE, "hand_landmarker.task")),
            running_mode=vision.RunningMode.VIDEO,
            num_hands=1,
        )
        lm = vision.HandLandmarker.create_from_options(opts)
        get = lambda res: res.hand_landmarks[0] if res.hand_landmarks else None
    return mp, lm, get


def run(args):
    import cv2

    brain = DenseClassifier(os.path.join(HERE, "model.json"))
    extract = pose_features if brain.mode == "pose" else hand_features
    mp, landmarker, get_landmarks = make_landmarker(brain.mode)
    read, close = open_camera(args)
    history = collections.deque(maxlen=args.smooth)
    current = None
    t0 = time.monotonic()
    last_ts = -1
    print("Ready! Labels: %s  (Ctrl+C to stop)" % ", ".join(brain.labels))
    try:
        while True:
            frame = read()
            if frame is None:
                continue
            h, w = frame.shape[:2]
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            ts = int((time.monotonic() - t0) * 1000)
            if ts <= last_ts:
                ts = last_ts + 1
            last_ts = ts
            result = landmarker.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb), ts)
            landmarks = get_landmarks(result)
            text = "nothing seen"
            if landmarks is not None:
                history.append(brain.predict(extract(landmarks, w / h)))
                probs = np.mean(history, axis=0)
                best = int(np.argmax(probs))
                label, conf = brain.labels[best], float(probs[best])
                text = "%s %d%%" % (label, round(conf * 100))
                if conf >= args.threshold and label != current:
                    current = label
                    do_something(label, conf)
            else:
                history.clear()
            if args.show:
                view = cv2.flip(frame, 1)
                cv2.putText(view, text, (10, 40), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (0, 200, 255), 3)
                cv2.imshow("Science Odyssey", view)
                if cv2.waitKey(1) & 0xFF in (27, ord("q")):
                    break
    except KeyboardInterrupt:
        pass
    finally:
        close()
        if args.show:
            cv2.destroyAllWindows()


def selftest():
    """Checks numpy forward pass == the web app's prediction (saved in selftest.json)."""
    brain = DenseClassifier(os.path.join(HERE, "model.json"))
    with open(os.path.join(HERE, "selftest.json")) as f:
        cases = json.load(f)["cases"]
    worst = 0.0
    for case in cases:
        got = brain.predict(case["features"])
        worst = max(worst, float(np.max(np.abs(got - np.array(case["probs"])))))
    ok = worst < 1e-4
    print("Self-test %s: %d cases, max difference %.2e" % ("PASSED" if ok else "FAILED", len(cases), worst))
    return ok


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--camera", type=int, default=0, help="OpenCV camera index (default 0)")
    ap.add_argument("--picamera2", action="store_true", help="use the Raspberry Pi Camera Module")
    ap.add_argument("--width", type=int, default=640)
    ap.add_argument("--height", type=int, default=480)
    ap.add_argument("--threshold", type=float, default=0.8, help="how sure before acting (0-1)")
    ap.add_argument("--smooth", type=int, default=5, help="average over this many frames")
    ap.add_argument("--show", action="store_true", help="show a preview window (needs a desktop)")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest:
        sys.exit(0 if selftest() else 1)
    run(a)

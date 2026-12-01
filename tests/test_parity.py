#!/usr/bin/env python3
"""Python <-> JavaScript parity tests. Run after tests/e2e_test.py (uses tests/artifacts/).

  python3 tests/test_parity.py

1. Feature normalization: templates/main.py == js/features.js on 50 random landmark sets.
2. Classifier: numpy forward pass (main.py) == TF.js predictions on the same vectors.
3. Exported Pi kit: files present, template filled in, `main.py --selftest` passes.
4. (If mediapipe is installed) Python MediaPipe on the same camera frame gives features
   close to the browser's and the exported model predicts the same label.
"""
import importlib.util
import argparse
import json
import os
import subprocess
import sys
import tempfile
import zipfile
from types import SimpleNamespace

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ART = os.path.join(ROOT, "tests", "artifacts")
FIX = os.path.join(ROOT, "tests", "fixtures")


def load_module(path, name="so_main"):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def check(cond, msg):
    print(("  PASS " if cond else "  FAIL ") + msg)
    if not cond:
        raise SystemExit("FAILED: " + msg)


def pts(lms):
    return [SimpleNamespace(**p) for p in lms]


def main():
    fx = json.load(open(os.path.join(ART, "parity_fixtures.json")))
    tpl = load_module(os.path.join(ROOT, "templates", "main.py"), "tpl_main")

    print("== 1. Feature normalization parity ==")
    for mode, fn in (("hand", tpl.hand_features), ("pose", tpl.pose_features)):
        worst = 0.0
        for case, js in zip(fx["inputs"][mode], fx["features"][mode]):
            py = fn(pts(case["landmarks"]), case["aspect"])
            worst = max(worst, float(np.max(np.abs(py - np.array(js)))))
        check(worst < 1e-12, "%s features identical (max diff %.1e over %d cases)" % (mode, worst, len(fx["inputs"][mode])))

    print("== 2. Classifier forward-pass parity ==")
    with tempfile.TemporaryDirectory() as td:
        mpath = os.path.join(td, "model.json")
        json.dump(fx["weights"], open(mpath, "w"))
        brain = tpl.DenseClassifier(mpath)
        worst, agree = 0.0, 0
        for f, js in zip(fx["features"]["hand"], fx["hand_predictions"]):
            py = brain.predict(f)
            worst = max(worst, float(np.max(np.abs(py - np.array(js)))))
            agree += int(np.argmax(py) == int(np.argmax(js)))
        n = len(fx["hand_predictions"])
        check(worst < 1e-5, "numpy probs match TF.js (max diff %.1e)" % worst)
        check(agree == n, "same predicted label on %d/%d vectors" % (agree, n))

    print("== 3. Exported Raspberry Pi kit ==")
    zpath = os.path.join(ART, "pi-kit.zip")
    with tempfile.TemporaryDirectory() as td:
        zipfile.ZipFile(zpath).extractall(td)
        (kit,) = [os.path.join(td, d) for d in os.listdir(td)]
        names = set(os.listdir(kit))
        need = {"main.py", "model.json", "labels.json", "README.md", "requirements.txt", "selftest.json", "hand_landmarker.task"}
        check(need <= names, "zip contains %s" % sorted(names))
        src = open(os.path.join(kit, "main.py")).read()
        check("{{" not in src and "{{" not in open(os.path.join(kit, "README.md")).read(), "templates fully filled in")
        check("DO SOMETHING HERE" in src and 'label == "Thumbs up"' in src, "main.py has DO SOMETHING HERE + per-label branches")
        compile(src, "main.py", "exec")
        r = subprocess.run([sys.executable, "main.py", "--selftest"], cwd=kit, capture_output=True, text=True)
        print("     " + r.stdout.strip())
        check(r.returncode == 0, "python3 main.py --selftest passes (numpy-only)")
        kit_main = load_module(os.path.join(kit, "main.py"), "kit_main")
        labels = json.load(open(os.path.join(kit, "labels.json")))

        print("== 4. Python MediaPipe vs browser on the same camera frame ==")
        try:
            import cv2
            import mediapipe as mp
            from mediapipe.tasks.python import BaseOptions, vision
        except ImportError:
            print("  SKIP mediapipe/opencv not installed")
            return
        for mode in ("hand", "pose"):
            live = os.path.join(ART, "%s_live_features.json" % mode)
            if not os.path.exists(live):
                continue
            js = np.array(json.load(open(live))["features"])
            img = cv2.cvtColor(cv2.imread(os.path.join(FIX, "%s_frame.png" % mode)), cv2.COLOR_BGR2RGB)
            h, w = img.shape[:2]
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=img)
            if mode == "hand":
                lm = vision.HandLandmarker.create_from_options(vision.HandLandmarkerOptions(
                    base_options=BaseOptions(model_asset_path=os.path.join(kit, "hand_landmarker.task")), num_hands=1))
                res = lm.detect(image).hand_landmarks
                lm.close()
                feats = kit_main.hand_features(res[0], w / h) if res else None
            else:
                lm = vision.PoseLandmarker.create_from_options(vision.PoseLandmarkerOptions(
                    base_options=BaseOptions(model_asset_path=os.path.join(ROOT, "vendor", "models", "pose_landmarker_lite.task"))))
                res = lm.detect(image).pose_landmarks
                lm.close()
                feats = kit_main.pose_features(res[0], w / h) if res else None
            check(feats is not None, "Python MediaPipe detects the %s" % mode)
            xy = np.abs(feats - js).reshape(-1, 3)[:, :2]
            print("     %s: mean |dx,dy| = %.3f, max = %.3f (normalized units)" % (mode, xy.mean(), xy.max()))
            check(xy.mean() < (0.05 if mode == "hand" else 0.1), "%s features from Python match the browser's closely" % mode)
            if mode == "hand":
                probs = kit_main.DenseClassifier(os.path.join(kit, "model.json")).predict(feats)
                check(labels[int(np.argmax(probs))] == "Thumbs up",
                      "Pi code predicts 'Thumbs up' on the frame (%d%%)" % round(100 * probs.max()))

        print("== 5. main.py camera loop (VIDEO mode) with a simulated camera ==")
        frame = cv2.imread(os.path.join(FIX, "hand_frame.png"))
        calls = []

        def fake_open_camera(args):
            n = {"i": 0}

            def read():
                n["i"] += 1
                if n["i"] > 15:
                    raise KeyboardInterrupt
                return frame.copy()

            return read, lambda: None

        kit_main.open_camera = fake_open_camera
        kit_main.do_something = lambda label, conf: calls.append((label, conf))
        args = argparse.Namespace(camera=0, picamera2=False, width=640, height=480,
                                  threshold=0.8, smooth=5, show=False, selftest=False)
        kit_main.run(args)
        check(calls and calls[0][0] == "Thumbs up", "run() loop calls do_something('Thumbs up') (%s)" % calls)


if __name__ == "__main__":
    main()
    print("ALL PARITY CHECKS PASSED")

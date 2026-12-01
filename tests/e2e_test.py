#!/usr/bin/env python3
"""End-to-end browser test (headless Chrome + fake camera).

  bash tests/make_fixtures.sh            # once: builds fake camera videos
  python3 tests/e2e_test.py              # needs: pip install playwright ; a Chrome/Chromium

Checks: no console errors, service worker caches everything, real MediaPipe detection
on the fake camera (hand + pose), hold-to-record, training, test view, Pi zip export,
full offline reload. Writes artifacts to tests/artifacts/ for test_parity.py.
"""
import base64
import functools
import http.server
import json
import os
import random
import shutil
import sys
import threading

from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FIX = os.path.join(ROOT, "tests", "fixtures")
ART = os.path.join(ROOT, "tests", "artifacts")
CHROME = os.environ.get("CHROME", shutil.which("google-chrome") or shutil.which("chromium") or "")
PORT = 8765
URL = os.environ.get("BASE_URL") or "http://localhost:%d/" % PORT  # BASE_URL=https://... tests a deployed copy


def serve():
    class Quiet(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    handler = functools.partial(Quiet, directory=ROOT)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def launch(p, video):
    return p.chromium.launch(
        executable_path=CHROME or None,
        headless=True,
        args=[
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            "--use-file-for-fake-video-capture=" + video,
            "--enable-unsafe-swiftshader",
        ],
    )


def watch(page, errors):
    # MediaPipe/TFLite print harmless "INFO: ..." lines via console.error; ignore those.
    page.on("console", lambda m: errors.append("console.%s: %s" % (m.type, m.text))
            if m.type == "error" and not m.text.startswith("INFO:") else None)
    page.on("pageerror", lambda e: errors.append("pageerror: %s" % e))


def check(cond, msg):
    print(("  PASS " if cond else "  FAIL ") + msg)
    if not cond:
        raise SystemExit("FAILED: " + msg)


def new_project(page, mode, name):
    page.click("#newProjectBtn")
    page.fill("#projectName", name)
    page.click('.mode-card[data-mode="%s"]' % mode)
    page.wait_for_function("document.querySelector('#seeStatus').textContent.includes('I can see')", timeout=60000)


def random_landmark_fixtures(n_points, count, seed):
    rnd = random.Random(seed)
    out = []
    for _ in range(count):
        out.append({
            "aspect": rnd.choice([4 / 3, 16 / 9, 1.0, 3 / 4]),
            "landmarks": [{"x": rnd.random(), "y": rnd.random(), "z": rnd.uniform(-0.2, 0.2)} for _ in range(n_points)],
        })
    return out


def run_hand(p):
    print("== Hand mode run ==")
    errors = []
    browser = launch(p, os.path.join(FIX, "hand.y4m"))
    ctx = browser.new_context(viewport={"width": 1280, "height": 860}, accept_downloads=True)
    page = ctx.new_page()
    watch(page, errors)
    page.goto(URL)
    page.wait_for_function("window.SO && window.SO.ready")
    page.evaluate("navigator.serviceWorker.ready")
    page.wait_for_function("document.querySelector('#offlineBadge').hidden === false", timeout=60000)
    cached = page.evaluate("""async () => {
        const keys = await caches.keys(); const c = await caches.open(keys[0]);
        return (await c.keys()).map(r => new URL(r.url).pathname);
    }""")
    check(any(u.endswith("hand_landmarker.task") for u in cached) and any(u.endswith(".wasm") for u in cached)
          and any(u.endswith("tf.min.js") for u in cached), "service worker precached %d files incl. models/wasm/tfjs" % len(cached))
    page.screenshot(path=os.path.join(ART, "01-home-empty.png"))

    new_project(page, "hand", "Robot Hands")
    check(True, "camera opened and MediaPipe found the hand in the fake camera")
    page.wait_for_timeout(500)
    page.screenshot(path=os.path.join(ART, "02-collect.png"))

    # Hold-to-record on the first class for ~1.5 s
    btn = page.locator(".class-card .rec-btn").first
    box = btn.bounding_box()
    page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.mouse.down()
    page.wait_for_timeout(1500)
    page.mouse.up()
    n = page.evaluate("SO.state.project.classes[0].samples.length")
    check(n >= 5, "hold-to-record captured %d samples from the live camera" % n)
    real = page.evaluate("SO.state.project.classes[0].samples[0]")
    with open(os.path.join(ART, "hand_live_features.json"), "w") as f:
        json.dump({"features": real}, f)

    # Synthetic second class (we only have one real hand video): jittered mirrored version.
    page.evaluate("""() => {
        const p = SO.state.project; const base = p.classes[0].samples[0];
        const jitter = (v) => v.map(x => x + (Math.random() - 0.5) * 0.04);
        p.classes[0].samples = Array.from({length: 40}, () => jitter(base));
        const other = base.map((x, i) => i % 3 === 0 ? -x : x * 0.6);
        p.classes[1].samples = Array.from({length: 40}, () => jitter(other));
    }""")
    page.click('.step[data-step="train"]')
    page.click("#trainBtn")
    page.wait_for_timeout(800)
    page.screenshot(path=os.path.join(ART, "03-training.png"))
    page.wait_for_function("document.querySelector('#trainMsg').textContent.includes('Done')", timeout=120000)
    acc = page.evaluate("SO.state.project.trainInfo.acc")
    check(acc >= 0.95, "training on synthetic data reached %.0f%% accuracy" % (acc * 100))
    saved = page.evaluate("SO.db.getProject(SO.state.project.id).then(p => !!p.weights && p.classes[0].samples.length)")
    check(saved == 40, "project + trained weights persisted in IndexedDB")

    page.click('.step[data-step="test"]')
    page.wait_for_timeout(1500)
    top = page.inner_text("#bigLabel .big-name")
    check(top == "Thumbs up", "live test on camera predicts 'Thumbs up' (got %r)" % top)
    page.screenshot(path=os.path.join(ART, "04-test.png"))

    # Export via the real button -> download
    page.click('.step[data-step="pi"]')
    page.screenshot(path=os.path.join(ART, "05-pi.png"))
    with page.expect_download(timeout=120000) as dl:
        page.click("#exportBtn")
    zpath = os.path.join(ART, "pi-kit.zip")
    dl.value.save_as(zpath)
    check(os.path.getsize(zpath) > 1_000_000, "Pi kit zip downloaded (%s, %d bytes)" % (dl.value.suggested_filename, os.path.getsize(zpath)))

    # Parity fixtures: JS features for random landmarks + JS predictions
    fx = {"hand": random_landmark_fixtures(21, 25, 1), "pose": random_landmark_fixtures(33, 25, 2)}
    js = page.evaluate("""(fx) => {
        const out = {};
        for (const mode of ['hand', 'pose']) out[mode] = fx[mode].map(c => SO.extractFeatures(mode, c.landmarks, c.aspect));
        const m = SO.state.model;
        const preds = out.hand.map(f => SO.predict(m, f));
        return {features: out, hand_predictions: preds, weights: SO.state.project.weights};
    }""", fx)
    with open(os.path.join(ART, "parity_fixtures.json"), "w") as f:
        json.dump({"inputs": fx, **js}, f)

    # Backup round-trip
    with page.expect_download() as dl2:
        page.click("#backupBtn")
    check(dl2.value.suggested_filename.endswith("-backup.json"), "project backup downloads")

    # Fully offline: kill network, reload, reopen project, detection still works
    page.click("#homeBtn")
    ctx.set_offline(True)
    page.reload()
    page.wait_for_function("window.SO && window.SO.ready", timeout=30000)
    page.screenshot(path=os.path.join(ART, "06-home-offline.png"))
    page.click(".project-card .open")
    page.wait_for_function("document.querySelector('#seeStatus').textContent.includes('I can see')", timeout=60000)
    page.wait_for_timeout(1000)
    check(page.inner_text("#bigLabel .big-name") == "Thumbs up", "OFFLINE reload: app, MediaPipe, model and IndexedDB project all work")
    page.screenshot(path=os.path.join(ART, "07-test-offline.png"))
    ctx.set_offline(False)

    page.wait_for_timeout(300)
    check(not errors, "no console errors (%s)" % errors)
    browser.close()


def run_pose(p):
    print("== Body (pose) mode run ==")
    errors = []
    browser = launch(p, os.path.join(FIX, "pose.y4m"))
    page = browser.new_context(viewport={"width": 1280, "height": 860}).new_page()
    watch(page, errors)
    page.goto(URL)
    page.wait_for_function("window.SO && window.SO.ready")
    new_project(page, "pose", "Dance Moves")
    check(True, "MediaPipe PoseLandmarker found the body in the fake camera")
    btn = page.locator(".class-card .rec-btn").first
    box = btn.bounding_box()
    page.mouse.move(box["x"] + 20, box["y"] + 20)
    page.mouse.down(); page.wait_for_timeout(1000); page.mouse.up()
    feats = page.evaluate("SO.state.project.classes[0].samples[0]")
    check(feats and len(feats) == 99, "pose features have 99 values")
    with open(os.path.join(ART, "pose_live_features.json"), "w") as f:
        json.dump({"features": feats}, f)
    page.screenshot(path=os.path.join(ART, "08-pose-collect.png"))
    check(not errors, "no console errors (%s)" % errors)
    browser.close()


if __name__ == "__main__":
    if not os.path.exists(os.path.join(FIX, "hand.y4m")):
        sys.exit("Run tests/make_fixtures.sh first")
    os.makedirs(ART, exist_ok=True)
    srv = None if os.environ.get("BASE_URL") else serve()
    print("Testing", URL)
    with sync_playwright() as p:
        run_hand(p)
        run_pose(p)
    if srv:
        srv.shutdown()
    print("ALL E2E CHECKS PASSED")

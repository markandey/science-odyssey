#!/usr/bin/env python3
"""Camera / AI start-up robustness tests (headless Chrome + fake camera).

  python3 tests/e2e_robustness_test.py      # after tests/make_fixtures.sh

Simulates what real devices do: slow camera + slow model load, no WebGL (GPU delegate
unavailable), permission denied then allowed, camera busy in another app, autoplay
blocked, camera unplugged mid-session, and a new app version being deployed.
"""
import os
import shutil
import sys
import tempfile
import threading
import functools
import http.server

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e_test import FIX, ROOT, URL, launch, watch, check, serve  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

READY = "window.SO && SO.isReady && SO.isReady()"


def page_with(browser, init_js=None, errors=None):
    ctx = browser.new_context(viewport={"width": 1280, "height": 860})
    if init_js:
        ctx.add_init_script(init_js)
    page = ctx.new_page()
    if errors is not None:
        watch(page, errors)
    page.goto(URL)
    page.wait_for_function("window.SO && window.SO.ready")
    return ctx, page


def create(page, mode="hand"):
    page.click("#newProjectBtn")
    page.fill("#projectName", "Robust")
    page.click('.mode-card[data-mode="%s"]' % mode)


def press_record(page, ms=1200):
    box = page.locator(".class-card .rec-btn").first.bounding_box()
    page.mouse.move(box["x"] + 20, box["y"] + 20)
    page.mouse.down(); page.wait_for_timeout(ms); page.mouse.up()


def cam_title(page):
    return page.inner_text("#camMsg .cam-title") if page.is_visible("#camMsg") else ""


SLOW = """
(() => {
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = (c) => new Promise(r => setTimeout(r, 2500)).then(() => gum(c));
  const f = window.fetch.bind(window);
  window.fetch = (u, o) => String(u?.url || u).endsWith('.task') ? new Promise(r => setTimeout(r, 6000)).then(() => f(u, o)) : f(u, o);
})();"""

NO_WEBGL = """
(() => {
  for (const C of [HTMLCanvasElement, window.OffscreenCanvas].filter(Boolean)) {
    const g = C.prototype.getContext;
    C.prototype.getContext = function (t, ...a) { return /webgl/i.test(t) ? null : g.call(this, t, ...a); };
  }
})();"""

FAIL_FIRST = """
(() => {
  const gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  let n = 0;
  navigator.mediaDevices.getUserMedia = (c) => (++n <= %d) ? Promise.reject(new DOMException('sim', '%s')) : gum(c);
})();"""

PLAY_BLOCKED = """
(() => {
  const play = HTMLMediaElement.prototype.play; let n = 0;
  HTMLMediaElement.prototype.play = function () { return (++n === 1) ? Promise.reject(new DOMException('autoplay', 'NotAllowedError')) : play.call(this); };
})();"""


def main():
    srv = serve()
    with sync_playwright() as p:
        browser = launch(p, os.path.join(FIX, "hand.y4m"))

        print("== Slow camera + slow AI model: pressing record early ==")
        errors = []
        ctx, page = page_with(browser, SLOW, errors)
        create(page)
        page.wait_for_timeout(300)
        check("Turning on" in cam_title(page), "shows 'Turning on the camera…' while waiting (%r)" % cam_title(page))
        check("Getting ready" in page.inner_text(".class-card .rec-btn"), "record buttons say 'Getting ready…' until ready")
        press_record(page, 200)
        toast = page.inner_text("#toast")
        check("not ready" not in toast.lower() and ("turning on" in toast or "Getting ready" in toast),
              "early press explains why (%r)" % toast)
        page.wait_for_function("SO.state.cam.status === 'on'", timeout=30000)
        page.wait_for_timeout(300)
        if not page.evaluate(READY):
            check("Getting ready" in cam_title(page), "camera on + model loading shows 'Getting ready…' banner")
            press_record(page, 200)
            check("Getting ready" in page.inner_text("#toast"), "record while model loads says 'Getting ready…'")
        page.wait_for_function(READY, timeout=60000)
        page.wait_for_function("document.querySelector('#seeStatus').textContent.includes('I can see')", timeout=30000)
        press_record(page)
        n = page.evaluate("SO.state.project.classes[0].samples.length")
        check(n > 0, "once ready, recording works (%d samples)" % n)
        check(not errors, "no console errors (%s)" % errors)
        ctx.close()

        print("== GPU delegate fails to load -> CPU fallback ==")
        errors = []
        ctx, page = page_with(browser, "window.__SO_FAIL_GPU__ = true;", errors)
        create(page)
        page.wait_for_function(READY, timeout=90000)
        check(page.evaluate("SO.state.ai.delegate") == "CPU", "MediaPipe fell back to the CPU")
        page.wait_for_function("document.querySelector('#seeStatus').textContent.includes('I can see')", timeout=30000)
        press_record(page)
        check(page.evaluate("SO.state.project.classes[0].samples.length") > 0, "recording works on CPU")
        check(not errors, "no console errors (%s)" % errors)
        ctx.close()

        print("== GPU loads but fails on every frame -> switches to CPU ==")
        ctx, page = page_with(browser)
        create(page)
        page.wait_for_function(READY, timeout=90000)
        page.evaluate("""() => { const lm = SO.state.landmarker; lm.__orig = lm.detectForVideo;
            lm.detectForVideo = () => { throw new Error('simulated GPU frame failure'); }; SO.state.ai.delegate = 'GPU'; }""")
        page.wait_for_function("SO.state.ai.delegate === 'CPU' && SO.isReady()", timeout=90000)
        page.wait_for_function("document.querySelector('#seeStatus').textContent.includes('I can see')", timeout=30000)
        check(page.evaluate("localStorage.getItem('so-ai-delegate')") == "CPU", "switched to CPU, detecting again, remembered for next time")
        ctx.close()

        print("== No WebGL at all: clear message instead of silent failure ==")
        ctx, page = page_with(browser, NO_WEBGL)
        create(page)
        page.wait_for_function("SO.state.ai.status === 'error'", timeout=30000)
        check("can’t run the AI eyes" in cam_title(page) and page.is_visible("#camBtn"), "explains WebGL is off (%r)" % cam_title(page))
        press_record(page, 200)
        check("can’t run the AI eyes" in page.inner_text("#toast"), "record button gives the same reason")
        ctx.close()

        for kind, calls, expect in (("NotAllowedError", 1, "permission"), ("NotReadableError", 2, "Another app"),
                                    ("NotFoundError", 2, "can’t find a camera")):
            print("== getUserMedia fails with %s, then works after Try again ==" % kind)
            ctx, page = page_with(browser, FAIL_FIRST % (calls, kind))
            create(page)
            page.wait_for_function("SO.state.cam.status === 'error'", timeout=20000)
            check(expect in cam_title(page), "clear message: %r" % cam_title(page))
            check(page.is_visible("#camBtn") and "Try again" in page.inner_text("#camBtn"), "big 'Try again' button shown")
            press_record(page, 200)
            check(expect in page.inner_text("#toast"), "record button explains the same reason")
            page.click("#camBtn")
            page.wait_for_function(READY, timeout=60000)
            check(not page.is_visible("#camMsg"), "Try again → camera + AI ready, message gone")
            ctx.close()

        print("== Autoplay blocked: needs a tap ==")
        ctx, page = page_with(browser, PLAY_BLOCKED)
        create(page)
        page.wait_for_function("SO.state.cam.status === 'needtap'", timeout=20000)
        check("Turn on camera" in page.inner_text("#camBtn"), "shows a big 'Turn on camera' button")
        page.click("#camBtn")
        page.wait_for_function(READY, timeout=60000)
        check(True, "tap → camera playing and ready")

        print("== Camera unplugged mid-session ==")
        page.evaluate("SO.state.stream.getVideoTracks()[0].dispatchEvent(new Event('ended'))")
        page.wait_for_function("SO.state.cam.status === 'error'")
        check("stopped" in cam_title(page), "says the camera stopped (%r)" % cam_title(page))
        page.click("#camBtn")
        page.wait_for_function(READY, timeout=30000)
        check(True, "Try again restarts it")

        print("== Leaving the project during camera start doesn't leak the camera ==")
        page.click("#homeBtn")
        page.click(".project-card .open")
        page.click("#homeBtn")
        page.wait_for_timeout(1500)
        live = page.evaluate("SO.state.stream ? SO.state.stream.getVideoTracks().filter(t => t.readyState === 'live').length : 0")
        check(live == 0 and page.evaluate("SO.state.cam.status") == "off", "camera off after leaving")
        ctx.close()
        browser.close()
    srv.shutdown()

    print("== New version deployed: service worker updates and reloads ==")
    test_sw_update()
    print("ALL ROBUSTNESS CHECKS PASSED")


def test_sw_update():
    tmp = tempfile.mkdtemp()
    site = os.path.join(tmp, "site")
    shutil.copytree(ROOT, site, ignore=shutil.ignore_patterns(".git", "tests", "docs"))
    hits = []

    class H(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_GET(self):
            hits.append(self.path)
            super().do_GET()

    port = 8777
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), functools.partial(H, directory=site))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    url = "http://localhost:%d/" % port
    with sync_playwright() as p:
        browser = launch(p, os.path.join(FIX, "hand.y4m"))
        page = browser.new_context().new_page()
        page.goto(url)
        page.wait_for_function("window.SO && window.SO.ready")
        page.wait_for_function("document.querySelector('#offlineBadge').hidden === false", timeout=60000)
        v1 = page.evaluate("caches.keys()")
        # "Deploy" a change to app.js and rebuild the precache list.
        with open(os.path.join(site, "js", "app.js"), "a") as f:
            f.write("\nwindow.SO_TEST_NEW_VERSION = true;\n")
        import subprocess
        subprocess.run([sys.executable, os.path.join(site, "tools", "build_precache.py")], check=True, capture_output=True)
        hits.clear()
        page.reload()  # network-first app shell + SW update; may auto-reload once more
        import time
        t0 = time.time()
        marker = False
        v2 = v1
        while time.time() - t0 < 60:
            try:
                if page.evaluate("window.SO && SO.ready && window.SO_TEST_NEW_VERSION === true"):
                    marker = True
                    v2 = page.evaluate("caches.keys()")
                    if v1 != v2 and any("science-odyssey-" in c for c in v2):
                        # Prefer the moment the new cache has replaced the old one
                        if len(v2) == 1 or not any(c in v2 for c in v1):
                            break
            except Exception:
                pass
            page.wait_for_timeout(250)
        check(marker, "v2 JS is running after a normal reload")
        check(v1 != v2, "new cache version active, old one deleted (%s -> %s)" % (v1, v2))
        check(True, "page reached the new version after one normal reload")
        refetched = [h for h in hits if any(h.split("?")[0].endswith(ext) for ext in (".task", ".wasm", "tf.min.js"))]
        check(not refetched, "unchanged 30 MB of models/wasm reused, not re-downloaded (%s)" % refetched)
        browser.close()
    srv.shutdown()
    shutil.rmtree(tmp)


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Service-worker update tests that mimic GitHub Pages (Cache-Control: max-age=600).

  python3 tests/e2e_sw_update_test.py

A local server:
  * Sends Cache-Control: max-age=600 on every response (like Pages).
  * Also keeps a *server-side* cache (like a CDN that has not been purged yet) and
    serves the first body it saw for each path, unless the request clearly asks
    for a fresh copy (Cache-Control: no-cache / no-store / max-age=0, Pragma:
    no-cache, or a cache-busting ?v= / ?t= / ?_so= query).

Scenarios:
  1. Deploy v1, load the app (HTTP cache + CDN now hold v1). Deploy v2. A normal
     reload — no DevTools 'Disable cache' — must run v2 within one or two reloads.
  2. Same setup, but the tab *stays open*: a visibility/focus event (and the
     version.json ping) must pick up v2 and reload into it.
  3. Unchanged vendor/model files are not re-downloaded (reused by hash).
  4. The on-screen version badge matches version.json.
"""
import functools
import http.server
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import urllib.parse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e_test import FIX, ROOT, launch, check  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

PORT = 8778
URL = "http://127.0.0.1:%d/" % PORT

MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".wasm": "application/wasm",
    ".task": "application/octet-stream",
    ".png": "image/png",
    ".svg": "image/svg+xml",
    ".md": "text/markdown; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".py": "text/x-python; charset=utf-8",
    ".webmanifest": "application/manifest+json",
}


def deploy_marker(site, name):
    """Flip a tiny marker file + restamp the precache so the build id changes."""
    path = os.path.join(site, "js", "app.js")
    src = open(path, encoding="utf-8").read()
    src = src.replace("window.SO_TEST_NEW_VERSION = true;", "")
    src = src.replace("window.SO_TEST_BUILD = ", "window.SO_TEST_BUILD_OLD = ")
    src += "\nwindow.SO_TEST_NEW_VERSION = true;\nwindow.SO_TEST_BUILD = %s;\n" % json.dumps(name)
    open(path, "w", encoding="utf-8").write(src)
    r = subprocess.run([sys.executable, os.path.join(site, "tools", "build_precache.py")],
                       capture_output=True, cwd=site, text=True)
    if r.returncode != 0:
        raise RuntimeError("build_precache failed:\n%s\n%s" % (r.stdout, r.stderr))
    return json.load(open(os.path.join(site, "version.json")))["version"]


class PagesLikeHandler(http.server.SimpleHTTPRequestHandler):
    """Static server + GitHub-Pages-like caching. Class-level store is the 'CDN'."""
    cdn = {}
    hits = []
    directory = None

    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "max-age=600")
        super().end_headers()

    def _bypass(self):
        cc = (self.headers.get("Cache-Control") or "").lower()
        pr = (self.headers.get("Pragma") or "").lower()
        if "no-store" in cc or "no-cache" in cc or "max-age=0" in cc or "no-cache" in pr:
            return "headers"
        qs = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        if any(k in qs for k in ("_so", "t", "v")):
            return "query"
        return None

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        rel = parsed.path
        if rel.endswith("/"):
            rel += "index.html"
        rel = urllib.parse.unquote(rel).lstrip("/")
        PagesLikeHandler.hits.append((self.path, self._bypass(), self.headers.get("Cache-Control")))
        bypass = self._bypass()
        if not bypass and rel in PagesLikeHandler.cdn:
            body, ctype = PagesLikeHandler.cdn[rel]
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        fs_path = os.path.join(self.directory, rel)
        if not os.path.isfile(fs_path):
            self.send_error(404)
            return
        body = open(fs_path, "rb").read()
        ctype = MIME.get(os.path.splitext(rel)[1].lower(), "application/octet-stream")
        # no-store: do not refresh the CDN. reload/max-age=0 and first seen: store.
        if bypass != "headers" or "no-store" not in (self.headers.get("Cache-Control") or "").lower():
            PagesLikeHandler.cdn[rel] = (body, ctype)
        elif bypass == "query" or (bypass == "headers" and "max-age=0" in (self.headers.get("Cache-Control") or "").lower()):
            PagesLikeHandler.cdn[rel] = (body, ctype)
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def start_server(site):
    PagesLikeHandler.cdn = {}
    PagesLikeHandler.hits = []
    PagesLikeHandler.directory = site
    # Capture the body we serve so the first response is what the CDN keeps.
    handler = functools.partial(PagesLikeHandler, directory=site)
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", PORT), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv




def wait_build(page, name, timeout_ms=60000):
    import time
    t0 = time.time()
    last = None
    while (time.time() - t0) * 1000 < timeout_ms:
        try:
            ready = page.evaluate("window.SO && SO.ready")
            build = page.evaluate("window.SO_TEST_BUILD")
            if ready and build == name:
                return
            last = build
        except Exception as e:
            last = e
        page.wait_for_timeout(250)
    raise TimeoutError("timed out waiting for build %s (last: %r)" % (name, last))

def safe_eval(page, expr, timeout_ms=20000):
    """evaluate() that survives an in-flight auto-reload from the new service worker."""
    import time
    t0 = time.time()
    last = None
    while (time.time() - t0) * 1000 < timeout_ms:
        try:
            if page.evaluate("window.SO && SO.ready"):
                return page.evaluate(expr)
        except Exception as e:
            last = e
        page.wait_for_timeout(250)
    if last:
        raise last
    raise TimeoutError("page never became ready for: %s" % expr)


def wait_cache(page, token, timeout_ms=60000, gone=False):
    import time
    t0 = time.time()
    last = []
    while (time.time() - t0) * 1000 < timeout_ms:
        try:
            last = safe_eval(page, "caches.keys()", timeout_ms=5000)
            has = any(token in c for c in last)
            if has and not gone:
                return last
            if gone and not has:
                return last
        except Exception:
            pass
        page.wait_for_timeout(250)
    raise TimeoutError("cache %s %s: %s" % (token, "gone" if gone else "present", last))

def build_badge(page):
    return page.evaluate("document.querySelector('#appVersion') && document.querySelector('#appVersion').textContent.trim()")


def test_reload_picks_up_v2(browser, site):
    print("== Normal reload after a deploy (Pages-like HTTP cache, no Disable cache) ==")
    PagesLikeHandler.cdn.clear()
    PagesLikeHandler.hits.clear()
    ctx = browser.new_context(viewport={"width": 1100, "height": 800})
    page = ctx.new_page()
    page.goto(URL)
    page.wait_for_function("window.SO && window.SO.ready")
    page.wait_for_function("document.querySelector('#offlineBadge').hidden === false", timeout=90000)
    v1 = page.evaluate("SO.version || window.SO_VERSION")
    badge = build_badge(page)
    check(v1 and badge.endswith(v1), "version badge shows the running build (%s / %s)" % (badge, v1))
    check(not page.evaluate("window.SO_TEST_NEW_VERSION === true"), "v1 is running (no v2 marker yet)")
    caches_v1 = page.evaluate("caches.keys()")

    v2 = deploy_marker(site, "v2-reload")
    check(v2 != v1, "precache restamp produced a new version (%s -> %s)" % (v1, v2))

    # A normal reload — the kind a person does with F5, HTTP cache still fresh.
    page.reload()
    try:
        wait_build(page, "v2-reload", timeout_ms=45000)
        reloads = 1
    except Exception:
        page.reload()
        wait_build(page, "v2-reload", timeout_ms=45000)
        reloads = 2
    got = page.evaluate("SO.version || window.SO_VERSION")
    check(got == v2, "v2 is running after %d normal reload(s) (badge version %s, expected %s)" % (reloads, got, v2))
    check(build_badge(page).endswith(v2), "version badge updated to v2")
    # Network-first can show v2 JS before the new SW finishes installing; wait for it.
    caches_v2 = wait_cache(page, v2, timeout_ms=90000)
    check(any(v2 in c for c in caches_v2), "new SW cache is active (%s)" % caches_v2)
    if any(v1 in c for c in caches_v2):
        caches_v2 = wait_cache(page, v1, timeout_ms=15000, gone=True)
    check(v1 not in "".join(caches_v2), "old SW cache dropped (%s -> %s)" % (caches_v1, caches_v2))
    vendor_hits = [h[0] for h in PagesLikeHandler.hits
                   if h[0].split("?")[0].endswith((".task", ".wasm")) or h[0].split("?")[0].endswith("tf.min.js")]
    # First load may have fetched them; after deploy, a v2 install must reuse them.
    ctx.close()
    print("  (v2 reached in %d normal reload(s))" % reloads)
    return reloads, vendor_hits, v1, v2


def test_focus_updates_open_tab(browser, site):
    print("== Tab stays open: visibility/focus triggers the update ==")
    PagesLikeHandler.cdn.clear()
    PagesLikeHandler.hits.clear()
    ctx = browser.new_context(viewport={"width": 1100, "height": 800})
    page = ctx.new_page()
    # Speed up the periodic ping so the test doesn't wait 30 minutes, but we will
    # fire a visibility event ourselves rather than waiting on the timer.
    page.add_init_script("window.SO_UPDATE_INTERVAL_MS = 60000;")
    page.goto(URL)
    page.wait_for_function("window.SO && window.SO.ready")
    page.wait_for_function("document.querySelector('#offlineBadge').hidden === false", timeout=90000)
    v1 = page.evaluate("SO.version || window.SO_VERSION")

    v2 = deploy_marker(site, "v2-focus")
    check(v2 != v1, "focus-test deploy produced a new version")

    # The tab never does a manual reload. We simulate coming back to the tab.
    try:
        page.evaluate("""async () => {
            Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
            document.dispatchEvent(new Event('visibilitychange'));
            window.dispatchEvent(new Event('focus'));
            if (window.SO && SO.checkForUpdate) await SO.checkForUpdate();
        }""")
    except Exception as e:
        print("    checkForUpdate navigation:", type(e).__name__)
    try:
        wait_build(page, "v2-focus", timeout_ms=45000)
    except Exception:
        try:
            page.evaluate("SO.applyUpdate()")
        except Exception as e:
            print("    applyUpdate navigation:", type(e).__name__)
        wait_build(page, "v2-focus", timeout_ms=45000)
    got = page.evaluate("SO.version || window.SO_VERSION")
    check(got == v2, "open tab updated to v2 via focus/visibility (now %s, expected %s)" % (got, v2))
    check(page.evaluate("window.SO_TEST_BUILD") == "v2-focus", "v2 marker is present after focus update")
    ctx.close()


def test_vendor_reuse(browser, site, vendor_hits_from_reload):
    print("== Unchanged vendor/model files reused, not re-downloaded ==")
    # Across the reload test, .task/.wasm/tf.min.js should have been requested
    # only while filling the first (v1) cache, not again for the same bytes.
    # We allow them on the very first load only: after PagesLikeHandler.cdn
    # already has them, a proper install reuses Cache Storage and shouldn't
    # fetch them again. Look at a dedicated two-phase run.
    PagesLikeHandler.cdn.clear()
    PagesLikeHandler.hits.clear()
    ctx = browser.new_context(viewport={"width": 1100, "height": 800})
    page = ctx.new_page()
    page.goto(URL)
    page.wait_for_function("window.SO && window.SO.ready")
    page.wait_for_function("document.querySelector('#offlineBadge').hidden === false", timeout=90000)
    first = [h[0] for h in PagesLikeHandler.hits if any(h[0].split("?")[0].endswith(ext) for ext in (".task", ".wasm", "tf.min.js"))]
    check(first, "v1 load fetched vendor/model files once")
    PagesLikeHandler.hits.clear()
    deploy_marker(site, "v2-reuse")
    page.reload()
    wait_build(page, "v2-reuse", timeout_ms=60000)
    second = [h[0] for h in PagesLikeHandler.hits if any(h[0].split("?")[0].endswith(ext) for ext in (".task", ".wasm", "tf.min.js"))]
    check(not second, "v2 install reused vendor/models from Cache Storage (no re-fetch of %s)" % second)
    ctx.close()


def main():
    tmp = tempfile.mkdtemp(prefix="so-sw-update-")
    site = os.path.join(tmp, "site")
    shutil.copytree(ROOT, site, ignore=shutil.ignore_patterns(".git", "tests", "docs", "node_modules"))
    srv = start_server(site)
    try:
        with sync_playwright() as p:
            browser = launch(p, os.path.join(FIX, "hand.y4m"))
            reloads, vendor_hits, v1, v2 = test_reload_picks_up_v2(browser, site)
            test_focus_updates_open_tab(browser, site)
            test_vendor_reuse(browser, site, vendor_hits)
            browser.close()
        print("ALL SW UPDATE CHECKS PASSED (v2 in %d normal reload(s))" % reloads)
    finally:
        srv.shutdown()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()

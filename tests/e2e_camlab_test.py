#!/usr/bin/env python3
"""Cam Lab end-to-end test (headless Chrome).

  python3 tests/e2e_camlab_test.py          # BASE_URL=https://... to test a deployed copy

Opens Cam Lab, checks the combined hand+servo scene (strings reach the followers, blue SG90),
turns the servo by dragging (horn, shaft, slider), redraws both cams with real
pointer drags until Rock/Scissors/Paper all pass, checks hints/solution button, free-draw,
save + reload from IndexedDB, printable SVG + servo code downloads, and offline use.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e_test import ART, FIX, URL, launch, watch, check, serve  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

POINT_JS = """([sid, i, r]) => {
  const svg = document.querySelector(`.cam-editor[data-s="${sid}"] svg`);
  const c = svg.querySelector(`.cp[data-i="${i}"]`).getBoundingClientRect();
  const lab = SO.camlab.lab, n = lab.design.cams[sid].length;
  const a = (i * 360 / n + lab.theta) * Math.PI / 180;
  const p = svg.createSVGPoint(); p.x = r * Math.cos(a); p.y = -r * Math.sin(a);
  const q = p.matrixTransform(svg.getScreenCTM());
  return [c.x + c.width / 2, c.y + c.height / 2, q.x, q.y];
}"""


def drag(page, x0, y0, x1, y1, steps=8):
    page.mouse.move(x0, y0)
    page.mouse.down()
    page.mouse.move(x1, y1, steps=steps)
    page.mouse.up()


def statuses(page):
    return page.eval_on_selector_all("#labTargets .target", "els => els.map(e => e.classList.contains('ok'))")


def main():
    srv = None if os.environ.get("BASE_URL") else serve()
    os.makedirs(ART, exist_ok=True)
    errors = []
    with sync_playwright() as p:
        browser = launch(p, os.path.join(FIX, "hand.y4m"))
        ctx = browser.new_context(viewport={"width": 1280, "height": 1000}, accept_downloads=True)
        page = ctx.new_page()
        watch(page, errors)
        page.on("dialog", lambda d: d.accept("Rocky the robot") if d.type == "prompt" else d.accept())
        page.goto(URL)
        page.wait_for_function("window.SO && SO.ready")
        page.wait_for_function("document.querySelector('#offlineBadge').hidden === false", timeout=90000)

        print("== Open Cam Lab ==")
        page.click("#camLabBtn")
        page.wait_for_function("SO.camlab.lab.ready")
        page.evaluate("SO.camlab.setDesign(SO.camlab.core.startDesign(12).cams); SO.camlab.setAngle(0)")
        page.wait_for_timeout(300)
        check(statuses(page) == [False, False, False], "starts with round cams: all three targets fail")
        scene = page.locator("#sceneSvg")
        check(scene.count() == 1, "combined hand + servo scene is a single SVG")
        body = page.locator("#sceneSvg").text_content()
        check("SERVO" in body and "SG90" in body, "servo is labelled SERVO SG90")
        fill = page.evaluate("""() => [...document.querySelectorAll('#servoBlue stop')].map(s => (s.getAttribute('stop-color')||'').toLowerCase())""")
        check(any(('#1d6fd6' in c or '#0b4aaa' in c or '#4da3ff' in c) for c in fill),
              "servo fill is blue (%r)" % fill)
        # Strings are continuous: the run for each string includes the follower ring.
        connected = page.evaluate(r"""() => {
          const ok = {};
          for (const id of ['A', 'B']) {
            const run = document.querySelector('#sceneSvg .string-run.string-' + id);
            const rings = [...document.querySelectorAll('#sceneSvg .follower-' + id + ' circle')];
            const d = run.getAttribute('d');
            const nums = d.trim().split(/[MLQZ\s,]+/).filter(Boolean).map(Number);
            const x = nums[nums.length - 2], y = nums[nums.length - 1];
            const ringEl = rings[rings.length - 1];
            const cx = +ringEl.getAttribute('cx'), cy = +ringEl.getAttribute('cy');
            ok[id] = { end: [x, y], ring: [cx, cy], dist: Math.hypot(x - cx, y - cy) };
          }
          return ok;
        }""")
        for sid, info in connected.items():
            check(info["dist"] < 1.5, "string %s ends on its follower (dist %.2f, end %s ring %s)" % (sid, info["dist"], info["end"], info["ring"]))
        page.locator("#sceneSvg").screenshot(path=os.path.join(ART, "lab-scene-0deg.png"))
        page.screenshot(path=os.path.join(ART, "lab-01-start.png"), full_page=True)

        print("== Turn the servo by dragging ==")
        h = page.locator("#sceneSvg .dial-handle").bounding_box()
        c = page.locator("#dialCenter").bounding_box()
        cx = c["x"] + c["width"] / 2
        cy = c["y"] + c["height"] / 2
        drag(page, h["x"] + h["width"] / 2, h["y"] + h["height"] / 2, cx + 3, cy - 80)
        page.wait_for_timeout(500)
        th = page.evaluate("SO.camlab.lab.theta")
        check(th == 90, "dragging the servo horn up snaps to 90° (got %s)" % th)
        check("current" in page.get_attribute('#labTargets .target[data-angle="90"]', "class"), "Scissors card is highlighted at 90°")
        page.locator("#sceneSvg").screenshot(path=os.path.join(ART, "lab-scene-90deg-round.png"))
        # Drag the shaft itself, well clear of the horn (midway between the two cams).
        sx, sy = page.evaluate("""() => {
          const svg = document.querySelector('#sceneSvg');
          const a = document.querySelector('#sceneSvg .cam-disc[data-cam="A"] circle');
          const b = document.querySelector('#sceneSvg .cam-disc[data-cam="B"] circle');
          const p = svg.createSVGPoint();
          p.x = (+a.getAttribute('cx') + +b.getAttribute('cx')) / 2;
          p.y = +a.getAttribute('cy');
          const q = p.matrixTransform(svg.getScreenCTM());
          return [q.x, q.y];
        }""")
        drag(page, sx, sy, sx + 70, sy)  # +42°
        page.wait_for_timeout(400)
        th = page.evaluate("SO.camlab.lab.theta")
        check(125 <= th <= 140, "dragging the shaft turns the motor freely between snaps (got %.0f°)" % th)
        page.fill("#angleSlider", "176")
        page.dispatch_event("#angleSlider", "change")
        page.wait_for_timeout(500)
        check(page.evaluate("SO.camlab.lab.theta") == 180, "slider near 180° snaps to 180°")
        page.click('[data-snap="0"]')
        page.wait_for_timeout(800)
        check(page.evaluate("SO.camlab.lab.theta") == 0, "0° button animates back to 0°")

        print("== Hints ==")
        page.click("#labHintBtn")
        check(page.is_visible("#labHint") and "follower" in page.inner_text("#labHint"), "hint 1 shown")
        page.click("#labHintBtn")
        check(page.is_visible("#labSolution"), "'Show me a solution' appears after a couple of hints")

        print("== Redraw both cams with the mouse ==")
        sol = page.evaluate("SO.camlab.core.solutionDesign(12).cams")
        for sid, radii in sol.items():
            page.locator('.cam-editor[data-s="%s"] svg' % sid).scroll_into_view_if_needed()
            page.wait_for_timeout(200)
            for i, r in enumerate(radii):
                cur = page.evaluate("SO.camlab.lab.design.cams[%r][%d]" % (sid, i))
                if abs(cur - r) < 0.5:
                    continue
                x0, y0, x1, y1 = page.evaluate(POINT_JS, [sid, i, r])
                drag(page, x0, y0, x1, y1)
        page.wait_for_timeout(400)
        got = page.evaluate("SO.camlab.lab.design.cams")
        err = max(abs(a - b) for sid in sol for a, b in zip(got[sid], sol[sid]))
        check(err < 1.5, "dragged dots match the planned shape (max error %.2f mm)" % err)
        check(statuses(page) == [True, True, True], "✊ Rock, ✌️ Scissors and 🖐️ Paper all show ✅")
        check(page.is_visible("#labWin"), "celebration banner shown")
        page.locator("#sceneSvg").screenshot(path=os.path.join(ART, "lab-scene-0deg-solved.png"))
        page.screenshot(path=os.path.join(ART, "lab-02-solved-0deg.png"), full_page=True)
        for a, name in ((90, "scissors"), (180, "paper")):
            page.click('[data-snap="%d"]' % a)
            page.wait_for_timeout(900)
            page.locator("#sceneSvg").screenshot(path=os.path.join(ART, "lab-scene-%ddeg-solved.png" % a))
            page.screenshot(path=os.path.join(ART, "lab-03-solved-%s.png" % name), full_page=True)
        ro = page.inner_text("#handReadout")
        check("String A: slack" in ro and "String B: slack" in ro, "at 180° both strings are slack (%s)" % ro.replace("\n", " "))

        print("== Free draw mode ==")
        page.click('[data-lab-mode="draw"]')
        before = page.evaluate("JSON.stringify(SO.camlab.lab.design.cams.B)")
        page.locator('.cam-editor[data-s="B"] svg').scroll_into_view_if_needed()
        e = page.locator('.cam-editor[data-s="B"] svg').bounding_box()
        drag(page, e["x"] + e["width"] * 0.2, e["y"] + e["height"] * 0.75, e["x"] + e["width"] * 0.8, e["y"] + e["height"] * 0.8, steps=12)
        check(page.evaluate("JSON.stringify(SO.camlab.lab.design.cams.B)") != before, "free drawing changes the cam shape")
        page.evaluate("SO.camlab.setDesign(%s)" % __import__("json").dumps(got))  # put the solved design back
        page.click('[data-lab-mode="points"]')

        print("== Save, reload, exports ==")
        page.click("#labSave")
        page.wait_for_timeout(500)
        opts = page.eval_on_selector_all("#labDesigns option", "o => o.map(x => x.textContent)")
        check(any("Rocky the robot" in o for o in opts), "saved design appears in My designs (%s)" % opts)
        page.wait_for_timeout(600)
        page.reload()
        page.wait_for_function("window.SO && SO.ready")
        page.click("#camLabBtn")
        page.wait_for_function("SO.camlab.lab.ready")
        page.wait_for_timeout(300)
        check(statuses(page) == [True, True, True], "after reload the design is restored from IndexedDB and still passes")
        with page.expect_download() as dl:
            page.click("#labPrint")
        path = os.path.join(ART, "robot-hand-cams-print-me.svg")
        dl.value.save_as(path)
        svg = open(path).read()
        check('width="210mm"' in svg and svg.count("<polygon") == 2 and "UP at 0°" in svg, "printable real-size SVG with both cams + shaft holes")
        with page.expect_download() as dl:
            page.click("#labServo")
        spath = os.path.join(ART, "rps_servo.py")
        dl.value.save_as(spath)
        code = open(spath).read()
        compile(code, "rps_servo.py", "exec")
        check("AngularServo" in code and '"rock": 0' in code and '"paper": 180' in code, "servo code downloads and is valid Python")

        print("== Offline ==")
        page.click("#homeBtn")
        ctx.set_offline(True)
        page.reload()
        page.wait_for_function("window.SO && SO.ready", timeout=30000)
        page.click("#camLabBtn")
        page.wait_for_function("SO.camlab.lab.ready")
        page.wait_for_timeout(300)
        check(statuses(page) == [True, True, True], "Cam Lab works offline")
        ctx.set_offline(False)
        page.click("#labPlay")
        page.wait_for_timeout(1500)
        page.screenshot(path=os.path.join(ART, "lab-04-play.png"), full_page=True)
        check(not errors, "no console errors (%s)" % errors)
        browser.close()
    if srv:
        srv.shutdown()
    print("ALL CAM LAB CHECKS PASSED")


if __name__ == "__main__":
    main()

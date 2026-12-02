#!/usr/bin/env python3
"""Cam Lab end-to-end test (headless Chrome).

  python3 tests/e2e_camlab_test.py          # BASE_URL=https://... to test a deployed copy

Opens Cam Lab, checks the combined hand+servo scene (strings reach the followers, blue SG90),
turns the servo with the slider (and by dragging the shaft), reshapes both cams by
dragging the in-scene dots until Rock/Scissors/Paper all pass, checks hints/solution, free-draw,
save + reload from IndexedDB, printable SVG + servo code downloads, and offline use.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e_test import ART, FIX, URL, launch, watch, check, serve  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

POINT_JS = """([sid, i, r]) => {
  const svg = document.querySelector('#sceneSvg');
  const c = svg.querySelector(`.cp[data-cam="${sid}"][data-i="${i}"]`).getBoundingClientRect();
  const cam = svg.querySelector(`.cam-disc[data-cam="${sid}"]`);
  const cx = +cam.dataset.cx, cy = +cam.dataset.cy;
  const scale = SO.camlab.CAM_SCALE;
  const lab = SO.camlab.lab, n = lab.design.cams[sid].length;
  const a = (i * 360 / n + lab.theta) * Math.PI / 180;
  const p = svg.createSVGPoint();
  p.x = cx + r * scale * Math.cos(a);
  p.y = cy - r * scale * Math.sin(a);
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
        ctx = browser.new_context(viewport={"width": 1400, "height": 1100}, accept_downloads=True)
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
        check(page.locator(".cam-editor, #camEditors").count() == 0, "bottom Cam A / Cam B editor panels are gone")
        check(page.locator("#labToolbar").count() == 1, "compact toolbar is next to the scene")
        check(page.locator("#labRoundA").count() == 1 and page.locator("#labRoundB").count() == 1, "Round Cam A / Cam B tools are in the toolbar")
        check(page.locator("#sceneSvg .cp").count() == 24, "12 shaping dots sit on each cam in the scene")
        sizes = page.evaluate("""() => {
          const cam = document.querySelector('#sceneSvg .cam-disc[data-cam="A"] polygon').getBBox();
          const servo = document.querySelector('#servoCase').getBBox();
          return { camW: cam.width, servoW: servo.width };
        }""")
        check(sizes["camW"] >= 140 and sizes["servoW"] <= 100,
              "cams are much bigger than the small servo (cam %.0f vs servo %.0f)" % (sizes["camW"], sizes["servoW"]))
        check(page.locator("#sceneSvg .dial-handle, #sceneSvg .horn-drag, #dialCenter").count() == 0,
              "white servo horn dial (and 0/90/180 horn markers) is gone")
        lead = (page.inner_text(".scene-lead") + " " + (body or "")).lower()
        check("servo horn" not in lead and "dial" not in lead, "instructions no longer mention the servo horn")
        turn = page.inner_text(".servo-turn")
        check("Turn the servo" in turn and "0°" in turn and "90°" in turn and "180°" in turn
              and "✊" in turn and "✌️" in turn and "🖐️" in turn,
              "slider has a kid-friendly Turn the servo label with 0/90/180 marks (%r)" % turn.replace("\n", " "))
        check(page.inner_text("#sliderAngle").strip() == "0°" and page.inner_text("#labAngle").strip() == "0°",
              "current angle is shown on the slider and in the header badge")
        check(page.locator("#sceneSvg .cam-up-mark").count() == 2, "both cams have a rotating 0° UP mark")
        check(page.locator("#sceneSvg .servo-wheel").count() == 1, "servo output wheel is drawn")
        page.locator("#sceneSvg").screenshot(path=os.path.join(ART, "lab-scene-0deg.png"))
        page.locator(".lab-scene-card").screenshot(path=os.path.join(ART, "lab-scene-card-0deg.png"))
        page.screenshot(path=os.path.join(ART, "lab-01-start.png"), full_page=True)

        print("== Turn the servo with the slider (and by dragging the shaft) ==")
        mark0 = page.evaluate("""() => {
          const m = document.querySelector('#sceneSvg .cam-up-mark[data-cam="A"]');
          return { x1:+m.getAttribute('x1'), y1:+m.getAttribute('y1'), x2:+m.getAttribute('x2'), y2:+m.getAttribute('y2') };
        }""")
        page.fill("#angleSlider", "45")
        page.dispatch_event("#angleSlider", "input")
        page.wait_for_timeout(300)
        th = page.evaluate("SO.camlab.lab.theta")
        check(abs(th - 45) < 1, "slider sets the shaft to 45° (got %s)" % th)
        check(page.inner_text("#sliderAngle").strip() == "45°", "slider angle readout follows the bar")
        mark45 = page.evaluate("""() => {
          const m = document.querySelector('#sceneSvg .cam-up-mark[data-cam="A"]');
          return { x2:+m.getAttribute('x2'), y2:+m.getAttribute('y2') };
        }""")
        # At 0° the UP mark points up (same x, smaller y). At 45° it has rotated CCW (x2 left of center).
        check(abs(mark0["x2"] - mark0["x1"]) < 2 and mark0["y2"] < mark0["y1"],
              "at 0° the cam UP mark points up (%s)" % mark0)
        check(mark45["x2"] < mark0["x1"] - 8 and mark45["y2"] < mark0["y1"],
              "at 45° the cam texture/UP mark has visibly rotated CCW (%s -> %s)" % (mark0, mark45))
        page.locator("#sceneSvg").screenshot(path=os.path.join(ART, "lab-scene-45deg.png"))
        page.locator(".lab-scene-card").screenshot(path=os.path.join(ART, "lab-scene-card-45deg.png"))
        page.fill("#angleSlider", "90")
        page.dispatch_event("#angleSlider", "input")
        page.dispatch_event("#angleSlider", "change")
        page.wait_for_timeout(300)
        th = page.evaluate("SO.camlab.lab.theta")
        check(th == 90, "slider at 90° (got %s)" % th)
        check("current" in page.get_attribute('#labTargets .target[data-angle="90"]', "class"), "Scissors card is highlighted at 90°")
        page.locator("#sceneSvg").screenshot(path=os.path.join(ART, "lab-scene-90deg-round.png"))
        # Drag the shaft midway between the two cams.
        sx, sy = page.evaluate("""() => {
          const svg = document.querySelector('#sceneSvg');
          const a = document.querySelector('#sceneSvg .cam-up-mark[data-cam="A"]');
          const b = document.querySelector('#sceneSvg .cam-up-mark[data-cam="B"]');
          const p = svg.createSVGPoint();
          p.x = (+a.getAttribute('x1') + +b.getAttribute('x1')) / 2;
          p.y = +a.getAttribute('y1');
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
        page.locator("#sceneSvg").screenshot(path=os.path.join(ART, "lab-scene-180deg-round.png"))
        page.click('[data-snap="0"]')
        page.wait_for_timeout(800)
        check(page.evaluate("SO.camlab.lab.theta") == 0, "0° button animates back to 0°")

        print("== Hints ==")
        page.click("#labHintBtn")
        check(page.is_visible("#labHint") and "follower" in page.inner_text("#labHint"), "hint 1 shown")
        page.click("#labHintBtn")
        check(page.is_visible("#labSolution"), "'Show me a solution' appears after a couple of hints")

        print("== Reshape both cams with the in-scene dots ==")
        page.click('[data-lab-mode="points"]')
        sol = page.evaluate("SO.camlab.core.solutionDesign(12).cams")
        mid_shot = False
        page.locator("#sceneSvg").scroll_into_view_if_needed()
        for sid, radii in sol.items():
            for i, r in enumerate(radii):
                cur = page.evaluate("SO.camlab.lab.design.cams[%r][%d]" % (sid, i))
                if abs(cur - r) < 0.5:
                    continue
                x0, y0, x1, y1 = page.evaluate(POINT_JS, [sid, i, r])
                if not mid_shot:
                    page.mouse.move(x0, y0)
                    page.mouse.down()
                    page.mouse.move((x0 + x1) / 2, (y0 + y1) / 2, steps=6)
                    page.wait_for_timeout(120)
                    page.locator("#sceneSvg").screenshot(path=os.path.join(ART, "lab-scene-mid-drag.png"))
                    page.mouse.up()
                    mid_shot = True
                    x0, y0, x1, y1 = page.evaluate(POINT_JS, [sid, i, r])
                drag(page, x0, y0, x1, y1)
        page.wait_for_timeout(400)
        check(mid_shot, "captured a mid-drag screenshot while reshaping a cam")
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

        print("== Free draw on a cam in the scene ==")
        page.click('[data-lab-mode="points"]')  # Shape mode: dragging the cam face free-draws
        before = page.evaluate("JSON.stringify(SO.camlab.lab.design.cams.B)")
        box = page.evaluate("""() => {
          const svg = document.querySelector('#sceneSvg');
          const cam = svg.querySelector('.cam-disc[data-cam="B"] polygon');
          const b = cam.getBoundingClientRect();
          return { x: b.x, y: b.y, w: b.width, h: b.height };
        }""")
        # Stay on the lower half of cam B so we don't grab the follower or a top dot first.
        drag(page, box["x"] + box["w"] * 0.25, box["y"] + box["h"] * 0.7, box["x"] + box["w"] * 0.8, box["y"] + box["h"] * 0.75, steps=12)
        check(page.evaluate("JSON.stringify(SO.camlab.lab.design.cams.B)") != before, "free drawing on the cam in the scene changes its shape")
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
        # A reload on #/lab restores Cam Lab; the home "Open Cam Lab" button is then hidden.
        if page.evaluate("document.querySelector('#screen-camlab').hidden"):
            page.click("#navLab")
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

# 🚀 Science Odyssey · AI Gesture Lab

**Teach a computer your hand signs and dance moves — right in the browser, fully offline — then run your trained AI on a Raspberry Pi.**

A kid-friendly, Teachable-Machine-style Progressive Web App. Kids pick *Hands* ✋ or *Body* 🕺, make a few classes (👍 *Thumbs up*, 🖐️ *Open hand*…), hold a big button to record examples, press **Train**, and watch the AI guess live with big emoji, confidence bars, sounds and confetti. One click downloads a ready-to-run **Raspberry Pi Python kit**.

**▶️ Live app:** https://markandey.github.io/science-odyssey/

![Testing a trained model](docs/screenshots/04-test.png)

| Collect examples | Body mode | Projects (offline) |
|---|---|---|
| ![](docs/screenshots/02-collect.png) | ![](docs/screenshots/08-pose-collect.png) | ![](docs/screenshots/06-home-offline.png) |

## ✨ Features
- **100% offline after the first visit.** The service worker precaches the app, TensorFlow.js, MediaPipe WASM and both model files (~30 MB). No CDN, no server, no accounts. Nothing is uploaded — camera frames never leave the device.
- **Two detection modes** using [MediaPipe Tasks Vision](https://ai.google.dev/edge/mediapipe/solutions/vision/hand_landmarker): Hand Landmarker (21 points) and Pose Landmarker Lite (33 points).
- **Light, fast training:** the AI learns from *normalized landmark coordinates* (not pixels) with a tiny TF.js dense network (64→32→N). Training takes seconds.
- **Projects saved in IndexedDB** (classes, examples, trained brain). Reopen or delete them, and save or load `.json` backups.
- **Raspberry Pi export:** a zip with `main.py`, `model.json` (plain weights, so the Pi needs only **numpy**), `labels.json`, the MediaPipe model, `requirements.txt`, a self-test and a kid-readable README.
- **Installable** as an app on Chrome, Edge, Android and iPad/iPhone (Share → *Add to Home Screen*).

## 🧒 How to use
1. **New AI project** → name it → choose **Hands** or **Body moves**.
2. **1️⃣ Collect:** for each class, *press and hold* 🔴 while doing the move. Aim for 20–50 examples each, with small changes in position and distance.
3. **2️⃣ Train:** press **🧠 Train my AI!**
4. **3️⃣ Test:** do your moves and watch the AI guess. 🎉
5. **4️⃣ Raspberry Pi:** press **📦 Download for Raspberry Pi**.

## 🍓 Running on a Raspberry Pi
Use a Pi 4 or 5 with **Raspberry Pi OS (64-bit)** and a USB webcam or Pi Camera Module.
```bash
unzip science-odyssey-*-pi.zip && cd science-odyssey-*/
python3 -m venv --system-site-packages ~/so-env && source ~/so-env/bin/activate
pip install -r requirements.txt          # mediapipe, opencv-python, numpy
python3 main.py --selftest               # checks the Pi's answers match the browser
python3 main.py                          # USB webcam (add --show for a preview window)
python3 main.py --picamera2              # Pi Camera Module
```
Open `main.py` and find **`DO SOMETHING HERE`**. There's a branch for each of your labels and a commented `gpiozero` LED example.

**How parity works:** `js/features.js` and `templates/main.py` use exactly the same normalization: square up the coordinates (x·aspect), center on the wrist (hands) or the middle of the hips (body), and scale by the largest 2D distance. The Pi uses the same MediaPipe `.task` model as the browser, and the classifier runs as a plain numpy forward pass over the exported weights.

## 🛠️ Run it yourself
It's a static site with no build step. The camera needs **https** or **localhost**:
```bash
python3 -m http.server 8000     # then open http://localhost:8000
```
To host it, put the folder on any static host (GitHub Pages, Netlify, Cloudflare Pages…). Open the site once while online, and it then works offline. Use *Install app* in the browser to get a home-screen icon.

After changing any file, run `python3 tools/build_precache.py`. This updates `sw-assets.js`, which holds the offline file list and cache version. `tools/vendor.sh` downloads the vendored libraries and models again.

## ✅ Tests
```bash
pip install playwright numpy mediapipe opencv-python-headless
bash tests/make_fixtures.sh       # fake-camera videos from MediaPipe sample images
python3 tests/e2e_test.py         # headless Chrome + fake camera: detect, record, train, test, export, offline reload
python3 tests/e2e_robustness_test.py  # slow camera/model, GPU failure → CPU, no WebGL, permission denied,
                                      # camera busy/missing, autoplay blocked, unplugged camera, app update
python3 tests/test_parity.py      # JS vs Python features (bit-identical), TF.js vs numpy, exported kit self-test,
                                  # Python MediaPipe vs browser on the same frame, main.py loop
```

## 📁 Layout
```
index.html  manifest.json  sw.js  sw-assets.js(generated)
css/app.css
js/app.js (UI) · features.js (landmark → features) · model.js (TF.js) · db.js (IndexedDB) · vision.js (camera + MediaPipe) · export.js (Pi zip)
templates/  main.py · README.md · requirements.txt   ← Raspberry Pi kit templates
vendor/     mediapipe/ · models/ · tfjs/ · jszip/ · confetti/ (see THIRD_PARTY_NOTICES.md)
tools/      build_precache.py · vendor.sh · make_icons.py
tests/      e2e_test.py · test_parity.py · make_fixtures.sh
```

## 🩺 Camera troubleshooting
The camera box always says what's wrong and shows a big **Try again** / **Turn on camera** button:
- **“I need permission”** → click the 🔒/📷 icon next to the address, allow Camera, press Try again.
- **“Another app is using the camera”** → close Zoom/Meet/FaceTime/other tabs using it.
- **“Getting ready…”** → the AI eyes are still loading (first visit downloads ~30 MB); recording starts working by itself.
- **“This browser can't run the AI eyes”** → turn on *Use graphics acceleration* (WebGL) in browser settings.
- If the graphics card can't run the AI fast path, the app automatically switches to CPU mode and remembers it
  (reset with `localStorage.removeItem('so-ai-delegate')` in the console).

## ⚠️ Known limitations
- One hand / one person at a time. Left and right hands are treated as different shapes, so record both if you want both to work.
- Classes are judged on a *single frame*. Moving gestures like a wave are recognized by their poses, not their motion over time.
- If nothing is in view, the app shows nothing; there's no automatic "background" class. You can add a *Nothing* class with a different pose if you like.
- The first visit downloads ~30 MB.
- Older iPhones and iPads may run slowly. Pi 4 gets roughly 10–20 FPS for hands.

## License
[MIT](LICENSE) © 2026 Markandey Singh. Bundled third-party libraries keep their own licenses. See [vendor/THIRD_PARTY_NOTICES.md](vendor/THIRD_PARTY_NOTICES.md).

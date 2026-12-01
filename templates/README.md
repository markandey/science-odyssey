# 🤖 {{PROJECT_NAME}} — Raspberry Pi kit

Made with **Science Odyssey AI Gesture Lab** on {{CREATED}}.
Mode: **{{MODE_WORDS}}** · Labels: {{LABEL_LIST}}

## What's in the box
| File | What it is |
|---|---|
| `main.py` | The program. Find **DO SOMETHING HERE** to add your own actions. |
| `model.json` | Your trained AI brain (plain numbers — no TensorFlow needed). |
| `labels.json` | The names of your classes, in order. |
| `{{TASK_FILE}}` | MediaPipe's landmark finder (same one the web app used). |
| `selftest.json` | A few test inputs + the web app's answers, to check everything matches. |
| `requirements.txt` | Python packages to install. |

## Setup (Raspberry Pi 4 or 5, grown-up helper recommended)
1. Install **Raspberry Pi OS (64-bit)** with Raspberry Pi Imager. MediaPipe needs 64-bit.
2. Copy this folder to the Pi (USB stick, or `scp`), then open a Terminal in it.
3. Create a Python environment and install the packages:
   ```bash
   python3 -m venv --system-site-packages ~/so-env
   source ~/so-env/bin/activate
   pip install -r requirements.txt
   ```
   (`--system-site-packages` lets you use the pre-installed `picamera2` and `gpiozero`.)
4. Check the brain works:
   ```bash
   python3 main.py --selftest
   ```
   You should see `Self-test PASSED`.
5. Plug in a USB webcam and run:
   ```bash
   python3 main.py            # prints what it sees
   python3 main.py --show     # also shows a camera window (on the Pi desktop)
   ```
   Using the **Pi Camera Module**? Run `python3 main.py --picamera2`
   (if missing: `sudo apt install -y python3-picamera2`).

Press **Ctrl+C** (or **q** in the window) to stop.

## Make it do things! 💡
Open `main.py` and find `DO SOMETHING HERE`. Example — LED on GPIO 17
(long leg → GPIO 17 through a 330Ω resistor, short leg → GND):
```python
from gpiozero import LED
led = LED(17)

def do_something(label, confidence):
    if label == "{{FIRST_LABEL}}":
        led.on()
    else:
        led.off()
```

## Tips
* Light matters: use the same kind of lighting you trained with.
* `--threshold 0.9` = only act when very sure. `--smooth 8` = calmer, slower changes.
* Retrain in the web app any time and download a new kit — just replace `model.json`.

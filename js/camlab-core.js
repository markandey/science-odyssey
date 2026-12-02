// Cam Lab mechanics (pure functions, no DOM) — easy to test and to extend.
//
// One motor shaft carries one cam per string. A follower rests on top of each cam.
// When the shaft turns by θ, the cam point under the follower is at cam-angle φ = 90° − θ.
// The bigger the cam radius there, the more the follower is pushed out → the more string
// is pulled → the more the fingers curl. Rubber bands pull fingers open when the string is slack.
//
// To add a third string later: add an entry to STRINGS (and FINGERS), a value per target in
// TARGETS, and a profile in SOLUTION. Everything else loops over STRINGS.

export const STRINGS = [
  { id: 'A', name: 'String A', color: '#ff8fa3', fingers: ['thumb', 'ring', 'pinky'], label: 'thumb + ring + pinky' },
  { id: 'B', name: 'String B', color: '#8ec8ff', fingers: ['index', 'middle'], label: 'index + middle' },
];

export const TARGETS = [
  { angle: 0, name: 'Rock', emoji: '✊', want: { A: 1, B: 1 } },
  { angle: 90, name: 'Scissors', emoji: '✌️', want: { A: 1, B: 0 } },
  { angle: 180, name: 'Paper', emoji: '🖐️', want: { A: 0, B: 0 } },
];

// Sizes in millimetres (real scale, used for the printable template too).
export const R_MIN = 12;        // smallest radius you can draw
export const R_MAX = 55;        // biggest radius you can draw
export const R_REST = 25;       // follower radius where the string just becomes tight
export const FULL_PULL = 20;    // extra string pull (mm) for a fully curled finger
export const PULLED_AT = 0.85;  // curl ≥ this counts as "pulled"
export const SLACK_AT = 0.15;   // curl ≤ this counts as "slack"
export const START_RADIUS = 32; // circular starting cams (they don't work — that's the puzzle!)
export const SNAP_ANGLES = TARGETS.map((t) => t.angle);
export const SHAFT_HOLE_MM = 5;

export const radiusFor = (curl) => R_REST + curl * FULL_PULL;
export const PULLED_RADIUS = radiusFor(PULLED_AT); // 42 mm
export const SLACK_RADIUS = radiusFor(SLACK_AT);   // 28 mm

const mod = (a, n) => ((a % n) + n) % n;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export const circleProfile = (n = 12, r = START_RADIUS) => Array.from({ length: n }, () => r);

// Smooth closed curve through the control radii (periodic Catmull-Rom in angle).
// points[i] is the radius at cam-angle i * 360/n degrees.
export function camRadius(points, phiDeg) {
  const n = points.length;
  const t = mod(phiDeg, 360) / (360 / n);
  const i = Math.floor(t);
  const f = t - i;
  const p0 = points[mod(i - 1, n)], p1 = points[mod(i, n)], p2 = points[mod(i + 1, n)], p3 = points[mod(i + 2, n)];
  const v = 0.5 * ((2 * p1) + (-p0 + p2) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (-p0 + 3 * p1 - 3 * p2 + p3) * f * f * f);
  return clamp(v, R_MIN * 0.8, R_MAX * 1.05);
}

export const contactAngle = (shaftDeg) => 90 - shaftDeg; // cam-angle under the follower
export const followerRadius = (points, shaftDeg) => camRadius(points, contactAngle(shaftDeg));
export const curlFrom = (radius) => clamp((radius - R_REST) / FULL_PULL, 0, 1);
export const curlAt = (points, shaftDeg) => curlFrom(followerRadius(points, shaftDeg));

// Resample a profile to a different number of control points.
export function resample(points, n) {
  return Array.from({ length: n }, (_, i) => +camRadius(points, (i * 360) / n).toFixed(2));
}

// design: { cams: { A: [..radii], B: [..radii] } }
export function checkDesign(design) {
  const results = TARGETS.map((t) => {
    const strings = {};
    let ok = true;
    for (const s of STRINGS) {
      const curl = curlAt(design.cams[s.id], t.angle);
      const want = t.want[s.id];
      const pass = want ? curl >= PULLED_AT : curl <= SLACK_AT;
      strings[s.id] = { curl, want, pass };
      ok = ok && pass;
    }
    return { ...t, ok, strings };
  });
  return { results, allPass: results.every((r) => r.ok) };
}

// A working answer: each cam is big where its string must be pulled.
export function solutionProfile(stringId, n = 12) {
  const BIG = 48, SMALL = 20;
  const pts = Array.from({ length: n }, (_, i) => {
    const phi = (i * 360) / n;
    const want = TARGETS.map((t) => ({ phi: contactAngle(t.angle), pull: t.want[stringId] }));
    // nearest target zone decides; zones are 90° apart, so use a ±50° window
    let r = SMALL;
    for (const w of want) {
      const d = Math.abs(((phi - w.phi + 540) % 360) - 180);
      if (w.pull && d <= 50) r = BIG;
    }
    return r;
  });
  // keep slack zones safely small even after smoothing
  for (const t of TARGETS) {
    if (!t.want[stringId]) {
      const i = Math.round(mod(contactAngle(t.angle), 360) / (360 / n)) % n;
      pts[i] = SMALL;
    }
  }
  return pts;
}

export const solutionDesign = (n = 12) => ({ cams: Object.fromEntries(STRINGS.map((s) => [s.id, solutionProfile(s.id, n)])) });
export const startDesign = (n = 12) => ({ cams: Object.fromEntries(STRINGS.map((s) => [s.id, circleProfile(n)])) });

// Closed outline (in mm, cam frame, y up) for drawing/printing.
export function outline(points, steps = 180) {
  return Array.from({ length: steps }, (_, k) => {
    const phi = (k * 360) / steps;
    const r = camRadius(points, phi);
    const a = (phi * Math.PI) / 180;
    return [r * Math.cos(a), r * Math.sin(a)];
  });
}

// Printable real-scale SVG (A4 portrait), one cam per string, with shaft hole and alignment mark.
export function printableSVG(design, title = 'My robot hand cams') {
  const W = 210, H = 297;
  const cols = STRINGS.length <= 2 ? STRINGS.length : 2;
  const cell = W / cols;
  const esc = (s) => String(s).replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  let body = '';
  STRINGS.forEach((s, i) => {
    const cx = cell * (i % cols) + cell / 2;
    const cy = 120 + Math.floor(i / cols) * 130;
    const pts = outline(design.cams[s.id], 360).map(([x, y]) => `${(cx + x).toFixed(2)},${(cy - y).toFixed(2)}`).join(' ');
    const markR = camRadius(design.cams[s.id], 90);
    body += `
  <g>
    <text x="${cx}" y="${cy - 68}" text-anchor="middle" font-size="7" font-weight="bold" fill="${s.color}">Cam ${s.id} – ${esc(s.label)}</text>
    <polygon points="${pts}" fill="none" stroke="#000" stroke-width="0.4"/>
    <circle cx="${cx}" cy="${cy}" r="${SHAFT_HOLE_MM / 2}" fill="none" stroke="#000" stroke-width="0.4"/>
    <line x1="${cx - 4}" y1="${cy}" x2="${cx + 4}" y2="${cy}" stroke="#999" stroke-width="0.2"/>
    <line x1="${cx}" y1="${cy - 4}" x2="${cx}" y2="${cy + 4}" stroke="#999" stroke-width="0.2"/>
    <line x1="${cx}" y1="${cy - SHAFT_HOLE_MM}" x2="${cx}" y2="${cy - markR + 2}" stroke="${s.color}" stroke-width="0.4" stroke-dasharray="2 1.5"/>
    <text x="${cx + 2}" y="${cy - 9}" font-size="3.5" fill="${s.color}">▲ UP at 0° (Rock)</text>
  </g>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}mm" height="${H}mm" viewBox="0 0 ${W} ${H}" font-family="Arial, sans-serif">
  <rect width="${W}" height="${H}" fill="#fff"/>
  <text x="${W / 2}" y="16" text-anchor="middle" font-size="8" font-weight="bold">${esc(title)}</text>
  <text x="${W / 2}" y="24" text-anchor="middle" font-size="4">Print at 100% (actual size). Cut along the black lines. Poke the shaft hole in the centre.</text>
  <text x="${W / 2}" y="29" text-anchor="middle" font-size="4">Glue both cams on the same shaft / servo horn with their ▲ lines lined up, follower on top.</text>
  <text x="${W / 2}" y="34" text-anchor="middle" font-size="4">If your motor turns the other way (clockwise as the angle grows), flip both cams over.</text>
  <g transform="translate(15 ${H - 20})"><rect width="50" height="3" fill="#000"/><text y="-2" font-size="3.5">50 mm check: measure me!</text></g>
  ${body}
</svg>
`;
}

export function servoSnippet() {
  return `#!/usr/bin/env python3
"""Science Odyssey Cam Lab - move one servo to show Rock / Paper / Scissors.

Wiring (Raspberry Pi):  servo brown/black -> GND, red -> 5V, orange/yellow -> GPIO 17.
Big servos need their own 5V supply (connect its GND to the Pi's GND too).

  sudo apt install -y python3-gpiozero      # already on Raspberry Pi OS
  python3 rps_servo.py
"""
from time import sleep
from gpiozero import AngularServo

# Most hobby servos: 0.5 ms = 0 deg, 2.5 ms = 180 deg. Adjust if yours doesn't reach the ends.
servo = AngularServo(17, min_angle=0, max_angle=180,
                     min_pulse_width=0.5 / 1000, max_pulse_width=2.5 / 1000)

GESTURES = {${TARGETS.map((t) => `"${t.name.toLowerCase()}": ${t.angle}`).join(', ')}}


def show(gesture):
    """Turn the cam shaft so the cardboard hand makes this gesture."""
    angle = GESTURES[gesture]
    print("Showing %s (%d deg)" % (gesture, angle))
    servo.angle = angle


if __name__ == "__main__":
    import random
    try:
        while True:
            show(random.choice(list(GESTURES)))
            sleep(2)
    except KeyboardInterrupt:
        servo.detach()

# Tip: combine with your AI Gesture Lab kit! In its main.py do_something(label, confidence),
# call show("rock") / show("paper") / show("scissors") to play against the camera.
`;
}

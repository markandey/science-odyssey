// ⚙️ Cam Lab — simulator: one motor + cams pull strings on a cardboard hand (Rock / Paper / Scissors).
import * as core from './camlab-core.js';
import * as db from './db.js';

const { STRINGS, TARGETS, SNAP_ANGLES } = core;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const NS = 'http://www.w3.org/2000/svg';
const RAD = Math.PI / 180;
const f1 = (v) => v.toFixed(1);

const HINTS = [
  'The follower always sits at the TOP of the cam. Turn to 0° and look at the part of the cam under it: that part decides the string at 0°.',
  'BIG radius under the follower = string pulled = fingers curl. SMALL radius = string slack = rubber bands open the fingers.',
  'See the ✊ ✌️ 🖐️ marks on each cam? Each mark is the spot under the follower at that angle. Make the cam big or small at each mark (follow the “big”/“small” labels).',
  'Cam A (thumb, ring, pinky) must be BIG at ✊ and ✌️, and small at 🖐️. Cam B (index, middle) must be BIG only at ✊.',
];

const lab = {
  design: null, n: 12, theta: 0, mode: 'points', mirror: false, tries: 0, hintIdx: 0, hintsShown: 0,
  won: false, playing: false, anim: null, name: 'My design', helpers: {}, ready: false, wired: false,
};

// ---------- persistence ----------
let saveTimer;
function autosave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => db.saveCamDesign({ id: 'current', name: lab.name, n: lab.n, cams: lab.design.cams, tries: lab.tries })
    .catch((e) => console.error(e)), 300);
}

async function loadCurrent() {
  const d = await db.getCamDesign('current').catch(() => null);
  if (d?.cams && STRINGS.every((s) => Array.isArray(d.cams[s.id]))) {
    lab.n = d.cams[STRINGS[0].id].length;
    lab.design = { cams: d.cams };
    lab.name = d.name || lab.name;
    lab.tries = d.tries || 0;
  } else {
    lab.design = core.startDesign(lab.n);
  }
}

async function refreshDesignList() {
  const sel = $('#labDesigns');
  const designs = (await db.listCamDesigns()).filter((d) => d.id !== 'current');
  sel.innerHTML = '<option value="">📂 My designs…</option>';
  for (const d of designs) {
    const o = document.createElement('option');
    o.value = d.id; o.textContent = `${core.checkDesign(d).allPass ? '🏆 ' : ''}${d.name}`;
    sel.appendChild(o);
  }
  $('#labDelete').hidden = true;
}

// ---------- angle control ----------
function setAngle(deg, { magnet = false } = {}) {
  let a = Math.min(180, Math.max(0, deg));
  if (magnet) for (const s of SNAP_ANGLES) if (Math.abs(a - s) <= 5) a = s;
  lab.theta = a;
  schedule();
}

function tweenTo(target, ms = 600) {
  cancelAnimationFrame(lab.anim);
  const from = lab.theta, t0 = performance.now();
  return new Promise((resolve) => {
    const step = (now) => {
      const k = Math.min(1, (now - t0) / ms);
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      setAngle(from + (target - from) * e);
      if (k < 1) lab.anim = requestAnimationFrame(step); else resolve();
    };
    lab.anim = requestAnimationFrame(step);
  });
}

function snapNearest() {
  const near = SNAP_ANGLES.reduce((b, s) => (Math.abs(s - lab.theta) < Math.abs(b - lab.theta) ? s : b));
  if (Math.abs(near - lab.theta) <= 15) tweenTo(near, 250);
}

async function playShow() {
  if (lab.playing) { lab.playing = false; return; }
  lab.playing = true;
  $('#labPlay').textContent = '⏹️ Stop';
  for (const a of [0, 90, 180, 90, 0]) {
    if (!lab.playing) break;
    await tweenTo(a, 700);
    await new Promise((r) => setTimeout(r, 900));
  }
  lab.playing = false;
  $('#labPlay').textContent = '▶️ Play show';
}

// ---------- rendering ----------
let raf = 0;
function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderAll(); }); }

function renderAll() {
  if (!lab.design) return;
  const curls = Object.fromEntries(STRINGS.map((s) => [s.id, core.curlAt(lab.design.cams[s.id], lab.theta)]));
  const scene = $('#sceneSvg');
  if (scene) scene.innerHTML = sceneSVG(curls);
  $('#angleSlider').value = String(Math.round(lab.theta));
  $('#labAngle').textContent = `${Math.round(lab.theta)}°`;
  const now = $('#sliderAngle');
  if (now) now.textContent = `${Math.round(lab.theta)}°`;
  $('#handReadout').innerHTML = STRINGS.map((s) => {
    const c = curls[s.id];
    return `<span style="color:${s.color}">● ${s.name}: ${c >= core.PULLED_AT ? 'pulled 💪' : c <= core.SLACK_AT ? 'slack 〰️' : 'half ' + Math.round(c * 100) + '%'}</span>`;
  }).join('');
  const sceneEl = $('#sceneSvg');
  if (sceneEl) {
    sceneEl.classList.toggle('mode-turn', lab.mode === 'turn');
    sceneEl.classList.toggle('mode-points', lab.mode !== 'turn');
  }
  renderTargets();
}

function renderTargets() {
  const { results, allPass } = core.checkDesign(lab.design);
  const box = $('#labTargets');
  box.innerHTML = '';
  for (const r of results) {
    const card = document.createElement('button');
    card.className = `target ${r.ok ? 'ok' : 'bad'} ${Math.round(lab.theta) === r.angle ? 'current' : ''}`;
    card.dataset.angle = r.angle;
    card.innerHTML = `<span class="t-emoji">${r.emoji}</span><span class="t-name">${r.name}</span><span class="t-angle">${r.angle}°</span>
      <span class="t-status">${r.ok ? '✅' : '❌'}</span>
      <span class="t-strings">${STRINGS.map((s) => {
        const st = r.strings[s.id];
        return `<span class="chip ${st.pass ? 'pass' : 'fail'}" style="--c:${s.color}">${s.id}: ${st.want ? 'pull' : 'slack'} ${st.pass ? '✓' : '✗'}</span>`;
      }).join('')}</span>`;
    card.onclick = () => tweenTo(r.angle);
    box.appendChild(card);
  }
  $('#labWin').hidden = !allPass;
  if (allPass && !lab.won) {
    lab.won = true;
    lab.helpers.beep?.([523, 659, 784, 1047, 1319]);
    window.confetti?.({ particleCount: 160, spread: 100, origin: { y: 0.4 } });
  } else if (!allPass) lab.won = false;
  $('#labSolution').hidden = !(lab.tries >= 6 || lab.hintsShown >= 2);
}

// --- cardboard hand + servo + cams in ONE connected scene ---
const FINGERS = {
  index: { x: 96, len: 112, w: 30 },
  middle: { x: 132, len: 124, w: 31 },
  ring: { x: 168, len: 114, w: 30 },
  pinky: { x: 202, len: 88, w: 26 },
};
const stringOf = (finger) => STRINGS.find((s) => s.fingers.includes(finger));
const BASE_Y = 178;
const HAND_OX = 20, HAND_OY = 8;
// Scene units: cams are drawn at CAM_SCALE × real mm so they star in the
// picture. Challenge checks, printable SVG and mm readouts stay in real mm.
// Visual follower travel (and the string run up to the follower) is Δr × CAM_SCALE.
const CAM_SCALE = 2.4;
const vis = (mm) => mm * CAM_SCALE;
const CAM_Y = 315;
const CAM_X = { A: 425, B: 850 };
const SHAFT_LEFT = 270;
const BASE_LINE = 575;
const STEM = 32; // visual px from cam contact up to the string ring
const SERVO = { x: 1020, y: 277, w: 88, h: 76 }; // y ≈ CAM_Y - h/2
const toWorld = (r, phiDeg) => { const a = (phiDeg + lab.theta) * RAD; return [r * Math.cos(a), -r * Math.sin(a)]; };
const toScene = (cx, cy, r, phiDeg) => {
  const [x, y] = toWorld(r, phiDeg);
  return [cx + x * CAM_SCALE, cy + y * CAM_SCALE];
};

function fingerSVG(name, curl) {
  const f = FINGERS[name];
  const segs = [0.44, 0.31, 0.25], cum = [80, 175, 245];
  let y = BASE_Y, out = '';
  segs.forEach((k, i) => {
    const a = curl * cum[i] * RAD;
    const dy = f.len * k * Math.cos(a);
    const y2 = y - dy;
    const back = Math.cos(a) < 0;
    const w = f.w * (i === 2 ? 0.92 : 1);
    const top = Math.min(y, y2) - 3, h = Math.abs(dy) + 6;
    out += `<rect x="${f1(f.x - w / 2)}" y="${f1(top)}" width="${f1(w)}" height="${f1(h)}" rx="${f1(Math.min(w / 2, h / 2))}"
      fill="${back ? '#a8783f' : 'url(#cardboard)'}" stroke="#7a4f1f" stroke-width="2.5"/>`;
    if (i < 2) out += `<line x1="${f1(f.x - w / 2 + 4)}" x2="${f1(f.x + w / 2 - 4)}" y1="${f1(y2)}" y2="${f1(y2)}" stroke="#7a4f1f" stroke-width="1.5" stroke-dasharray="3 2"/>`;
    y = y2;
  });
  return { svg: out, tip: [f.x, y] };
}

function thumbSVG(curl) {
  const bx = 84, by = 268, len = 92, w = 32;
  const ang = -52 + curl * 92;
  const l1 = len * 0.55, l2 = len * 0.45 * Math.cos(curl * 110 * RAD);
  const back2 = l2 < 0;
  const g = `<g transform="translate(${bx} ${by}) rotate(${f1(ang)})">
    <rect x="${-w / 2}" y="${f1(-l1 - 3)}" width="${w}" height="${f1(l1 + 6)}" rx="14" fill="url(#cardboard)" stroke="#7a4f1f" stroke-width="2.5"/>
    <rect x="${-w / 2 + 1}" y="${f1(Math.min(-l1, -l1 - l2) - 3)}" width="${w - 2}" height="${f1(Math.abs(l2) + 6)}" rx="13" fill="${back2 ? '#a8783f' : 'url(#cardboard)'}" stroke="#7a4f1f" stroke-width="2.5"/>
    <line x1="${-w / 2 + 4}" x2="${w / 2 - 4}" y1="${f1(-l1)}" y2="${f1(-l1)}" stroke="#7a4f1f" stroke-width="1.5" stroke-dasharray="3 2"/>
  </g>`;
  const a = ang * RAD, tipLen = l1 + l2;
  return { svg: g, tip: [bx + Math.sin(a) * tipLen, by - Math.cos(a) * tipLen] };
}

function H(pt) { return [pt[0] + HAND_OX, pt[1] + HAND_OY]; } // hand-local → scene

function sagPath(points, sag, sideways = 0.15) {
  // Straight when almost taut; otherwise a visible mid-bend. sideways > 0 bows
  // vertical runs (the finger strings) into a loop so slack is obvious on the hand.
  let d = `M${f1(points[0][0])} ${f1(points[0][1])}`;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1], [x1, y1] = points[i];
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const len = Math.hypot(x1 - x0, y1 - y0) || 1;
    const qx = mx + (sag * sideways * (y1 - y0)) / len;
    const qy = my + sag * (len > 40 ? 1 : 0.5);
    d += sag < 0.5 ? ` L${f1(x1)} ${f1(y1)}` : ` Q${f1(qx)} ${f1(qy)} ${f1(x1)} ${f1(y1)}`;
  }
  return d;
}

function camOutline(points, cx, cy) {
  return core.outline(points, 96).map(([x, y]) => {
    const phi = Math.atan2(y, x) / RAD, r = Math.hypot(x, y);
    const [wx, wy] = toWorld(r, phi);
    return `${f1(cx + wx * CAM_SCALE)},${f1(cy + wy * CAM_SCALE)}`;
  }).join(' ');
}

function servoSVG() {
  const { x, y, w, h } = SERVO;
  const cx = x + w / 2, cy = y + h / 2;
  return `<g id="servoBody" class="shaft-drag">
    <defs>
      <linearGradient id="servoBlue" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#4da3ff"/><stop offset="45%" stop-color="#1d6fd6"/><stop offset="100%" stop-color="#0b4aaa"/>
      </linearGradient>
    </defs>
    <rect x="${x - 4}" y="${y - 11}" width="${w + 8}" height="11" rx="2" fill="url(#servoBlue)" stroke="#06306c" stroke-width="1.6"/>
    <rect x="${x - 4}" y="${y + h}" width="${w + 8}" height="11" rx="2" fill="url(#servoBlue)" stroke="#06306c" stroke-width="1.6"/>
    <circle cx="${x + 10}" cy="${y - 5.5}" r="3" fill="#e8f3ff" stroke="#06306c" stroke-width="1.2"/>
    <circle cx="${x + w - 10}" cy="${y - 5.5}" r="3" fill="#e8f3ff" stroke="#06306c" stroke-width="1.2"/>
    <circle cx="${x + 10}" cy="${y + h + 5.5}" r="3" fill="#e8f3ff" stroke="#06306c" stroke-width="1.2"/>
    <circle cx="${x + w - 10}" cy="${y + h + 5.5}" r="3" fill="#e8f3ff" stroke="#06306c" stroke-width="1.2"/>
    <rect id="servoCase" x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="url(#servoBlue)" stroke="#06306c" stroke-width="2"/>
    <rect x="${x + 6}" y="${y + 5}" width="${w - 12}" height="${h * 0.34}" rx="3" fill="#7ec2ff" opacity=".35"/>
    <circle cx="${x}" cy="${CAM_Y}" r="16" fill="#0a3e8a" stroke="#06306c" stroke-width="1.6"/>
    <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="13" font-weight="900" fill="#fff" stroke="#06306c" stroke-width="0.4" paint-order="stroke">SERVO</text>
    <text x="${cx}" y="${cy + 12}" text-anchor="middle" font-size="11" font-weight="800" fill="#ffd93d">SG90</text>
    <path d="M${x + w} ${cy + 10} h8 q6 0 6 8 v14" fill="none" stroke="#1a1a1a" stroke-width="5" stroke-linecap="round"/>
    <line x1="${x + w + 12}" y1="${cy + 32}" x2="${x + w + 8}" y2="${cy + 46}" stroke="#7a3d16" stroke-width="1.8" stroke-linecap="round"/>
    <line x1="${x + w + 14}" y1="${cy + 32}" x2="${x + w + 14}" y2="${cy + 46}" stroke="#c0392b" stroke-width="1.8" stroke-linecap="round"/>
    <line x1="${x + w + 16}" y1="${cy + 32}" x2="${x + w + 20}" y2="${cy + 46}" stroke="#f0a202" stroke-width="1.8" stroke-linecap="round"/>
  </g>`;
}

function servoWheelSVG() {
  const cx = SERVO.x, cy = CAM_Y, r = 15;
  const rot = -lab.theta;
  let flutes = '';
  for (let i = 0; i < 16; i++) {
    flutes += `<path d="M0 0 L${f1(r * Math.cos(i * Math.PI / 8))} ${f1(r * Math.sin(i * Math.PI / 8))} L${f1(r * Math.cos((i + 0.5) * Math.PI / 8))} ${f1(r * Math.sin((i + 0.5) * Math.PI / 8))} Z" fill="${i % 2 ? '#dfe9f5' : '#b7c6d9'}"/>`;
  }
  let dots = '';
  for (let i = 0; i < 8; i++) {
    const a = i * 45 * RAD;
    dots += `<circle cx="${f1(Math.cos(a) * 9)}" cy="${f1(Math.sin(a) * 9)}" r="1.5" fill="#06306c"/>`;
  }
  return `<g class="shaft-drag servo-wheel" transform="translate(${cx} ${cy}) rotate(${f1(rot)})">
    <circle r="${r}" fill="#dfe9f5" stroke="#06306c" stroke-width="1.8"/>
    ${flutes}${dots}
    <line class="wheel-up-mark" x1="0" y1="0" x2="0" y2="${-(r - 2)}" stroke="#c0392b" stroke-width="2.2" stroke-linecap="round"/>
    <polygon points="0 ${-(r + 1)}, -3.5 ${-(r - 7)}, 3.5 ${-(r - 7)}" fill="#c0392b"/>
    <circle r="5.5" fill="#1a1a1a" stroke="#06306c" stroke-width="1.2"/>
    <circle r="2.4" fill="#cfcfcf"/>
  </g>
  <g class="servo-angle-badge">
    <rect x="${cx - 22}" y="${yBadge()}" width="44" height="18" rx="9" fill="#0b4aaa"/>
    <text x="${cx}" y="${yBadge() + 13}" text-anchor="middle" font-size="12" font-weight="900" fill="#fff">${Math.round(lab.theta)}°</text>
  </g>`;
}
function yBadge() { return SERVO.y - 26; }

function camTexture(s, cx, cy, pts, curl) {
  const clipId = `camClip${s.id}`;
  const poly = camOutline(pts, cx, cy);
  const rot = -lab.theta;
  const rMaxV = vis(core.R_MAX) + 16;
  let stripes = '';
  for (let i = -12; i <= 12; i++) {
    stripes += `<rect x="${i * 12 - 6}" y="${-rMaxV}" width="12" height="${rMaxV * 2}" fill="${i % 2 === 0 ? '#e4b67c' : '#c99255'}"/>`;
    stripes += `<line x1="${i * 12}" y1="${-rMaxV}" x2="${i * 12}" y2="${rMaxV}" stroke="#a87338" stroke-width="1.2" opacity=".4"/>`;
  }
  let spokes = '';
  for (let i = 0; i < 6; i++) {
    spokes += `<line x1="${vis(8)}" y1="0" x2="${vis(28)}" y2="0" transform="rotate(${-i * 60})" stroke="#8a5a22" stroke-width="2.2" opacity=".75"/>`;
  }
  let texDots = '';
  for (let i = 0; i < 8; i++) {
    const a = i * 45 * RAD;
    texDots += `<circle cx="${f1(Math.cos(a) * vis(16))}" cy="${f1(-Math.sin(a) * vis(16))}" r="3.4" fill="#7a4f1f"/>`;
  }
  const rUp = core.camRadius(pts, 90);
  const [ux, uy] = toScene(cx, cy, Math.max(rUp - 1, 8), 90);
  const [tx, ty] = toScene(cx, cy, rUp + 2, 90);
  const [ax, ay] = toScene(cx, cy, rUp - 8, 90 + 8);
  const [bx, by] = toScene(cx, cy, rUp - 8, 90 - 8);
  const rNow = core.followerRadius(pts, lab.theta);

  // ✊ ✌️ 🖐️ marks in cam-local coords (they rotate with the cam).
  let marks = '';
  for (const t of TARGETS) {
    const phi = core.contactAngle(t.angle);
    const big = !!t.want[s.id];
    const col = big ? s.color : '#9ee6b8';
    const [x1, y1] = toScene(cx, cy, 8, phi);
    const [x2, y2] = toScene(cx, cy, core.R_MAX + 1, phi);
    let [lx, ly] = toScene(cx, cy, core.R_MAX + 13, phi);
    const [, wy] = toWorld(1, phi);
    // Lift labels off the shaft when the mark is near the horizontal.
    if (Math.abs(wy) < 0.55) ly -= 18;
    // Keep the downward mark off the Cam A/B title.
    if (wy > 0.55) { lx += (s.id === 'A' ? -20 : 20); ly += 4; }
    marks += `<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="${col}" stroke-width="2" stroke-dasharray="4 3" opacity=".9"/>
      <text x="${f1(lx)}" y="${f1(ly + 5)}" text-anchor="middle" font-size="18">${t.emoji}</text>
      <text x="${f1(lx)}" y="${f1(ly + 17)}" text-anchor="middle" font-size="10" font-weight="800" fill="${col}">${big ? 'big' : 'small'}</text>`;
  }

  // Control dots in cam-local angles, drawn in scene space so they ride the cam as it turns.
  const n = pts.length;
  const dotR = n > 24 ? 7 : 9;
  const hitR = n > 24 ? 14 : 16;
  let dots = '';
  pts.forEach((r, i) => {
    const [x, y] = toScene(cx, cy, r, (i * 360) / n);
    dots += `<circle class="cp-hit" data-cam="${s.id}" data-i="${i}" cx="${f1(x)}" cy="${f1(y)}" r="${hitR}" fill="transparent"/>
      <circle class="cp" data-cam="${s.id}" data-i="${i}" cx="${f1(x)}" cy="${f1(y)}" r="${dotR}" fill="#fff" stroke="${s.color}" stroke-width="2.4"/>`;
  });

  const pull = Math.round(curl * 100);
  const labelY = cy + vis(core.R_MAX) + 70;
  return `<clipPath id="${clipId}"><polygon points="${poly}"/></clipPath>
    <g class="shaft-drag cam-disc" data-cam="${s.id}" data-cx="${cx}" data-cy="${cy}">
      <polygon points="${poly}" fill="#deb47a" stroke="${s.color}" stroke-width="3" stroke-linejoin="round"/>
      <g clip-path="url(#${clipId})">
        <g transform="translate(${cx} ${cy}) rotate(${f1(rot)})">${stripes}${spokes}${texDots}</g>
      </g>
      <polygon points="${poly}" fill="none" stroke="${s.color}" stroke-width="3.2" stroke-linejoin="round"/>
      ${marks}
      <line class="cam-up-mark" data-cam="${s.id}" x1="${cx}" y1="${cy}" x2="${f1(ux)}" y2="${f1(uy)}" stroke="#6b3b12" stroke-width="3.6" stroke-linecap="round"/>
      <polygon points="${f1(tx)},${f1(ty)} ${f1(ax)},${f1(ay)} ${f1(bx)},${f1(by)}" fill="#6b3b12"/>
      <circle cx="${cx}" cy="${cy}" r="8" fill="#f4f7fb" stroke="#c8c3b4" stroke-width="1.8"/>
      ${dots}
      <text x="${cx}" y="${labelY}" text-anchor="middle" font-size="16" font-weight="900" fill="${s.color}">Cam ${s.id}</text>
      <text class="cam-pull" data-cam="${s.id}" x="${cx}" y="${labelY + 18}" text-anchor="middle" font-size="12" font-weight="800" fill="#f2f0e6">follower ${f1(rNow)} mm → pull ${pull}%</text>
    </g>`;
}

function camsAndFollowers(curls) {
  let out = '';
  out += `<line class="shaft-drag" x1="${SHAFT_LEFT}" y1="${CAM_Y}" x2="${SERVO.x}" y2="${CAM_Y}" stroke="#8a9a90" stroke-width="10" stroke-linecap="round"/>
    <line class="shaft-drag" x1="${SHAFT_LEFT}" y1="${CAM_Y}" x2="${SERVO.x}" y2="${CAM_Y}" stroke="#f2f0e6" stroke-width="4" stroke-linecap="round"/>`;
  for (const s of STRINGS) {
    const cx = CAM_X[s.id], cy = CAM_Y, pts = lab.design.cams[s.id];
    const r = core.followerRadius(pts, lab.theta);
    const fy = cy - vis(r);
    const curl = curls[s.id];
    out += camTexture(s, cx, cy, pts, curl);
    // Follower on top; visual travel is Δr × CAM_SCALE, mm readout stays real mm.
    const guideTop = cy - vis(core.R_MAX) - 12;
    out += `<g class="follower-${s.id}" pointer-events="none">
      <rect x="${cx - 12}" y="${guideTop}" width="24" height="${f1((cy - 18) - guideTop)}" rx="4" fill="none" stroke="#c8c3b4" stroke-width="2" stroke-dasharray="3 3"/>
      <line x1="${cx}" y1="${fy}" x2="${cx}" y2="${fy - STEM}" stroke="#c8c3b4" stroke-width="7" stroke-linecap="round"/>
      <circle class="follower-${s.id}" cx="${cx}" cy="${fy}" r="8" fill="#fff" stroke="#f2f0e6" stroke-width="2.2"/>
      <circle cx="${cx}" cy="${f1(fy - STEM)}" r="7" fill="#fff" stroke="${s.color}" stroke-width="3.2"/>
      <text x="${cx + 18}" y="${f1(fy - STEM - 4)}" font-size="13" font-weight="800" fill="#f2f0e6">follower ${s.id}</text>
    </g>`;
    out += `<circle cx="${cx}" cy="${BASE_LINE}" r="8" fill="#fff" stroke="${s.color}" stroke-width="3"/>
      <circle cx="${cx}" cy="${BASE_LINE}" r="2.5" fill="${s.color}"/>`;
    const tight = curl >= core.PULLED_AT;
    const slack = curl <= core.SLACK_AT;
    const label = tight ? 'tight 💪' : slack ? 'slack 〰️' : `${Math.round(curl * 100)}%`;
    const pullMm = (r - core.R_REST);
    out += `<g class="tension tension-${s.id}" pointer-events="none">
      <rect x="${cx - 48}" y="${BASE_LINE + 16}" width="96" height="22" rx="11" fill="${tight ? s.color : '#fff'}" stroke="${s.color}" stroke-width="2"/>
      <text x="${cx}" y="${BASE_LINE + 32}" text-anchor="middle" font-size="12" font-weight="800" fill="${tight ? '#fff' : s.color}">${label} ${pullMm >= 0 ? '+' : ''}${f1(pullMm)} mm</text>
    </g>`;
  }
  return out;
}

function connectedStrings(curls, hand) {
  // For each string: finger tips → palm guides → wrist eyelet → along the base →
  // pulley under that cam → up to the follower ring. Slack sags on the long base run.
  // Extra path length when the follower rises is Δr × CAM_SCALE (visual mm).
  let out = '';
  STRINGS.forEach((s, i) => {
    const curl = curls[s.id];
    const sag = (1 - curl) * 40;
    const thick = 2.4 + curl * 1.4;
    const glow = curl >= core.PULLED_AT ? `filter="url(#glow${s.id})"` : '';
    const cx = CAM_X[s.id];
    const r = core.followerRadius(lab.design.cams[s.id], lab.theta);
    const ring = [cx, CAM_Y - vis(r) - STEM];
    const pulley = [cx, BASE_LINE];
    const eye = hand.eyelets[s.id];
    const baseJoin = [eye[0] + 40 + i * 8, BASE_LINE]; // drop to the channel, then run right
    // Finger branches (in the hand)
    for (const fname of s.fingers) {
      const tip = hand.tips[fname];
      const mid = hand.guides[fname];
      out += `<path class="string-finger string-${s.id}" pointer-events="none" d="${sagPath([tip, mid, eye], sag * 1.05, 1.1)}" fill="none" stroke="#f2f0e6" stroke-width="${f1(thick + 2.4)}" stroke-linecap="round" stroke-linejoin="round" opacity=".28"/>`;
      out += `<path class="string-finger string-${s.id}" pointer-events="none" d="${sagPath([tip, mid, eye], sag * 1.05, 1.1)}" fill="none" stroke="${s.color}" stroke-width="${f1(thick)}" stroke-linecap="round" stroke-linejoin="round" opacity=".95" ${glow}/>`;
      out += `<circle cx="${f1(tip[0])}" cy="${f1(tip[1])}" r="3.4" fill="${s.color}"/>`;
    }
    // Continuous run from the wrist eyelet, along the base, over the pulley, up to the follower.
    const run = [eye, [eye[0], BASE_LINE], [cx, BASE_LINE], ring];
    out += `<path class="string-run string-${s.id}" pointer-events="none" d="${sagPath(run, sag, 0.35)}" fill="none" stroke="#f2f0e6" stroke-width="${f1(thick + 2.4)}" stroke-linecap="round" stroke-linejoin="round" opacity=".28"/>`;
    out += `<path class="string-run string-${s.id}" pointer-events="none" d="${sagPath(run, sag, 0.35)}" fill="none" stroke="${s.color}" stroke-width="${f1(thick)}" stroke-linecap="round" stroke-linejoin="round" opacity=".95" ${glow}/>`;
    out += `<circle cx="${f1(eye[0])}" cy="${f1(eye[1])}" r="6" fill="#fff" stroke="${s.color}" stroke-width="3"/>
      <text x="${f1(eye[0])}" y="${f1(eye[1] + 20)}" text-anchor="middle" font-size="13" font-weight="900" fill="${s.color}">${s.id}</text>`;
  });
  return out;
}

function handParts(curls) {
  const palm = `<path d="M70 196 Q70 172 94 172 L210 172 Q232 172 232 196 L232 280 Q232 312 196 318 L196 372 L106 372 L106 318 Q70 312 70 280 Z"
      fill="url(#cardboard)" stroke="#7a4f1f" stroke-width="3" filter="url(#soft)"/>`;
  const thumb = thumbSVG(curls[stringOf('thumb').id]);
  const fingers = Object.keys(FINGERS).map((n) => ({ n, ...fingerSVG(n, curls[stringOf(n).id]) }));
  const eyelets = { A: H([132, 368]), B: H([176, 368]) };
  const tips = { thumb: H(thumb.tip) };
  const guides = { thumb: H([100, 286]) };
  fingers.forEach((f) => {
    tips[f.n] = H(f.tip);
    guides[f.n] = H([FINGERS[f.n].x, 300]);
  });
  const svg = `<g id="cardboardHand" pointer-events="none" transform="translate(${HAND_OX} ${HAND_OY})">
    ${palm}${fingers.map((f) => f.svg).join('')}${thumb.svg}
    <text x="150" y="250" text-anchor="middle" font-size="13" fill="#7a4f1f" opacity=".65" font-weight="700">cardboard</text>
  </g>`;
  return { svg, eyelets, tips, guides };
}

function sceneSVG(curls) {
  const hand = handParts(curls);
  const defs = `<defs>
    <pattern id="cardboard" width="7" height="7" patternUnits="userSpaceOnUse">
      <rect width="7" height="7" fill="#d9ae72"/><rect width="3" height="7" fill="#d1a465"/>
    </pattern>
    <pattern id="wood" width="18" height="18" patternUnits="userSpaceOnUse">
      <rect width="18" height="18" fill="#e6c48a"/><rect width="9" height="18" fill="#efd2a0"/>
    </pattern>
    <filter id="soft"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-opacity=".25"/></filter>
    <filter id="glowA"><feDropShadow dx="0" dy="0" stdDeviation="2.2" flood-color="#ff8fa3"/></filter>
    <filter id="glowB"><feDropShadow dx="0" dy="0" stdDeviation="2.2" flood-color="#8ec8ff"/></filter>
  </defs>`;
  const bench = `<g id="bench" pointer-events="none">
    <rect x="24" y="${BASE_LINE - 8}" width="1172" height="66" rx="10" fill="url(#wood)" stroke="#b8864a" stroke-width="2.5"/>
    <text x="80" y="${BASE_LINE + 46}" font-size="13" font-weight="700" fill="#4a2c12">workbench — strings run along here to the cams</text>
  </g>`;
  return `${defs}
    ${bench}
    ${hand.svg}
    ${camsAndFollowers(curls)}
    ${servoSVG()}
    ${servoWheelSVG()}
    ${connectedStrings(curls, hand)}`;
}

// --- in-scene cam shaping (dots live on the big cams) ---
function svgPoint(svg, e) {
  const p = svg.createSVGPoint();
  p.x = e.clientX; p.y = e.clientY;
  return p.matrixTransform(svg.getScreenCTM().inverse());
}

function setRadius(sid, i, r) {
  const pts = lab.design.cams[sid], n = pts.length;
  const v = +Math.min(core.R_MAX, Math.max(core.R_MIN, r)).toFixed(2);
  pts[i] = v;
  if (lab.mirror) pts[((n / 2 - i) % n + n) % n] = v; // mirror left↔right (φ ↔ 180°−φ)
}

function camLocalMm(svg, e, sid) {
  const p = svgPoint(svg, e);
  const cx = CAM_X[sid], cy = CAM_Y;
  const lx = (p.x - cx) / CAM_SCALE, ly = (p.y - cy) / CAM_SCALE;
  const r = Math.hypot(lx, ly);
  const phi = Math.atan2(-ly, lx) / RAD - lab.theta;
  return { r, phi };
}

function changed() { autosave(); schedule(); }

// ---------- wiring ----------
function wireDial() {
  const svg = $('#sceneSvg');
  if (!svg) return;
  let mode = null;
  svg.addEventListener('pointerdown', (e) => {
    const dot = e.target.closest?.('.cp, .cp-hit');
    if (dot) {
      mode = { kind: 'point', sid: dot.dataset.cam, i: +dot.dataset.i };
      svg.setPointerCapture(e.pointerId);
      e.preventDefault();
      move(e);
      return;
    }
    const cam = e.target.closest?.('.cam-disc');
    if (cam && lab.mode !== 'turn') {
      mode = { kind: 'draw', sid: cam.dataset.cam };
      svg.setPointerCapture(e.pointerId);
      e.preventDefault();
      move(e);
      return;
    }
    const spin = e.target.closest?.('.shaft-drag, .cam-disc, #servoBody, .servo-wheel');
    if (!spin) return;
    mode = { kind: 'shaft', x: e.clientX, t: lab.theta };
    svg.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  const move = (e) => {
    if (!mode) return;
    cancelAnimationFrame(lab.anim);
    if (mode.kind === 'shaft') {
      setAngle(mode.t + (e.clientX - mode.x) * 0.6, { magnet: true });
      return;
    }
    const loc = camLocalMm(svg, e, mode.sid);
    if (mode.kind === 'point') setRadius(mode.sid, mode.i, loc.r);
    else {
      const n = lab.design.cams[mode.sid].length;
      const i = ((Math.round(loc.phi / (360 / n)) % n) + n) % n;
      setRadius(mode.sid, i, loc.r);
    }
    mode.moved = true;
    schedule();
  };
  svg.addEventListener('pointermove', move);
  const end = () => {
    if (!mode) return;
    if (mode.kind === 'shaft') snapNearest();
    else if (mode.moved) { lab.tries++; changed(); }
    mode = null;
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);

  $('#angleSlider').addEventListener('input', (e) => { cancelAnimationFrame(lab.anim); setAngle(+e.target.value, { magnet: true }); });
  $('#angleSlider').addEventListener('change', snapNearest);
  $$('[data-snap]').forEach((b) => { b.onclick = () => tweenTo(+b.dataset.snap); });
}

function wireTools() {
  $$('[data-lab-mode]').forEach((b) => {
    b.onclick = () => {
      lab.mode = b.dataset.labMode;
      $$('[data-lab-mode]').forEach((x) => x.classList.toggle('on', x === b));
      schedule();
    };
  });
  $('#labMirror').onclick = () => { lab.mirror = !lab.mirror; $('#labMirror').classList.toggle('on', lab.mirror); };
  $('#labSmooth').onclick = () => {
    for (const s of STRINGS) {
      const p = lab.design.cams[s.id], n = p.length;
      lab.design.cams[s.id] = p.map((r, i) => +((p[(i - 1 + n) % n] + 2 * r + p[(i + 1) % n]) / 4).toFixed(2));
    }
    changed();
  };
  $('#labPoints').onchange = (e) => {
    lab.n = +e.target.value;
    for (const s of STRINGS) lab.design.cams[s.id] = core.resample(lab.design.cams[s.id], lab.n);
    changed();
  };
  $('#labRoundA').onclick = () => { lab.design.cams.A = core.circleProfile(lab.n); changed(); };
  $('#labRoundB').onclick = () => { lab.design.cams.B = core.circleProfile(lab.n); changed(); };
  $('#labInfoBtn').onclick = () => { $('#labInfo').hidden = !$('#labInfo').hidden; };
  $('#labHintBtn').onclick = () => {
    const h = $('#labHint');
    h.hidden = false;
    h.textContent = `💡 Hint ${lab.hintIdx + 1}/${HINTS.length}: ${HINTS[lab.hintIdx]}`;
    lab.hintIdx = (lab.hintIdx + 1) % HINTS.length;
    lab.hintsShown++;
    $('#labSolution').hidden = !(lab.tries >= 6 || lab.hintsShown >= 2);
  };
  $('#labSolution').onclick = () => {
    if (!confirm('Show a working design? (Your drawing will be replaced — save it first if you like it!)')) return;
    const sol = core.solutionDesign(lab.n);
    lab.design = sol;
    changed();
    lab.helpers.toast?.('🪄 Here’s one solution! Can you find a different one?');
  };
  $('#labReset').onclick = () => {
    if (!confirm('Start over with round cams?')) return;
    lab.design = core.startDesign(lab.n);
    lab.won = false;
    changed();
  };
  $('#labPlay').onclick = playShow;
  $('#labPlay2').onclick = playShow;
  $('#labSave').onclick = async () => {
    const name = (prompt('Name your cam design:', lab.name) || '').trim().slice(0, 40);
    if (!name) return;
    lab.name = name;
    await db.saveCamDesign({ id: `cam-${Date.now().toString(36)}`, name, n: lab.n, cams: structuredClone(lab.design.cams) });
    autosave();
    await refreshDesignList();
    lab.helpers.toast?.(`💾 Saved “${name}”!`);
  };
  $('#labDesigns').onchange = async (e) => {
    const id = e.target.value;
    $('#labDelete').hidden = !id;
    if (!id) return;
    const d = await db.getCamDesign(id);
    if (!d) return;
    lab.design = { cams: structuredClone(d.cams) };
    lab.n = d.cams[STRINGS[0].id].length;
    $('#labPoints').value = String(lab.n);
    lab.name = d.name;
    changed();
  };
  $('#labDelete').onclick = async () => {
    const sel = $('#labDesigns');
    if (!sel.value || !confirm(`Delete “${sel.selectedOptions[0].textContent}”?`)) return;
    await db.deleteCamDesign(sel.value);
    await refreshDesignList();
  };
  $('#labPrint').onclick = () => {
    const blob = new Blob([core.printableSVG(lab.design, lab.name)], { type: 'image/svg+xml' });
    lab.helpers.download?.(blob, 'robot-hand-cams-print-me.svg');
  };
  $('#labServo').onclick = () => {
    lab.helpers.download?.(new Blob([core.servoSnippet()], { type: 'text/x-python' }), 'rps_servo.py');
  };
}

export async function openCamLab(helpers = {}) {
  lab.helpers = helpers;
  if (!lab.wired) {
    lab.wired = true;
    await loadCurrent();
    $('#labPoints').value = String(lab.n);
    wireDial();
    wireTools();
  }
  await refreshDesignList().catch(() => {});
  lab.ready = true;
  schedule();
}

export function closeCamLab() { lab.playing = false; cancelAnimationFrame(lab.anim); }

// Exposed for tests.
export const camlabDebug = {
  lab, core, CAM_SCALE, setAngle, tweenTo,
  setDesign: (cams) => { lab.design = { cams: structuredClone(cams) }; lab.n = cams[STRINGS[0].id].length; changed(); },
  check: () => core.checkDesign(lab.design),
};

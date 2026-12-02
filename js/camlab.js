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
  $('#handReadout').innerHTML = STRINGS.map((s) => {
    const c = curls[s.id];
    return `<span style="color:${s.color}">● ${s.name}: ${c >= core.PULLED_AT ? 'pulled 💪' : c <= core.SLACK_AT ? 'slack 〰️' : 'half ' + Math.round(c * 100) + '%'}</span>`;
  }).join('');
  STRINGS.forEach((s) => {
    const svg = $(`.cam-editor[data-s="${s.id}"] svg`);
    if (svg) svg.innerHTML = editorSVG(s);
    const out = $(`.cam-editor[data-s="${s.id}"] .cam-pull`);
    if (out) out.textContent = `Follower radius ${f1(core.followerRadius(lab.design.cams[s.id], lab.theta))} mm → pull ${Math.round(curls[s.id] * 100)}%`;
  });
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
const CAM_Y = 312;
const CAM_X = { A: 655, B: 815 };
const HORN_X = 410;
const BASE_LINE = 472;
const SERVO = { x: 925, y: 248, w: 148, h: 128 };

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

function sagPath(points, sag) {
  // Straight when sag=0; otherwise a downward (or along-normal) mid-bend so slack is visible.
  let d = `M${f1(points[0][0])} ${f1(points[0][1])}`;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1], [x1, y1] = points[i];
    const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const len = Math.hypot(x1 - x0, y1 - y0) || 1;
    // Sag "down" in screen space, plus a tiny sideways bow so vertical runs still show slack.
    const qx = mx + (sag * 0.15 * (y1 - y0)) / len;
    const qy = my + sag * (len > 40 ? 1 : 0.45);
    d += sag < 0.5 ? ` L${f1(x1)} ${f1(y1)}` : ` Q${f1(qx)} ${f1(qy)} ${f1(x1)} ${f1(y1)}`;
  }
  return d;
}

function camOutline(points, cx, cy) {
  return core.outline(points, 96).map(([x, y]) => {
    const phi = Math.atan2(y, x) / RAD, r = Math.hypot(x, y);
    const [wx, wy] = toWorld(r, phi);
    return `${f1(cx + wx)},${f1(cy + wy)}`;
  }).join(' ');
}

function servoSVG() {
  const { x, y, w, h } = SERVO;
  const cx = x + w / 2, cy = y + h / 2;
  // SG90-style body: blue, mounting tabs, output spline on the left attached to the shaft, wires on the right.
  let out = `<g id="servoBody" class="shaft-drag">
    <defs>
      <linearGradient id="servoBlue" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#4da3ff"/><stop offset="45%" stop-color="#1d6fd6"/><stop offset="100%" stop-color="#0b4aaa"/>
      </linearGradient>
      <linearGradient id="servoBlueSide" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stop-color="#0a3e8a"/><stop offset="100%" stop-color="#1d6fd6"/>
      </linearGradient>
    </defs>
    <!-- mounting tabs -->
    <rect x="${x - 6}" y="${y - 18}" width="${w + 12}" height="18" rx="3" fill="url(#servoBlue)" stroke="#06306c" stroke-width="2"/>
    <rect x="${x - 6}" y="${y + h}" width="${w + 12}" height="18" rx="3" fill="url(#servoBlue)" stroke="#06306c" stroke-width="2"/>
    <circle cx="${x + 14}" cy="${y - 9}" r="4.5" fill="#e8f3ff" stroke="#06306c" stroke-width="1.5"/>
    <circle cx="${x + w - 14}" cy="${y - 9}" r="4.5" fill="#e8f3ff" stroke="#06306c" stroke-width="1.5"/>
    <circle cx="${x + 14}" cy="${y + h + 9}" r="4.5" fill="#e8f3ff" stroke="#06306c" stroke-width="1.5"/>
    <circle cx="${x + w - 14}" cy="${y + h + 9}" r="4.5" fill="#e8f3ff" stroke="#06306c" stroke-width="1.5"/>
    <!-- body -->
    <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="url(#servoBlue)" stroke="#06306c" stroke-width="2.5"/>
    <rect x="${x + 8}" y="${y + 8}" width="${w - 16}" height="${h * 0.38}" rx="5" fill="#7ec2ff" opacity=".35"/>
    <!-- output boss on the left, shaft goes into it -->
    <circle cx="${x}" cy="${CAM_Y}" r="22" fill="#dfe9f5" stroke="#06306c" stroke-width="2.5"/>
    <circle cx="${x}" cy="${CAM_Y}" r="13" fill="#1a1a1a"/>
    <circle cx="${x}" cy="${CAM_Y}" r="6" fill="#cfcfcf"/>
    <text x="${cx}" y="${cy - 8}" text-anchor="middle" font-size="22" font-weight="900" fill="#fff" stroke="#06306c" stroke-width="0.6" paint-order="stroke">SERVO</text>
    <text x="${cx}" y="${cy + 18}" text-anchor="middle" font-size="18" font-weight="800" fill="#ffd93d">SG90</text>
    <!-- cable -->
    <path d="M${x + w} ${cy + 18} h14 q10 0 10 14 v28" fill="none" stroke="#1a1a1a" stroke-width="7" stroke-linecap="round"/>
    <path d="M${x + w + 24} ${cy + 60} l-5 18 m5 -18 l0 20 m5 -20 l5 18" fill="none" stroke="#c45c26" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M${x + w + 24} ${cy + 60} m-5 0" fill="none"/>
    <line x1="${x + w + 21}" y1="${cy + 60}" x2="${x + w + 16}" y2="${cy + 80}" stroke="#7a3d16" stroke-width="2.4" stroke-linecap="round"/>
    <line x1="${x + w + 24}" y1="${cy + 60}" x2="${x + w + 24}" y2="${cy + 80}" stroke="#c0392b" stroke-width="2.4" stroke-linecap="round"/>
    <line x1="${x + w + 27}" y1="${cy + 60}" x2="${x + w + 32}" y2="${cy + 80}" stroke="#f0a202" stroke-width="2.4" stroke-linecap="round"/>
  </g>`;
  return out;
}

function hornSVG() {
  const cx = HORN_X, cy = CAM_Y, arm = 78;
  const a = lab.theta * RAD;
  const hx = cx + Math.cos(a) * arm, hy = cy - Math.sin(a) * arm;
  // Fixed 0/90/180 marks around the horn (like a servo tester dial).
  let marks = '';
  for (const t of TARGETS) {
    const ta = t.angle * RAD, on = Math.round(lab.theta) === t.angle;
    const mx = cx + Math.cos(ta) * 108, my = cy - Math.sin(ta) * 108;
    marks += `<circle cx="${f1(mx)}" cy="${f1(my)}" r="${on ? 16 : 13}" fill="${on ? '#ffd93d' : '#fff'}" stroke="#1d6fd6" stroke-width="2.5"/>
      <text x="${f1(mx)}" y="${f1(my + 6)}" text-anchor="middle" font-size="16">${t.emoji}</text>
      <text x="${f1(mx)}" y="${f1(my + (t.angle === 90 ? -22 : 28))}" text-anchor="middle" font-size="11" font-weight="800" fill="#1d6fd6">${t.angle}°</text>`;
  }
  // 4-arm (plus) servo horn, rotated with the shaft. The long-arm tip is the drag handle.
  const arms = [0, 90, 180, 270].map((deg) => {
    const long = deg % 180 === 0 ? 78 : 48;
    const w = deg % 180 === 0 ? 16 : 13;
    return `<rect x="${-w / 2}" y="${-long}" width="${w}" height="${long + 8}" rx="7" transform="rotate(${-lab.theta + deg})" fill="#f4f7fb" stroke="#1a1a1a" stroke-width="1.8"/>
      <circle r="3.2" transform="rotate(${-lab.theta + deg}) translate(0 ${-long + 10})" fill="none" stroke="#1a1a1a" stroke-width="1.4"/>
      <circle r="3.2" transform="rotate(${-lab.theta + deg}) translate(0 ${-long + 24})" fill="none" stroke="#1a1a1a" stroke-width="1.4"/>`;
  }).join('');
  const arrow = `
    <path d="M${cx + 36} ${cy - 54} A64 64 0 0 1 ${cx + 64} ${cy - 14}" fill="none" stroke="#1d6fd6" stroke-width="3" marker-end="url(#arrowHead)"/>
    <text x="${cx + 78}" y="${cy - 40}" font-size="13" font-weight="800" fill="#1d6fd6">turn</text>`;
  return `<g class="horn-drag" data-drag="horn">
    ${marks}
    <g transform="translate(${cx} ${cy})">${arms}
      <circle r="14" fill="#1d6fd6" stroke="#06306c" stroke-width="2"/>
      <circle r="5" fill="#e8f3ff"/>
    </g>
    <circle id="dialCenter" cx="${cx}" cy="${cy}" r="2" fill="none"/>
    <circle class="dial-handle" cx="${f1(hx)}" cy="${f1(hy)}" r="12" fill="#1d6fd6" stroke="#fff" stroke-width="3"/>
    ${arrow}
    <text x="${cx}" y="${cy + 112}" text-anchor="middle" font-size="22" font-weight="900" fill="#0b4aaa">${Math.round(lab.theta)}°</text>
  </g>`;
}

function camsAndFollowers(curls) {
  let out = '';
  // Shaft through horn, both cams, into the servo boss
  out += `<line class="shaft-drag" x1="${HORN_X - 18}" y1="${CAM_Y}" x2="${SERVO.x}" y2="${CAM_Y}" stroke="#8a93a6" stroke-width="10" stroke-linecap="round"/>
    <line class="shaft-drag" x1="${HORN_X - 18}" y1="${CAM_Y}" x2="${SERVO.x}" y2="${CAM_Y}" stroke="#d9dee8" stroke-width="4" stroke-linecap="round"/>`;
  for (const s of STRINGS) {
    const cx = CAM_X[s.id], cy = CAM_Y, pts = lab.design.cams[s.id];
    const r = core.followerRadius(pts, lab.theta);
    const fy = cy - r;
    const curl = curls[s.id];
    out += `<g class="shaft-drag cam-disc" data-cam="${s.id}">
      <polygon points="${camOutline(pts, cx, cy)}" fill="#deb47a" stroke="${s.color}" stroke-width="2.4" stroke-linejoin="round"/>
      <circle cx="${cx}" cy="${cy}" r="6" fill="#f4f7fb" stroke="#555" stroke-width="1.6"/>
      <text x="${cx}" y="${cy + r + 22}" text-anchor="middle" font-size="15" font-weight="900" fill="${s.color}">Cam ${s.id}</text>
    </g>`;
    // Vertical guide + follower riding the cam. String ties to the follower ring; length from the
    // base pulley up to the follower equals (BASE_LINE - (CAM_Y - r)), so Δlength = Δradius.
    out += `<g class="follower-${s.id}">
      <rect x="${cx - 11}" y="${cy - 78}" width="22" height="${f1((cy - 16) - (cy - 78))}" rx="4" fill="none" stroke="#9aa3b5" stroke-width="2" stroke-dasharray="3 3"/>
      <line x1="${cx}" y1="${fy}" x2="${cx}" y2="${fy - 26}" stroke="#555" stroke-width="6" stroke-linecap="round"/>
      <circle class="follower-${s.id}" cx="${cx}" cy="${fy}" r="7" fill="#fff" stroke="#333" stroke-width="2"/>
      <circle cx="${cx}" cy="${f1(fy - 26)}" r="6" fill="#fff" stroke="${s.color}" stroke-width="3"/>
      <text x="${cx + 16}" y="${f1(fy - 28)}" font-size="12" font-weight="800" fill="#333">follower ${s.id}</text>
    </g>`;
    // Base pulley under this cam
    out += `<circle cx="${cx}" cy="${BASE_LINE}" r="8" fill="#fff" stroke="${s.color}" stroke-width="3"/>
      <circle cx="${cx}" cy="${BASE_LINE}" r="2.5" fill="${s.color}"/>`;
    const tight = curl >= core.PULLED_AT;
    const slack = curl <= core.SLACK_AT;
    const label = tight ? 'tight 💪' : slack ? 'slack 〰️' : `${Math.round(curl * 100)}%`;
    const pullMm = (r - core.R_REST);
    out += `<g class="tension tension-${s.id}">
      <rect x="${cx - 48}" y="${BASE_LINE + 16}" width="96" height="22" rx="11" fill="${tight ? s.color : '#fff'}" stroke="${s.color}" stroke-width="2"/>
      <text x="${cx}" y="${BASE_LINE + 32}" text-anchor="middle" font-size="12" font-weight="800" fill="${tight ? '#fff' : s.color}">${label} ${pullMm >= 0 ? '+' : ''}${f1(pullMm)} mm</text>
    </g>`;
  }
  return out;
}

function connectedStrings(curls, hand) {
  // For each string: finger tips → palm guides → wrist eyelet → along the base →
  // pulley under that cam → up to the follower ring. Slack sags on the long base run.
  // Extra path length when the follower rises is exactly Δr (1 scene unit = 1 mm).
  let out = '';
  STRINGS.forEach((s, i) => {
    const curl = curls[s.id];
    const sag = (1 - curl) * 22;
    const thick = 2.4 + curl * 1.4;
    const glow = curl >= core.PULLED_AT ? `filter="url(#glow${s.id})"` : '';
    const cx = CAM_X[s.id];
    const r = core.followerRadius(lab.design.cams[s.id], lab.theta);
    const ring = [cx, CAM_Y - r - 26];
    const pulley = [cx, BASE_LINE];
    const eye = hand.eyelets[s.id];
    const baseJoin = [eye[0] + 40 + i * 8, BASE_LINE]; // drop to the channel, then run right
    // Finger branches (in the hand)
    for (const fname of s.fingers) {
      const tip = hand.tips[fname];
      const mid = hand.guides[fname];
      out += `<path class="string-finger string-${s.id}" d="${sagPath([tip, mid, eye], sag * 0.35)}" fill="none" stroke="${s.color}" stroke-width="${f1(thick)}" stroke-linecap="round" stroke-linejoin="round" opacity=".95" ${glow}/>`;
      out += `<circle cx="${f1(tip[0])}" cy="${f1(tip[1])}" r="3.4" fill="${s.color}"/>`;
    }
    // Continuous run from the wrist eyelet, along the base, over the pulley, up to the follower.
    const run = [eye, [eye[0], BASE_LINE], [cx, BASE_LINE], ring];
    out += `<path class="string-run string-${s.id}" d="${sagPath(run, sag)}" fill="none" stroke="${s.color}" stroke-width="${f1(thick)}" stroke-linecap="round" stroke-linejoin="round" opacity=".95" ${glow}/>`;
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
  const svg = `<g id="cardboardHand" transform="translate(${HAND_OX} ${HAND_OY})">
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
    <filter id="glowA"><feDropShadow dx="0" dy="0" stdDeviation="2.2" flood-color="#e63946"/></filter>
    <filter id="glowB"><feDropShadow dx="0" dy="0" stdDeviation="2.2" flood-color="#1d7bf2"/></filter>
    <marker id="arrowHead" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto">
      <polygon points="0 0, 8 4, 0 8" fill="#1d6fd6"/>
    </marker>
  </defs>`;
  const bench = `<g id="bench">
    <rect x="40" y="${BASE_LINE - 8}" width="1040" height="66" rx="10" fill="url(#wood)" stroke="#b8864a" stroke-width="2.5"/>
    <text x="80" y="${BASE_LINE + 46}" font-size="13" font-weight="700" fill="#8a5a22">workbench — strings run along here to the cams</text>
  </g>`;
  return `${defs}
    ${bench}
    ${hand.svg}
    ${camsAndFollowers(curls)}
    ${servoSVG()}
    ${hornSVG()}
    ${connectedStrings(curls, hand)}
    <text x="560" y="28" text-anchor="middle" font-size="16" font-weight="800" fill="#3b3f5c">Drag the white servo horn (or the shaft / cams) to turn the SG90 ▸</text>`;
}

// --- cam editor (what you see = the cam right now, follower on top) ---
const pt = ([x, y]) => `${f1(x)},${f1(y)}`;
const toWorld = (r, phiDeg) => { const a = (phiDeg + lab.theta) * RAD; return [r * Math.cos(a), -r * Math.sin(a)]; };

function editorSVG(s) {
  const pts = lab.design.cams[s.id];
  const n = pts.length;
  let out = '';
  out += `<circle r="${core.PULLED_RADIUS}" fill="none" stroke="${s.color}" stroke-width="0.8" stroke-dasharray="3 2" opacity=".7"/>
    <circle r="${core.SLACK_RADIUS}" fill="none" stroke="#22a55a" stroke-width="0.8" stroke-dasharray="3 2" opacity=".8"/>
    <text x="${core.PULLED_RADIUS * 0.72}" y="${core.PULLED_RADIUS * 0.72 + 6}" font-size="4.5" fill="${s.color}" font-weight="700">pull line</text>
    <text x="${core.SLACK_RADIUS * 0.5}" y="${core.SLACK_RADIUS * 0.5 + 9}" font-size="4.5" fill="#22a55a" font-weight="700">slack line</text>`;
  const shape = core.outline(pts, 120).map(([x, y]) => {
    const phi = Math.atan2(y, x) / RAD, r = Math.hypot(x, y);
    return pt(toWorld(r, phi));
  }).join(' ');
  out += `<polygon points="${shape}" fill="#deb47a" fill-opacity=".9" stroke="${s.color}" stroke-width="1.6" stroke-linejoin="round"/>`;
  // target zones on the cam (they turn with it); labels drawn last so nothing hides them
  let labels = '';
  for (const t of TARGETS) {
    const phi = core.contactAngle(t.angle);
    const big = !!t.want[s.id];
    const [x1, y1] = toWorld(6, phi), [x2, y2] = toWorld(core.R_MAX + 4, phi), [lx, ly] = toWorld(core.R_MAX + 12, phi);
    out += `<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="${big ? s.color : '#22a55a'}" stroke-width="0.9" stroke-dasharray="1.5 1.5"/>`;
    labels += `<text x="${f1(lx)}" y="${f1(ly + 2)}" text-anchor="middle" font-size="7">${t.emoji}</text>
      <text x="${f1(lx)}" y="${f1(ly + 8)}" text-anchor="middle" font-size="4" font-weight="800" fill="${big ? s.color : '#22a55a'}">${big ? 'big' : 'small'}</text>`;
  }
  out += `<circle r="${core.SHAFT_HOLE_MM / 2}" fill="#fff" stroke="#555" stroke-width="0.8"/>`;
  // control points
  if (lab.mode === 'points') {
    pts.forEach((r, i) => {
      const [x, y] = toWorld(r, (i * 360) / n);
      out += `<circle class="cp" data-i="${i}" cx="${f1(x)}" cy="${f1(y)}" r="${n > 24 ? 2.6 : 3.4}" fill="#fff" stroke="${s.color}" stroke-width="1.4"/>`;
    });
  }
  // follower on top
  const r = core.followerRadius(pts, lab.theta);
  out += `<rect x="-2.5" y="-84" width="5" height="${f1(84 - r - 3)}" fill="#777" rx="1.5"/>
    <circle cx="0" cy="${f1(-r - 3)}" r="3" fill="#fff" stroke="#333" stroke-width="1"/>
    <line x1="0" y1="-84" x2="-26" y2="-84" stroke="${s.color}" stroke-width="1.6"/>
    <text x="4" y="-78" font-size="5" font-weight="800" fill="#333">follower</text>`;
  return out + `<g paint-order="stroke" stroke="#fff" stroke-width="1.6">${labels}</g>`;
}

function buildEditors() {
  const box = $('#camEditors');
  box.innerHTML = '';
  for (const s of STRINGS) {
    const div = document.createElement('div');
    div.className = 'cam-editor';
    div.dataset.s = s.id;
    div.style.setProperty('--c', s.color);
    div.innerHTML = `<div class="ce-title"><b>Cam ${s.id}</b> pulls <b>${s.label}</b></div>
      <svg viewBox="-75 -90 150 165" class="cam-svg" role="img" aria-label="Cam ${s.id} editor"></svg>
      <div class="cam-pull"></div>
      <button class="small-btn cam-reset">⭕ Make round again</button>`;
    $('.cam-reset', div).onclick = () => { lab.design.cams[s.id] = core.circleProfile(lab.n); changed(); };
    wireEditor($('svg', div), s);
    box.appendChild(div);
  }
}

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

function wireEditor(svg, s) {
  let drag = null;
  svg.addEventListener('pointerdown', (e) => {
    const p = svgPoint(svg, e);
    const pts = lab.design.cams[s.id], n = pts.length;
    if (lab.mode === 'draw') {
      drag = { kind: 'draw' };
    } else {
      let best = -1, bd = 12;
      pts.forEach((r, i) => {
        const [x, y] = toWorld(r, (i * 360) / n);
        const d = Math.hypot(x - p.x, y - p.y);
        if (d < bd) { bd = d; best = i; }
      });
      if (best < 0) return;
      drag = { kind: 'point', i: best };
    }
    e.preventDefault();
    svg.setPointerCapture(e.pointerId);
    move(e);
  });
  const move = (e) => {
    if (!drag) return;
    const p = svgPoint(svg, e);
    const r = Math.hypot(p.x, p.y);
    if (drag.kind === 'point') setRadius(s.id, drag.i, r);
    else {
      const n = lab.design.cams[s.id].length;
      const phi = Math.atan2(-p.y, p.x) / RAD - lab.theta;
      const i = ((Math.round(phi / (360 / n)) % n) + n) % n;
      setRadius(s.id, i, r);
    }
    drag.moved = true;
    schedule();
  };
  svg.addEventListener('pointermove', move);
  const end = () => { if (drag?.moved) { lab.tries++; changed(); } drag = null; };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
}

function changed() { autosave(); schedule(); }

// ---------- wiring ----------
function wireDial() {
  const svg = $('#sceneSvg');
  if (!svg) return;
  let mode = null; // 'horn' | 'shaft'
  const hornCenter = () => ({ x: HORN_X, y: CAM_Y });
  const angleAt = (e) => {
    const p = svgPoint(svg, e);
    const c = hornCenter();
    let a = Math.atan2(-(p.y - c.y), p.x - c.x) / RAD;
    if (a < -90) a = 180; else if (a < 0) a = 0;
    return a;
  };
  svg.addEventListener('pointerdown', (e) => {
    const t = e.target.closest?.('[data-drag="horn"], .horn-drag, .dial-handle, .shaft-drag, .cam-disc, #servoBody');
    if (!t) return;
    const horn = t.closest?.('.horn-drag, .dial-handle') || t.classList?.contains('dial-handle') || t.getAttribute?.('data-drag') === 'horn';
    mode = horn && !t.classList?.contains('shaft-drag') && !t.closest?.('.shaft-drag, .cam-disc, #servoBody') ? 'horn'
      : (t.closest?.('.horn-drag, [data-drag="horn"]') && !t.closest?.('.shaft-drag')) ? 'horn' : 'shaft';
    // Prefer horn-style angular drag when the pointer starts on the horn / handle.
    if (t.closest?.('.horn-drag') || t.classList?.contains('dial-handle')) mode = 'horn';
    else mode = 'shaft';
    if (mode === 'shaft') mode = { kind: 'shaft', x: e.clientX, t: lab.theta };
    else mode = { kind: 'horn' };
    svg.setPointerCapture(e.pointerId);
    e.preventDefault();
    if (mode.kind === 'horn') { cancelAnimationFrame(lab.anim); setAngle(angleAt(e), { magnet: true }); }
  });
  svg.addEventListener('pointermove', (e) => {
    if (!mode) return;
    cancelAnimationFrame(lab.anim);
    if (mode.kind === 'horn') setAngle(angleAt(e), { magnet: true });
    else setAngle(mode.t + (e.clientX - mode.x) * 0.6, { magnet: true });
  });
  const end = () => { if (mode) { mode = null; snapNearest(); } };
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
    buildEditors();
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
  lab, core, setAngle, tweenTo,
  setDesign: (cams) => { lab.design = { cams: structuredClone(cams) }; lab.n = cams[STRINGS[0].id].length; changed(); },
  check: () => core.checkDesign(lab.design),
};

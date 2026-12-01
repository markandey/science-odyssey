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
  $('#handSvg').innerHTML = handSVG(curls);
  $('#shaftSvg').innerHTML = shaftSVG();
  $('#dialSvg').innerHTML = dialSVG();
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

// --- cardboard hand ---
const FINGERS = {
  index: { x: 96, len: 112, w: 30 },
  middle: { x: 132, len: 124, w: 31 },
  ring: { x: 168, len: 114, w: 30 },
  pinky: { x: 202, len: 88, w: 26 },
};
const stringOf = (finger) => STRINGS.find((s) => s.fingers.includes(finger));
const BASE_Y = 178;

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
  const ang = -52 + curl * 92; // degrees from vertical; + = toward palm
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

function stringPath(points, curl) {
  // tight string = straight; slack string sags (wavy)
  const sag = (1 - curl) * 10;
  let d = `M${f1(points[0][0])} ${f1(points[0][1])}`;
  for (let i = 1; i < points.length; i++) {
    const [x0, y0] = points[i - 1], [x1, y1] = points[i];
    d += ` Q${f1((x0 + x1) / 2 + sag)} ${f1((y0 + y1) / 2)} ${f1(x1)} ${f1(y1)}`;
  }
  return d;
}

function handSVG(curls) {
  const defs = `<defs>
    <pattern id="cardboard" width="7" height="7" patternUnits="userSpaceOnUse">
      <rect width="7" height="7" fill="#d9ae72"/><rect width="3" height="7" fill="#d1a465"/>
    </pattern>
    <filter id="soft"><feDropShadow dx="0" dy="3" stdDeviation="3" flood-opacity=".25"/></filter>
  </defs>`;
  const palm = `<path d="M70 196 Q70 172 94 172 L210 172 Q232 172 232 196 L232 280 Q232 312 196 318 L196 372 L106 372 L106 318 Q70 312 70 280 Z"
      fill="url(#cardboard)" stroke="#7a4f1f" stroke-width="3" filter="url(#soft)"/>`;
  const thumb = thumbSVG(curls[stringOf('thumb').id]);
  const fingers = Object.keys(FINGERS).map((n) => ({ n, ...fingerSVG(n, curls[stringOf(n).id]) }));
  const eyelet = (s, i) => [140 + i * 22, 362];
  let strings = '';
  STRINGS.forEach((s, i) => {
    const [ex, ey] = eyelet(s, i);
    for (const fname of s.fingers) {
      const tip = fname === 'thumb' ? thumb.tip : fingers.find((f) => f.n === fname).tip;
      const base = fname === 'thumb' ? [100, 286] : [FINGERS[fname].x, 300];
      strings += `<path d="${stringPath([tip, base, [ex, ey]], curls[s.id])}" fill="none" stroke="${s.color}" stroke-width="2.6" stroke-linecap="round" opacity=".9"/>`;
      strings += `<circle cx="${f1(tip[0])}" cy="${f1(tip[1])}" r="3.5" fill="${s.color}"/>`;
    }
    strings += `<circle cx="${ex}" cy="${ey}" r="5" fill="#fff" stroke="${s.color}" stroke-width="3"/>
      <line x1="${ex}" y1="${ey}" x2="${ex}" y2="392" stroke="${s.color}" stroke-width="3"/>
      <text x="${ex}" y="404" text-anchor="middle" font-size="12" font-weight="800" fill="${s.color}">${s.id}</text>`;
  });
  return `${defs}${palm}${fingers.map((f) => f.svg).join('')}${thumb.svg}${strings}
    <text x="150" y="250" text-anchor="middle" font-size="12" fill="#7a4f1f" opacity=".6" font-weight="700">cardboard</text>`;
}

// --- 3D-ish shaft with cams (oblique projection) ---
const P = (x, y, z) => [x * 0.95 + z * 0.62, -y * 0.95 - z * 0.36];
const pt = ([x, y]) => `${f1(x)},${f1(y)}`;

function camLayer(points, z, fill, stroke) {
  const pts = core.outline(points, 72).map(([x, y]) => {
    const a = Math.atan2(y, x) + lab.theta * RAD, r = Math.hypot(x, y);
    return pt(P(r * Math.cos(a), r * Math.sin(a), z));
  }).join(' ');
  return `<polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>`;
}

function shaftSVG() {
  const zs = STRINGS.map((_, i) => i * 85);
  const zEnd = zs[zs.length - 1] + 70;
  let out = '';
  // motor (far end)
  const m = [[-26, -26], [26, -26], [26, 26], [-26, 26]];
  out += `<polygon points="${m.map(([x, y]) => pt(P(x, y, zEnd + 40))).join(' ')}" fill="#3b3f5c"/>`;
  out += `<polygon points="${m.map(([x, y]) => pt(P(x, y, zEnd))).join(' ')}" fill="#555a80" stroke="#2b2f48" stroke-width="2"/>`;
  out += `<text x="${pt(P(0, -45, zEnd)).split(',')[0]}" y="${pt(P(0, -45, zEnd)).split(',')[1]}" text-anchor="middle" font-size="12" font-weight="800" fill="#3b3f5c">motor</text>`;
  // shaft
  const [sx0, sy0] = P(0, 0, -20), [sx1, sy1] = P(0, 0, zEnd);
  out += `<line x1="${f1(sx0)}" y1="${f1(sy0)}" x2="${f1(sx1)}" y2="${f1(sy1)}" stroke="#8d93ab" stroke-width="8" stroke-linecap="round"/>`;
  // cams far → near
  for (let i = STRINGS.length - 1; i >= 0; i--) {
    const s = STRINGS[i], z = zs[i], pts = lab.design.cams[s.id];
    for (let k = 4; k >= 1; k--) out += camLayer(pts, z + k * 2.5, '#b8874a', '#8a5f2c');
    out += camLayer(pts, z, '#deb47a', s.color);
    const r = core.followerRadius(pts, lab.theta);
    const [fx, fy] = P(0, r, z), [tx, ty] = P(0, 78, z);
    out += `<line x1="${f1(fx)}" y1="${f1(fy)}" x2="${f1(tx)}" y2="${f1(ty)}" stroke="#666" stroke-width="5" stroke-linecap="round"/>
      <circle cx="${f1(fx)}" cy="${f1(fy)}" r="5" fill="#fff" stroke="#444" stroke-width="2"/>
      <circle cx="${f1(tx)}" cy="${f1(ty)}" r="7" fill="#fff" stroke="${s.color}" stroke-width="3"/>
      <path d="M${f1(tx)} ${f1(ty - 7)} q -30 -25 -70 -30" fill="none" stroke="${s.color}" stroke-width="3"/>
      <text x="${f1(tx - 78)}" y="${f1(ty - 40)}" font-size="13" font-weight="900" fill="${s.color}">${s.id}</text>`;
  }
  const [hx, hy] = P(0, 0, -20);
  out += `<circle cx="${f1(hx)}" cy="${f1(hy)}" r="5" fill="#8d93ab"/>`;
  return out;
}

// --- servo-style dial ---
function dialSVG() {
  let out = `<path d="M-95 0 A95 95 0 0 1 95 0" fill="none" stroke="#e5defc" stroke-width="22" stroke-linecap="round"/>`;
  for (const t of TARGETS) {
    const a = t.angle * RAD, on = Math.round(lab.theta) === t.angle;
    const [x, y] = [Math.cos(a) * 95, -Math.sin(a) * 95];
    out += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${on ? 15 : 12}" fill="${on ? '#ffd93d' : '#fff'}" stroke="#5b4bff" stroke-width="2"/>
      <text x="${f1(x)}" y="${f1(y + 5)}" text-anchor="middle" font-size="14">${t.emoji}</text>`;
  }
  const a = lab.theta * RAD;
  out += `<line x1="0" y1="0" x2="${f1(Math.cos(a) * 72)}" y2="${f1(-Math.sin(a) * 72)}" stroke="#5b4bff" stroke-width="10" stroke-linecap="round"/>
    <circle cx="${f1(Math.cos(a) * 72)}" cy="${f1(-Math.sin(a) * 72)}" r="13" fill="#5b4bff" stroke="#fff" stroke-width="3" class="dial-handle"/>
    <circle cx="0" cy="0" r="12" fill="#3b3f5c"/>`;
  return out;
}

// --- cam editor (what you see = the cam right now, follower on top) ---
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
  const svg = $('#dialSvg');
  let on = false;
  const set = (e) => {
    const p = svgPoint(svg, e);
    let a = Math.atan2(-p.y, p.x) / RAD;
    if (a < -90) a = 180; else if (a < 0) a = 0;
    cancelAnimationFrame(lab.anim);
    setAngle(a, { magnet: true });
  };
  svg.addEventListener('pointerdown', (e) => { on = true; svg.setPointerCapture(e.pointerId); set(e); e.preventDefault(); });
  svg.addEventListener('pointermove', (e) => on && set(e));
  const end = () => { if (on) { on = false; snapNearest(); } };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);

  const sh = $('#shaftSvg');
  let start = null;
  sh.addEventListener('pointerdown', (e) => { start = { x: e.clientX, t: lab.theta }; sh.setPointerCapture(e.pointerId); e.preventDefault(); });
  sh.addEventListener('pointermove', (e) => { if (start) { cancelAnimationFrame(lab.anim); setAngle(start.t + (e.clientX - start.x) * 0.6, { magnet: true }); } });
  const shEnd = () => { if (start) { start = null; snapNearest(); } };
  sh.addEventListener('pointerup', shEnd);
  sh.addEventListener('pointercancel', shEnd);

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

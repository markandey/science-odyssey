// Science Odyssey · AI Gesture Lab — main UI.
/* global tf, confetti */
import { MODES, extractFeatures } from './features.js';
import * as db from './db.js';
import { trainModel, exportWeights, importWeights, predict } from './model.js';
import { buildPiZip, downloadBlob, slugify } from './export.js';
import { openCamLab, closeCamLab, camlabDebug } from './camlab.js';
import { getLandmarker, preloadLandmarker, detect, startCamera, stopCamera, drawLandmarks } from './vision.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];

const EMOJIS = ['👍', '👎', '👋', '✌️', '✊', '🖐️', '👌', '🤘', '👉', '🤙', '🙌', '🧍', '🕺', '💃', '🤸', '🙆', '🧘', '🦸', '🐶', '🐱', '🦄', '🚀', '⭐', '🌈', '⚽', '🎸', '🍕', '❤️', '🔥', '😀'];
const COLORS = ['#ff5f6d', '#4d96ff', '#22c55e', '#f59e0b', '#a855f7', '#ec4899'];
const MIN_SAMPLES = 10;
const SAMPLE_EVERY_MS = 70;
const MAX_CLASSES = 6;
const STARTERS = {
  hand: [['Thumbs up', '👍'], ['Open hand', '🖐️']],
  pose: [['Arms up', '🙌'], ['Standing', '🧍']],
};

const state = {
  project: null, step: 'collect', stream: null, landmarker: null, loopOn: false, bootId: 0,
  cam: { status: 'off' }, ai: { status: 'off' }, aiToken: null, detectErrors: 0,
  lastVideoTime: -1, recordingId: null, lastSampleAt: 0, lastFeatures: null,
  model: null, probsHistory: [], lastWinner: null, lastPartyAt: 0, sound: true, training: false,
};

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const cleanName = (s) => (s || '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 30);

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}

// ---------- sound (WebAudio, no files needed) ----------
let audioCtx;
function beep(notes = [523, 659, 784], dur = 0.09) {
  if (!state.sound) return;
  try {
    audioCtx ??= new (window.AudioContext || window.webkitAudioContext)();
    notes.forEach((f, i) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'triangle'; o.frequency.value = f;
      const t0 = audioCtx.currentTime + i * dur;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur * 1.8);
      o.connect(g).connect(audioCtx.destination);
      o.start(t0); o.stop(t0 + dur * 2);
    });
  } catch (_) { /* sound is optional */ }
}

// ---------- screens + hash routes ----------
// #/ home  ·  #/ai last AI project or home AI section  ·  #/setup
// #/project/:id/:step  ·  #/lab Cam Lab (robot hand)
const LAST_PROJECT_KEY = 'so-last-project';
let applyingRoute = false;
let routeGen = 0;

function normalizeHash(h) {
  let s = (h || '').replace(/^#/, '').replace(/^\/+|\/+$/g, '');
  return s ? '#/' + s : '#/';
}
function hashParts() {
  const s = normalizeHash(location.hash).slice(2); // drop "#/"
  return s ? s.split('/').filter(Boolean) : [];
}
function setHash(path, { replace = false } = {}) {
  const hash = normalizeHash(path);
  if (location.hash === hash) return;
  applyingRoute = true;
  if (replace) history.replaceState(null, '', hash);
  else history.pushState(null, '', hash);
  applyingRoute = false;
}
function go(path) {
  const hash = normalizeHash(path);
  if (normalizeHash(location.hash) !== hash) {
    applyingRoute = true;
    history.pushState(null, '', hash);
    applyingRoute = false;
  }
  applyRoute();
}
function onRouteChange() {
  if (!applyingRoute) applyRoute();
}

function syncNav() {
  const parts = hashParts();
  const page = parts[0] || 'home';
  const onLab = page === 'lab' || page === 'camlab' || page === 'robot';
  const onAi = page === 'ai' || page === 'setup' || page === 'project';
  const onHome = !onLab && !onAi;
  const map = { home: onHome, ai: onAi, lab: onLab };
  $$('.nav-link').forEach((a) => {
    const on = !!map[a.dataset.nav];
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

function show(screen, { fromRoute = false, scroll = true } = {}) {
  const goingProject = screen === 'project';
  const goingLab = screen === 'camlab';
  const wasProject = !$('#screen-project').hidden;
  const wasLab = !$('#screen-camlab').hidden;
  if (wasProject && !goingProject) leaveProject();
  if (wasLab && !goingLab) closeCamLab();
  $$('.screen').forEach((el) => { el.hidden = el.id !== `screen-${screen}`; });
  if (!fromRoute) {
    if (screen === 'home') setHash('#/');
    else if (screen === 'setup') setHash('#/setup');
    else if (screen === 'camlab') setHash('#/lab');
  }
  syncNav();
  if (scroll) window.scrollTo(0, 0);
}

async function fillProjectList() {
  const projects = await db.listProjects();
  const list = $('#projectList');
  list.innerHTML = '';
  $('#noProjects').hidden = projects.length > 0;
  for (const p of projects) {
    const card = document.createElement('div');
    card.className = 'project-card';
    const samples = p.classes.reduce((n, c) => n + c.samples.length, 0);
    card.innerHTML = `
      <div class="emojis"></div><b></b>
      <small>${MODES[p.mode].emoji} ${MODES[p.mode].label} · ${p.classes.length} classes · ${samples} examples ${p.weights ? '· 🧠 trained' : ''}</small>
      <div class="row"><button class="open">▶️ Open</button><button class="del" title="Delete">🗑️</button></div>`;
    $('.emojis', card).textContent = p.classes.map((c) => c.emoji).join('');
    $('b', card).textContent = p.name;
    $('.open', card).onclick = () => openProject(p.id);
    $('.del', card).onclick = async () => {
      if (confirm(`Delete "${p.name}" forever? 🗑️`)) {
        await db.deleteProject(p.id);
        try {
          if (localStorage.getItem(LAST_PROJECT_KEY) === p.id) localStorage.removeItem(LAST_PROJECT_KEY);
        } catch (_) { /* ignore */ }
        if (!$('#screen-home').hidden) await fillProjectList();
        else await renderHome();
      }
    };
    list.appendChild(card);
  }
  if (projects[0]) setTimeout(() => preloadLandmarker(projects[0].mode), 1500);
  return projects;
}

async function renderHome(opts = {}) {
  show('home', { fromRoute: !!opts.fromRoute, scroll: opts.scroll !== false });
  await fillProjectList();
  if (opts.scrollToAi) {
    $('#section-ai')?.scrollIntoView({ behavior: opts.smooth === false ? 'auto' : 'smooth', block: 'start' });
  }
}

async function openLab(opts = {}) {
  show('camlab', { fromRoute: !!opts.fromRoute });
  await openCamLab({ toast, beep, download: downloadBlob });
}

async function applyRoute() {
  const gen = ++routeGen;
  const parts = hashParts();
  const page = parts[0] || 'home';
  if (page === 'home') {
    await renderHome({ fromRoute: true });
  } else if (page === 'ai') {
    let last = null;
    try { last = localStorage.getItem(LAST_PROJECT_KEY); } catch (_) { /* ignore */ }
    const p = last ? await db.getProject(last) : null;
    if (p) {
      setHash(`#/project/${p.id}/${p.weights ? 'test' : 'collect'}`, { replace: true });
      await openProject(p.id, { fromRoute: true });
    } else {
      await renderHome({ fromRoute: true, scroll: false, scrollToAi: true, smooth: false });
    }
    if (gen !== routeGen) return;
  } else if (page === 'setup') {
    $('#projectName').value = $('#projectName').value || '';
    show('setup', { fromRoute: true });
    $('#projectName').focus();
  } else if (page === 'project' && parts[1]) {
    const step = ['collect', 'train', 'test', 'pi'].includes(parts[2]) ? parts[2] : undefined;
    await openProject(parts[1], { step, fromRoute: true });
  } else if (page === 'lab' || page === 'camlab' || page === 'robot') {
    await openLab({ fromRoute: true });
  } else {
    setHash('#/', { replace: true });
    await renderHome({ fromRoute: true });
  }
  syncNav();
}

function newProject(mode, name) {
  return {
    id: uid(), name: cleanName(name) || `My ${MODES[mode].label} AI`, mode, createdAt: Date.now(), updatedAt: Date.now(),
    classes: STARTERS[mode].map(([n, e], i) => ({ id: uid(), name: n, emoji: e, color: COLORS[i], samples: [] })),
    weights: null, trainInfo: null,
  };
}

// ---------- project workspace ----------
async function openProject(id, { step, fromRoute = false } = {}) {
  const already = state.project?.id === id && !$('#screen-project').hidden;
  if (already) {
    if (step) setStep(step, { fromRoute });
    else if (!fromRoute) setHash(`#/project/${id}/${state.step}`);
    return state.project;
  }
  const p = await db.getProject(id);
  if (!p) {
    try { if (localStorage.getItem(LAST_PROJECT_KEY) === id) localStorage.removeItem(LAST_PROJECT_KEY); } catch (_) { /* ignore */ }
    if (!fromRoute) return renderHome();
    setHash('#/', { replace: true });
    return renderHome({ fromRoute: true });
  }
  if (!$('#screen-project').hidden) leaveProject();
  state.project = p;
  state.model?.dispose?.();
  state.model = p.weights ? importWeights(p.weights) : null;
  try { localStorage.setItem(LAST_PROJECT_KEY, p.id); } catch (_) { /* ignore */ }
  show('project', { fromRoute: true });
  $('#projectTitle').textContent = p.name;
  $('#projectMode').textContent = `${MODES[p.mode].emoji} ${MODES[p.mode].label}`;
  renderClasses();
  const next = step || (p.weights ? 'test' : 'collect');
  setStep(next, { fromRoute: true });
  if (!fromRoute) setHash(`#/project/${p.id}/${next}`);
  else if (!step) setHash(`#/project/${p.id}/${next}`, { replace: true });
  return p;
}

function leaveProject() {
  state.bootId++; // cancels any camera start still in progress
  stopRecording();
  stopCamera(state.stream);
  state.stream = null;
  state.cam = { status: 'off' };
  state.loopOn = false;
}

// ----- camera + AI readiness -----
// Camera and AI model start in parallel and are tracked separately, so the kids get
// a precise message ("Getting ready…" vs "Allow the camera") instead of a generic error.
const CAM_TEXT = {
  denied: ['🙈 I need permission to use the camera!', 'Click the 🔒 or 📷 icon next to the web address, choose “Allow” for Camera, then press Try again.'],
  nocamera: ['📷 I can’t find a camera.', 'Plug in a webcam (or switch it on), then press Try again.'],
  busy: ['📷 Another app is using the camera.', 'Close Zoom, Meet, FaceTime, Camera or other tabs that use it, then press Try again.'],
  insecure: ['🔒 The camera only works on a safe page.', 'Open this app from an https:// address (or http://localhost).'],
  nosignal: ['📷 The camera is on but sends no picture.', 'Check the camera’s privacy cover or switch, then press Try again.'],
  ended: ['📷 The camera stopped.', 'Maybe it was unplugged or another app took it. Press Try again.'],
  unknown: ['😕 The camera didn’t start.', 'Press Try again. If it keeps happening, reload the page.'],
  ai: ['😵 The AI eyes didn’t load.', 'Press Try again. If it keeps happening, reload the page.'],
  nowebgl: ['😵 This browser can’t run the AI eyes.', 'Graphics acceleration (WebGL) is off. In Chrome/Edge: Settings → System → turn on “Use graphics acceleration”, then restart the browser.'],
};

const camReady = () => state.cam.status === 'on' && !!state.stream?.getVideoTracks().some((t) => t.readyState === 'live');
const aiReady = () => state.ai.status === 'ready' && state.ai.mode === state.project?.mode && !!state.landmarker;
const isReady = () => camReady() && aiReady();

function notReadyReason() {
  const c = state.cam.status;
  if (c === 'error') return CAM_TEXT[state.cam.error]?.[0] || CAM_TEXT.unknown[0];
  if (c === 'needtap') return '📷 Tap “Turn on camera” first!';
  if (state.ai.status === 'error') return (CAM_TEXT[state.ai.error] || CAM_TEXT.ai)[0];
  if (c !== 'on') return '📷 The camera is still turning on… one moment!';
  return '🧠 Getting ready… the AI eyes are still loading. Try again in a moment!';
}

function setCamMsg(title, detail = '', button = null, banner = false) {
  const box = $('#camMsg');
  box.hidden = false;
  box.classList.toggle('banner', banner);
  $('.cam-title', box).textContent = title;
  $('.cam-detail', box).textContent = detail;
  const btn = $('#camBtn');
  btn.hidden = !button;
  if (button) { btn.textContent = button.label; btn.onclick = button.onClick; }
}

function updateReadiness() {
  if (!state.project) return;
  const c = state.cam.status;
  const retry = { label: '🔄 Try again', onClick: () => { ensureCamera(true); ensureAI(); } };
  if (c === 'error') {
    const [t, d] = CAM_TEXT[state.cam.error] || CAM_TEXT.unknown;
    setCamMsg(t, d, retry);
  } else if (c === 'needtap') {
    setCamMsg('📷 Ready to see you!', '', { label: '▶️ Turn on camera', onClick: playAfterTap });
  } else if (state.ai.status === 'error') {
    setCamMsg(...(CAM_TEXT[state.ai.error] || CAM_TEXT.ai), { label: '🔄 Try again', onClick: () => ensureAI() });
  } else if (c === 'starting' || c === 'off') {
    setCamMsg('📷 Turning on the camera…', 'If your browser asks, press “Allow”.');
  } else if (!aiReady()) {
    setCamMsg('🧠 Getting ready…', 'Loading the AI eyes (the very first time can take a minute).', null, true);
  } else {
    $('#camMsg').hidden = true;
  }
  const ready = isReady();
  $$('.rec-btn').forEach((b) => {
    b.classList.toggle('waiting', !ready);
    b.textContent = ready ? '🔴 Hold to record' : '⏳ Getting ready…';
  });
  if (!ready) $('#seeStatus').textContent = c === 'on' ? '🧠 Getting ready…' : '📷 Camera is off';
}

async function ensureCamera(force = false) {
  if (!state.project) return;
  const c = state.cam.status;
  if (!force && (c === 'starting' || c === 'needtap' || c === 'error' || camReady())) return;
  if (camReady()) return;
  stopCamera(state.stream);
  state.stream = null;
  const boot = ++state.bootId;
  state.cam = { status: 'starting' };
  updateReadiness();
  const video = $('#video');
  try {
    const stream = await startCamera(video);
    if (boot !== state.bootId) { stopCamera(stream); return; }
    attachStream(stream);
  } catch (e) {
    if (boot !== state.bootId) { stopCamera(e.stream); return; }
    console.warn('camera:', e.kind || e.name, e.cause || e);
    if (e.kind === 'needtap') {
      state.stream = e.stream;
      state.cam = { status: 'needtap' };
    } else {
      state.cam = { status: 'error', error: e.kind || 'unknown' };
    }
  }
  updateReadiness();
}

async function playAfterTap() {
  try {
    await $('#video').play();
    attachStream(state.stream);
  } catch (e) {
    console.warn('play after tap failed', e);
    state.cam = { status: 'error', error: 'unknown' };
  }
  updateReadiness();
}

function attachStream(stream) {
  state.stream = stream;
  state.cam = { status: 'on' };
  stream.getVideoTracks().forEach((t) => {
    t.onended = () => {
      if (state.stream !== stream) return;
      stopRecording();
      state.cam = { status: 'error', error: 'ended' };
      updateReadiness();
    };
  });
  state.lastVideoTime = -1;
  if (!state.loopOn) { state.loopOn = true; requestAnimationFrame(loop); }
}

async function ensureAI({ forceCPU = false } = {}) {
  if (!state.project) return;
  const mode = state.project.mode;
  if (!forceCPU && state.ai.mode === mode && (state.ai.status === 'ready' || state.ai.status === 'loading')) return;
  const token = {};
  state.aiToken = token;
  state.ai = { status: 'loading', mode };
  state.detectErrors = 0;
  updateReadiness();
  try {
    const { lm, delegate } = await getLandmarker(mode, { forceCPU });
    if (state.aiToken !== token) return;
    state.landmarker = lm;
    state.ai = { status: 'ready', mode, delegate };
  } catch (e) {
    if (state.aiToken !== token) return;
    console.error('AI eyes failed to load', e);
    state.ai = { status: 'error', mode, error: e?.kind === 'nowebgl' ? 'nowebgl' : 'ai' };
  }
  updateReadiness();
}

function loop() {
  if (!state.loopOn || !state.project) { state.loopOn = false; return; }
  const video = $('#video');
  if (isReady() && video.readyState >= 2 && video.videoWidth > 0 && video.currentTime !== state.lastVideoTime) {
    state.lastVideoTime = video.currentTime;
    const canvas = $('#overlay');
    if (canvas.width !== video.videoWidth) { canvas.width = video.videoWidth; canvas.height = video.videoHeight; }
    let lms = null;
    try {
      lms = detect(state.landmarker, video, performance.now());
      state.detectErrors = 0;
    } catch (e) {
      // A GPU that loaded fine can still fail per-frame on some machines: switch to CPU.
      state.detectErrors = (state.detectErrors || 0) + 1;
      if (state.detectErrors === 1) console.warn('detect failed', e);
      if (state.detectErrors >= 5) {
        if (state.ai.delegate === 'GPU') {
          console.warn('Switching AI eyes to CPU');
          localStorage.setItem('so-ai-delegate', 'CPU'); // remember for next time on this device
          ensureAI({ forceCPU: true });
        } else { state.ai = { status: 'error', mode: state.project.mode, error: 'ai' }; updateReadiness(); }
      }
    }
    const aspect = video.videoWidth / video.videoHeight;
    const feats = lms ? extractFeatures(state.project.mode, lms, aspect) : null;
    state.lastFeatures = feats;
    const recClass = state.project.classes.find((c) => c.id === state.recordingId);
    drawLandmarks(canvas, state.project.mode, lms, recClass?.color || '#4d96ff');
    onFrame(feats);
  }
  requestAnimationFrame(loop);
}

function onFrame(feats) {
  const what = state.project.mode === 'pose' ? 'your body' : 'your hand';
  $('#seeStatus').textContent = feats ? `✅ I can see ${what}!` : `👀 Show me ${what}…`;
  if (state.recordingId) $('#recBadge').textContent = feats ? '🔴 Recording' : `🔴 Recording — show me ${what}!`;
  if (feats && state.recordingId && performance.now() - state.lastSampleAt >= SAMPLE_EVERY_MS) {
    addSample(state.recordingId, feats);
  }
  if (state.step === 'test' && state.model) runTest(feats);
}

// ---------- collect ----------
function renderClasses() {
  const list = $('#classList');
  list.innerHTML = '';
  for (const c of state.project.classes) {
    const card = document.createElement('div');
    card.className = 'class-card';
    card.style.setProperty('--c', c.color);
    card.dataset.id = c.id;
    card.innerHTML = `
      <button class="emoji-btn" title="Change emoji"></button>
      <div>
        <input maxlength="30" aria-label="Class name">
        <div class="count"><span class="num">0</span> examples <span class="goal"></span></div>
        <div class="meter"><div></div></div>
      </div>
      <div class="actions">
        <button class="rec-btn">🔴 Hold to record</button>
        <div class="mini-row"><button class="mini clear" title="Clear examples">🧹</button><button class="mini color" title="Change color">🎨</button><button class="mini remove" title="Remove class">✖️</button></div>
      </div>`;
    $('.emoji-btn', card).textContent = c.emoji;
    const input = $('input', card);
    input.value = c.name;
    input.onchange = () => { c.name = cleanName(input.value) || c.name; input.value = c.name; markChanged(false); };
    $('.emoji-btn', card).onclick = () => toggleEmojiPicker(card, c);
    $('.clear', card).onclick = () => {
      if (c.samples.length && confirm(`Clear all ${c.samples.length} examples of "${c.name}"?`)) { c.samples = []; markChanged(true); updateCounts(); }
    };
    $('.color', card).onclick = () => {
      c.color = COLORS[(COLORS.indexOf(c.color) + 1) % COLORS.length];
      card.style.setProperty('--c', c.color); markChanged(false);
    };
    $('.remove', card).onclick = () => {
      if (state.project.classes.length <= 2) return toast('You need at least 2 classes to compare! ✌️');
      if (!confirm(`Remove "${c.name}"?`)) return;
      state.project.classes = state.project.classes.filter((x) => x.id !== c.id);
      markChanged(true); renderClasses();
    };
    const rec = $('.rec-btn', card);
    const start = (e) => { e.preventDefault(); rec.setPointerCapture?.(e.pointerId); startRecording(c.id); };
    rec.addEventListener('pointerdown', start);
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((ev) => rec.addEventListener(ev, stopRecording));
    rec.addEventListener('contextmenu', (e) => e.preventDefault());
    list.appendChild(card);
  }
  $('#addClassBtn').hidden = state.project.classes.length >= MAX_CLASSES;
  updateCounts();
  updateReadiness();
}

function toggleEmojiPicker(card, c) {
  const old = $('.emoji-pop', card);
  if (old) return old.remove();
  const pop = document.createElement('div');
  pop.className = 'emoji-pop';
  for (const e of EMOJIS) {
    const b = document.createElement('button');
    b.textContent = e;
    b.onclick = () => { c.emoji = e; $('.emoji-btn', card).textContent = e; pop.remove(); markChanged(false); };
    pop.appendChild(b);
  }
  card.appendChild(pop);
}

function updateCounts() {
  for (const c of state.project.classes) {
    const card = $(`.class-card[data-id="${c.id}"]`);
    if (!card) continue;
    $('.num', card).textContent = c.samples.length;
    $('.goal', card).textContent = c.samples.length >= 20 ? '⭐' : c.samples.length >= MIN_SAMPLES ? '👍' : '';
    $('.meter div', card).style.width = `${Math.min(100, (c.samples.length / 50) * 100)}%`;
  }
}

function startRecording(id) {
  if (!isReady()) {
    toast(notReadyReason());
    if (state.cam.status === 'off') ensureCamera();
    return;
  }
  state.recordingId = id;
  $('#recBadge').hidden = false;
  $(`.class-card[data-id="${id}"] .rec-btn`)?.classList.add('recording');
}

let saveTimer;
function stopRecording() {
  if (!state.recordingId) return;
  $(`.class-card[data-id="${state.recordingId}"] .rec-btn`)?.classList.remove('recording');
  state.recordingId = null;
  $('#recBadge').hidden = true;
  persistSoon(0);
}

function addSample(id, feats) {
  const c = state.project.classes.find((x) => x.id === id);
  if (!c) return;
  c.samples.push(feats.map((v) => Math.round(v * 1e6) / 1e6));
  state.lastSampleAt = performance.now();
  state.project.modelStale = !!state.project.weights;
  updateCounts();
}

function persistSoon(ms = 400) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => db.saveProject(state.project).catch((e) => console.error(e)), ms);
}

function markChanged(samplesChanged) {
  if (samplesChanged && state.project.weights) state.project.modelStale = true;
  persistSoon();
}

// ---------- steps ----------
function setStep(step, { fromRoute = false } = {}) {
  state.step = step;
  if (step === 'collect' || step === 'test') { ensureCamera(); ensureAI(); }
  $$('.step').forEach((b) => b.classList.toggle('active', b.dataset.step === step));
  $$('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== step; });
  if (step === 'train') refreshTrainPanel();
  if (step === 'test') renderTestPanel();
  if (step === 'pi') $('#exportMsg').textContent = state.project.weights ? '' : 'Train your AI first (step 2) 🧠';
  if (!fromRoute && state.project) setHash(`#/project/${state.project.id}/${step}`);
}

function refreshTrainPanel() {
  const p = state.project;
  const info = p.trainInfo;
  $('#trainStats').textContent = info
    ? `Last training: ${Math.round(info.acc * 100)}% correct on ${info.samples} examples${p.modelStale ? ' · ⚠️ you added new examples — train again!' : ''}`
    : '';
}

function validateForTraining() {
  const p = state.project;
  if (p.classes.length < 2) return 'You need at least 2 classes! ✌️';
  const low = p.classes.find((c) => c.samples.length < MIN_SAMPLES);
  if (low) return `"${low.name}" needs at least ${MIN_SAMPLES} examples (it has ${low.samples.length}). Go back to step 1! 📸`;
  return null;
}

const TRAIN_MSGS = ['Looking at your examples… 👀', 'Finding patterns… 🔍', 'Connecting brain cells… ⚡', 'Practicing… 🏋️', 'Almost a genius… 🎓'];

async function doTrain() {
  if (state.training) return;
  const problem = validateForTraining();
  if (problem) { $('#trainMsg').textContent = problem; beep([300, 220]); return; }
  state.training = true;
  const btn = $('#trainBtn');
  btn.disabled = true;
  $('#brain').classList.add('thinking');
  const p = state.project;
  const dim = MODES[p.mode].dim;
  try {
    const res = await trainModel(p.classes, dim, {
      epochs: 60,
      onEpoch: (e, total, logs) => {
        $('#trainBar').style.width = `${(e / total) * 100}%`;
        $('#trainMsg').textContent = `${TRAIN_MSGS[Math.min(TRAIN_MSGS.length - 1, Math.floor((e / total) * TRAIN_MSGS.length))]} ${Math.round((logs.acc || 0) * 100)}%`;
      },
    });
    state.model?.dispose?.();
    state.model = res.model;
    p.weights = exportWeights(res.model, { mode: p.mode, labels: p.classes.map((c) => c.name), inputDim: dim });
    p.classIdsAtTrain = p.classes.map((c) => c.id);
    p.trainInfo = { acc: res.acc, loss: res.loss, samples: res.samples, at: Date.now() };
    p.modelStale = false;
    await db.saveProject(p);
    $('#trainMsg').textContent = `🎉 Done! Your AI got ${Math.round(res.acc * 100)}% right. Go test it! 👉`;
    beep([523, 659, 784, 1047]);
    confetti?.({ particleCount: 120, spread: 80, origin: { y: 0.6 } });
    refreshTrainPanel();
  } catch (e) {
    console.error(e);
    $('#trainMsg').textContent = '😵 Oops, training failed. Try again!';
  } finally {
    state.training = false;
    btn.disabled = false;
    $('#brain').classList.remove('thinking');
  }
}

// ---------- test ----------
function modelClasses(p = state.project) {
  const ids = p.classIdsAtTrain || p.classes.map((c) => c.id);
  return p.weights.labels.map((label, i) => p.classes.find((c) => c.id === ids[i]) || { name: label, emoji: '❔', color: COLORS[i % COLORS.length] });
}

function renderTestPanel() {
  const trained = !!state.model;
  $('#testNeedTrain').hidden = trained;
  $('#testArea').hidden = !trained;
  if (!trained) return;
  const bars = $('#bars');
  bars.innerHTML = '';
  modelClasses().forEach((c, i) => {
    const row = document.createElement('div');
    row.className = 'bar';
    row.style.setProperty('--c', c.color);
    row.innerHTML = '<span></span><span class="name"></span><div class="track"><div class="fill"></div></div><span class="pct">0%</span>';
    row.children[0].textContent = c.emoji;
    row.children[1].textContent = c.name;
    row.dataset.i = i;
    bars.appendChild(row);
  });
  state.probsHistory = [];
  state.lastWinner = null;
}

function runTest(feats) {
  const big = $('#bigLabel');
  if (!feats) {
    state.probsHistory = [];
    $('.big-emoji', big).textContent = '👀';
    $('.big-name', big).textContent = 'Show me!';
    big.style.background = '';
    $$('#bars .fill').forEach((f) => { f.style.width = '0%'; });
    $$('#bars .pct').forEach((f) => { f.textContent = '0%'; });
    state.lastWinner = null;
    return;
  }
  const probs = predict(state.model, feats);
  state.probsHistory.push(probs);
  if (state.probsHistory.length > 5) state.probsHistory.shift();
  const avg = probs.map((_, i) => state.probsHistory.reduce((s, p) => s + p[i], 0) / state.probsHistory.length);
  const best = avg.indexOf(Math.max(...avg));
  const classes = modelClasses();
  $$('#bars .bar').forEach((row, i) => {
    $('.fill', row).style.width = `${avg[i] * 100}%`;
    $('.pct', row).textContent = `${Math.round(avg[i] * 100)}%`;
  });
  const c = classes[best];
  const sure = avg[best] >= 0.8;
  $('.big-emoji', big).textContent = sure ? c.emoji : '🤔';
  $('.big-name', big).textContent = sure ? c.name : 'Hmm…';
  big.style.background = sure ? `color-mix(in srgb, ${c.color} 28%, #314037)` : '';
  if (sure && state.lastWinner !== best) {
    state.lastWinner = best;
    const now = performance.now();
    if (now - state.lastPartyAt > 1200) {
      state.lastPartyAt = now;
      beep([440 + best * 110, 660 + best * 110]);
      if ($('#confettiToggle').checked) confetti?.({ particleCount: 60, spread: 70, origin: { y: 0.4 }, colors: [c.color, '#f2f0e6', '#ffe08a'] });
    }
  }
}

// ---------- export ----------
async function doExport() {
  const p = state.project;
  if (!p.weights) { $('#exportMsg').textContent = 'Train your AI first (step 2) 🧠'; return; }
  $('#exportMsg').textContent = '📦 Packing your kit…';
  try {
    const { blob, filename } = await buildPiKit(p);
    downloadBlob(blob, filename);
    $('#exportMsg').textContent = `✅ Downloaded ${filename}!`;
    beep();
  } catch (e) {
    console.error(e);
    $('#exportMsg').textContent = '😵 Could not make the zip. Try again!';
  }
}

// Self-test cases: one real example per class + a couple of random vectors,
// with the probabilities TF.js computes, so the Pi can check it gets the same answers.
function makeSelftest(p, model) {
  const dim = p.weights.input_dim;
  const cases = [];
  p.classes.forEach((c) => { if (c.samples.length) cases.push(c.samples[Math.floor(c.samples.length / 2)]); });
  for (let k = 0; k < 2; k++) cases.push(Array.from({ length: dim }, () => Math.round((Math.random() * 2 - 1) * 1e6) / 1e6));
  return cases.map((f) => ({ features: f, probs: predict(model, f) }));
}

async function buildPiKit(p) {
  const model = state.model && state.project === p ? state.model : importWeights(p.weights);
  const weights = { ...p.weights, labels: modelClasses(p).map((c) => c.name) }; // pick up renamed classes
  return buildPiZip(p, weights, makeSelftest(p, model));
}

function backupProject() {
  const blob = new Blob([JSON.stringify({ app: 'science-odyssey', version: 1, project: state.project })], { type: 'application/json' });
  downloadBlob(blob, `science-odyssey-${slugify(state.project.name)}-backup.json`);
}

async function importBackup(file) {
  try {
    const data = JSON.parse(await file.text());
    const p = data.project;
    if (data.app !== 'science-odyssey' || !p?.classes || !MODES[p.mode]) throw new Error('bad file');
    p.id = uid();
    await db.saveProject(p);
    toast(`📥 Loaded "${p.name}"!`);
    renderHome();
  } catch (e) {
    toast('😕 That file is not a Science Odyssey backup.');
  }
}

// ---------- wiring ----------
function wire() {
  $('#homeBtn').onclick = (e) => { e.preventDefault(); go('#/'); };
  $('#navHome').onclick = (e) => { e.preventDefault(); go('#/'); };
  $('#navAi').onclick = (e) => { e.preventDefault(); go('#/ai'); };
  $('#navLab').onclick = (e) => { e.preventDefault(); go('#/lab'); };
  $('#newProjectBtn').onclick = () => { $('#projectName').value = ''; go('#/setup'); };
  $$('.mode-card').forEach((b) => b.addEventListener('pointerenter', () => preloadLandmarker(b.dataset.mode), { once: true }));
  $('#setupBack').onclick = () => go('#/');
  $('#camLabBtn').onclick = () => go('#/lab');
  window.addEventListener('hashchange', onRouteChange);
  window.addEventListener('popstate', onRouteChange);
  $$('.mode-card').forEach((b) => {
    b.onclick = async () => {
      const p = newProject(b.dataset.mode, $('#projectName').value);
      await db.saveProject(p);
      openProject(p.id);
    };
  });
  $$('.step').forEach((b) => { b.onclick = () => setStep(b.dataset.step); });
  $('#addClassBtn').onclick = () => {
    const cs = state.project.classes;
    if (cs.length >= MAX_CLASSES) return;
    const used = new Set(cs.map((c) => c.color));
    cs.push({ id: uid(), name: `Class ${cs.length + 1}`, emoji: EMOJIS[(cs.length * 7) % EMOJIS.length], color: COLORS.find((c) => !used.has(c)) || COLORS[0], samples: [] });
    markChanged(true); renderClasses();
  };
  $('#trainBtn').onclick = doTrain;
  $('#exportBtn').onclick = doExport;
  $('#backupBtn').onclick = backupProject;
  $('#importBtn').onclick = () => $('#importFile').click();
  $('#importFile').onchange = (e) => { if (e.target.files[0]) importBackup(e.target.files[0]); e.target.value = ''; };
  state.sound = localStorage.getItem('so-sound') !== 'off';
  $('#soundBtn').textContent = state.sound ? '🔊' : '🔇';
  $('#soundBtn').onclick = () => {
    state.sound = !state.sound;
    localStorage.setItem('so-sound', state.sound ? 'on' : 'off');
    $('#soundBtn').textContent = state.sound ? '🔊' : '🔇';
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stopRecording(); return; }
    // Coming back to the tab: some browsers pause or end the camera while hidden.
    if (!state.project || $('#screen-project').hidden) return;
    const video = $('#video');
    if (state.cam.status === 'on' && !camReady()) { state.cam = { status: 'off' }; ensureCamera(); } else if (camReady() && video.paused) video.play().catch(() => {});
  });
  window.addEventListener('blur', stopRecording);
}

async function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const localVersion = window.SO_VERSION || 'dev';
  const UPDATE_MS = window.SO_UPDATE_INTERVAL_MS || 30 * 60 * 1000;
  try {
    // updateViaCache 'none': never use a cached sw.js / imported script when checking.
    // Register at a versioned URL so a new build is a different request (bypasses max-age=600).
    let knownController = navigator.serviceWorker.controller;
    const swUrl = `sw.js?v=${encodeURIComponent(localVersion)}`;
    const reg = await navigator.serviceWorker.register(swUrl, { updateViaCache: 'none', scope: './' });
    let reloading = false;
    const safeReload = (why) => {
      if (reloading) return;
      if (state.training || state.recordingId) { setTimeout(() => safeReload(why), 1000); return; }
      const key = 'so-reloaded-for';
      const already = sessionStorage.getItem(key);
      // Don't loop: if we already reloaded for this target and still don't have it, stop and let the user tap.
      if (already && already === (window.__SO_UPDATE_TARGET || localVersion) && why !== 'tap') return;
      reloading = true;
      try { sessionStorage.setItem(key, window.__SO_UPDATE_TARGET || localVersion); } catch (_) { /* ignore */ }
      const dest = new URL(location.href);
      dest.searchParams.set('_so', String(Date.now()));
      toast('✨ Updating to the newest version…');
      setTimeout(() => { location.replace(dest.pathname + dest.search + dest.hash); }, 400);
    };

    const showUpdateBar = () => {
      const bar = $('#updateBar');
      if (!bar || !bar.hidden) return;
      bar.hidden = false;
    };

    const applyUpdate = async () => {
      // Nuclear path: drop the old SW + caches, then reload with a cache-busting URL
      // so GitHub Pages' 10-minute HTTP cache cannot keep serving the old index.html.
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
        if (window.caches) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
      } catch (e) { console.warn('force update', e); }
      window.__SO_UPDATE_TARGET = 'tap';
      sessionStorage.removeItem('so-reloaded-for');
      const dest = new URL(location.href);
      dest.searchParams.set('_so', String(Date.now()));
      location.replace(dest.pathname + dest.search + dest.hash);
    };
    $('#updateBtn')?.addEventListener('click', applyUpdate);
    $('#appVersion')?.addEventListener('click', () => checkForUpdate({ interactive: true }));

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      const next = navigator.serviceWorker.controller;
      const was = knownController;
      knownController = next;
      if (reloading) return;
      if (!was) return; // first install: don't bounce the user
      showUpdateBar();
      safeReload('controllerchange');
    });

    const watchInstalling = (worker) => {
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          window.__SO_UPDATE_TARGET = localVersion;
          showUpdateBar();
        }
      });
    };
    watchInstalling(reg.installing);
    reg.addEventListener('updatefound', () => watchInstalling(reg.installing));

    async function remoteVersion() {
      const url = `version.json?t=${Date.now()}`; // unique query: miss the HTTP cache
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return null;
      const data = await res.json();
      return data.version || null;
    }

    async function checkForUpdate({ interactive = false } = {}) {
      let remote = null;
      try { remote = await remoteVersion(); } catch (_) { /* offline */ }
      if (remote && remote !== localVersion) {
        window.__SO_UPDATE_TARGET = remote;
        showUpdateBar();
        // Try a normal SW update first (new sw.js?v=REMOTE bypasses the HTTP cache).
        try { await navigator.serviceWorker.register(`sw.js?v=${encodeURIComponent(remote)}`, { updateViaCache: 'none', scope: './' }); } catch (_) { /* ignore */ }
        try { await (await navigator.serviceWorker.getRegistration('./'))?.update(); } catch (_) { /* ignore */ }
        if (interactive) toast('✨ A new version is ready — tap “Tap to update”!');
        // The new SW may already be in control (skipWaiting + claim) without this
        // document having reloaded yet — especially if the first install in this
        // tab captured "no controller" and skipped the auto-reload. Kick it now.
        safeReload('version-mismatch');
        return remote;
      }
      try { await reg.update(); } catch (_) { /* ignore */ }
      if (interactive) toast(remote ? '✅ You already have the newest version!' : '👀 Couldn’t check right now (are you offline?)');
      return remote;
    }

    const ping = () => { if (!document.hidden) checkForUpdate().catch(() => {}); };
    ping();
    document.addEventListener('visibilitychange', ping);
    window.addEventListener('focus', ping);
    setInterval(ping, UPDATE_MS);

    await navigator.serviceWorker.ready;
    $('#offlineBadge').hidden = false;
    window.SO.checkForUpdate = checkForUpdate;
    window.SO.applyUpdate = applyUpdate;
  } catch (e) { console.warn('Service worker not registered', e); }
}

// Exposed for automated tests and curious grown-ups in the console.
window.SO = {
  state, db, MODES, extractFeatures, trainModel, exportWeights, importWeights, predict,
  buildPiKit, makeSelftest, newProject, openProject, renderHome, setStep, doTrain, isReady, go, applyRoute, camlab: camlabDebug, ready: false, version: window.SO_VERSION,
};

wire();
db.requestPersistence();
(async () => {
  if (!location.hash || location.hash === '#') setHash('#/', { replace: true });
  await applyRoute();
  window.SO.ready = true;
})();
registerSW();

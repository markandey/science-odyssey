// Science Odyssey · AI Gesture Lab — main UI.
/* global tf, confetti */
import { MODES, extractFeatures } from './features.js';
import * as db from './db.js';
import { trainModel, exportWeights, importWeights, predict } from './model.js';
import { buildPiZip, downloadBlob, slugify } from './export.js';
import { getLandmarker, detect, startCamera, stopCamera, drawLandmarks } from './vision.js';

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
  project: null, step: 'collect', stream: null, landmarker: null, running: false,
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

// ---------- screens ----------
function show(screen) {
  $$('.screen').forEach((s) => { s.hidden = s.id !== `screen-${screen}`; });
  if (screen !== 'project') leaveProject();
  window.scrollTo(0, 0);
}

async function renderHome() {
  show('home');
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
      if (confirm(`Delete "${p.name}" forever? 🗑️`)) { await db.deleteProject(p.id); renderHome(); }
    };
    list.appendChild(card);
  }
}

function newProject(mode, name) {
  return {
    id: uid(), name: cleanName(name) || `My ${MODES[mode].label} AI`, mode, createdAt: Date.now(), updatedAt: Date.now(),
    classes: STARTERS[mode].map(([n, e], i) => ({ id: uid(), name: n, emoji: e, color: COLORS[i], samples: [] })),
    weights: null, trainInfo: null,
  };
}

// ---------- project workspace ----------
async function openProject(id) {
  const p = await db.getProject(id);
  if (!p) return renderHome();
  state.project = p;
  state.model?.dispose?.();
  state.model = p.weights ? importWeights(p.weights) : null;
  show('project');
  $('#projectTitle').textContent = p.name;
  $('#projectMode').textContent = `${MODES[p.mode].emoji} ${MODES[p.mode].label}`;
  setStep(p.weights ? 'test' : 'collect');
  renderClasses();
  await bootCamera();
}

function leaveProject() {
  state.running = false;
  stopRecording();
  stopCamera(state.stream);
  state.stream = null;
}

async function bootCamera() {
  const msg = $('#camMsg');
  msg.hidden = false;
  msg.textContent = '📷 Starting camera…';
  try {
    state.stream = await startCamera($('#video'));
  } catch (e) {
    console.warn('camera error', e);
    msg.textContent = e.name === 'NotAllowedError'
      ? '🙈 I need camera permission! Tap the camera icon in the address bar and allow it.'
      : '📷 No camera found. Plug one in and reopen the project.';
    return;
  }
  msg.textContent = '🧠 Waking up the AI eyes…';
  try {
    state.landmarker = await getLandmarker(state.project.mode);
  } catch (e) {
    console.error('landmarker error', e);
    msg.textContent = '😵 Could not load the AI eyes. Try reloading the page.';
    return;
  }
  msg.hidden = true;
  state.running = true;
  state.lastVideoTime = -1;
  requestAnimationFrame(loop);
}

function loop() {
  if (!state.running || !state.project) return;
  const video = $('#video');
  if (video.readyState >= 2 && video.currentTime !== state.lastVideoTime) {
    state.lastVideoTime = video.currentTime;
    const canvas = $('#overlay');
    if (canvas.width !== video.videoWidth) { canvas.width = video.videoWidth; canvas.height = video.videoHeight; }
    let lms = null;
    try { lms = detect(state.project.mode, state.landmarker, video, performance.now()); } catch (e) { console.warn(e); }
    const aspect = video.videoWidth / video.videoHeight;
    const feats = lms ? extractFeatures(state.project.mode, lms, aspect) : null;
    state.lastFeatures = feats;
    const recClass = state.project.classes.find((c) => c.id === state.recordingId);
    drawLandmarks(canvas, state.project.mode, lms, recClass?.color || '#5b4bff');
    onFrame(feats);
  }
  requestAnimationFrame(loop);
}

function onFrame(feats) {
  const what = state.project.mode === 'pose' ? 'your body' : 'your hand';
  $('#seeStatus').textContent = feats ? `✅ I can see ${what}!` : `👀 Show me ${what}…`;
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
  if (!state.running) return toast('Camera is not ready yet 📷');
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
function setStep(step) {
  state.step = step;
  $$('.step').forEach((b) => b.classList.toggle('active', b.dataset.step === step));
  $$('[data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== step; });
  if (step === 'train') refreshTrainPanel();
  if (step === 'test') renderTestPanel();
  if (step === 'pi') $('#exportMsg').textContent = state.project.weights ? '' : 'Train your AI first (step 2) 🧠';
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
  big.style.background = sure ? `color-mix(in srgb, ${c.color} 25%, white)` : '';
  if (sure && state.lastWinner !== best) {
    state.lastWinner = best;
    const now = performance.now();
    if (now - state.lastPartyAt > 1200) {
      state.lastPartyAt = now;
      beep([440 + best * 110, 660 + best * 110]);
      if ($('#confettiToggle').checked) confetti?.({ particleCount: 60, spread: 70, origin: { y: 0.4 }, colors: [c.color, '#ffffff'] });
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
  $('#homeBtn').onclick = renderHome;
  $('#newProjectBtn').onclick = () => { $('#projectName').value = ''; show('setup'); $('#projectName').focus(); };
  $('#setupBack').onclick = renderHome;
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
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopRecording(); });
  window.addEventListener('blur', stopRecording);
}

async function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
    $('#offlineBadge').hidden = false;
  } catch (e) { console.warn('Service worker not registered', e); }
}

// Exposed for automated tests and curious grown-ups in the console.
window.SO = {
  state, db, MODES, extractFeatures, trainModel, exportWeights, importWeights, predict,
  buildPiKit, makeSelftest, newProject, openProject, renderHome, setStep, doTrain, ready: false,
};

wire();
db.requestPersistence();
renderHome().then(() => { window.SO.ready = true; });
registerSW();

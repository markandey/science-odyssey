// Builds the Raspberry Pi kit zip (JSZip global).
/* global JSZip */
import { MODES } from './features.js';

const TASK_FILES = { hand: 'hand_landmarker.task', pose: 'pose_landmarker_lite.task' };

export function slugify(s) {
  return (s || 'project').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
}

const pyStr = (s) => JSON.stringify(String(s)); // JSON string literal is valid Python

function labelBranches(labels) {
  const lines = labels.map((l, i) =>
    `    ${i === 0 ? 'if' : 'elif'} label == ${pyStr(l)}:\n        pass  # led.on()  <- put your ${l} action here`);
  return lines.join('\n');
}

function render(tpl, vars) {
  return tpl.replace(/^.*\{\{LABEL_BRANCHES\}\}.*$/m, () => vars.LABEL_BRANCHES).replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));
}

async function fetchText(url) { const r = await fetch(url); if (!r.ok) throw new Error(url); return r.text(); }

// weights: exportWeights() output; selftest: [{features, probs}]
export async function buildPiZip(project, weights, selftest) {
  const labels = weights.labels;
  const slug = slugify(project.name);
  const modeWords = project.mode === 'pose' ? 'body poses (33 body points)' : 'hands (21 hand points)';
  const vars = {
    PROJECT_NAME: project.name.replace(/[\r\n"]/g, ' '),
    CREATED: new Date().toISOString().slice(0, 10),
    MODE_WORDS: modeWords,
    LABEL_BRANCHES: labelBranches(labels),
    LABEL_LIST: labels.map((l) => `\`${l}\``).join(', '),
    FIRST_LABEL: labels[0],
    TASK_FILE: TASK_FILES[project.mode],
  };
  const [mainPy, readme, reqs, task] = await Promise.all([
    fetchText('templates/main.py'),
    fetchText('templates/README.md'),
    fetchText('templates/requirements.txt'),
    fetch(`vendor/models/${TASK_FILES[project.mode]}`).then((r) => r.arrayBuffer()),
  ]);
  const zip = new JSZip();
  const dir = zip.folder(`science-odyssey-${slug}`);
  dir.file('main.py', render(mainPy, vars), { unixPermissions: '755' });
  dir.file('README.md', render(readme, vars));
  dir.file('requirements.txt', reqs);
  dir.file('model.json', JSON.stringify(weights));
  dir.file('labels.json', JSON.stringify(labels, null, 2));
  dir.file('selftest.json', JSON.stringify({ input_dim: MODES[project.mode].dim, cases: selftest }));
  dir.file(TASK_FILES[project.mode], task, { compression: 'STORE' }); // already compact; keeps export fast
  const blob = await zip.generateAsync({ type: 'blob', platform: 'UNIX', compression: 'DEFLATE' });
  return { blob, filename: `science-odyssey-${slug}-pi.zip` };
}

export function downloadBlob(blob, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

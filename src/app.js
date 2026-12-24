import { buildModel, effectiveAngles, effectiveSplits, flatPointFromUv } from './geometry.js';
import { exportInstructionsPdf } from './export.js';
import { PaintSurface } from './paint.js';
import { FlatView } from './flatview.js';
import { Viewer3D } from './view3d.js';
import {
  PAPER,
  airplaneSample,
  blankSheet,
  newModelId,
} from './models.js';

const SAVE_KEY = 'fold-studio-v1';
const SWATCHES = [
  '#1f5f8b',
  '#c8502f',
  '#e0a12f',
  '#3f7d54',
  '#26231e',
  '#7b4b8a',
  '#d98b9c',
  '#fbf8f0',
];

const $ = (id) => document.getElementById(id);
const els = {
  modelName: $('modelName'),
  paperMeta: $('paperMeta'),
  tabPaint: $('tabPaint'),
  tabFold: $('tabFold'),
  paintTools: $('paintTools'),
  foldTools: $('foldTools'),
  swatches: $('swatches'),
  colorInput: $('colorInput'),
  sizeRange: $('sizeRange'),
  sizeValue: $('sizeValue'),
  eraserBtn: $('eraserBtn'),
  mirrorBtn: $('mirrorBtn'),
  paintUndoBtn: $('paintUndoBtn'),
  clearPaintBtn: $('clearPaintBtn'),
  foldAngle: $('foldAngle'),
  foldAngleValue: $('foldAngleValue'),
  creaseOnly: $('creaseOnly'),
  layerSelect: $('layerSelect'),
  foldUndoBtn: $('foldUndoBtn'),
  removeLastBtn: $('removeLastBtn'),
  clearFoldsBtn: $('clearFoldsBtn'),
  flatCanvas: $('flatCanvas'),
  flatHint: $('flatHint'),
  threeCanvas: $('threeCanvas'),
  stagePill: $('stagePill'),
  stageCaption: $('stageCaption'),
  stageFallback: $('webglFallback'),
  frameBtn: $('frameBtn'),
  pick3dBtn: $('pick3dBtn'),
  stagePickHint: $('stagePickHint'),
  prevBtn: $('prevBtn'),
  nextBtn: $('nextBtn'),
  playBtn: $('playBtn'),
  stepList: $('stepList'),
  stepCount: $('stepCount'),
  inspector: $('inspector'),
  resetSampleBtn: $('resetSampleBtn'),
  exportPdfBtn: $('exportPdfBtn'),
  pdfBar: $('pdfBar'),
  pdfBarMeta: $('pdfBarMeta'),
  pdfDownload: $('pdfDownload'),
  pdfDismiss: $('pdfDismiss'),
  newSheetBtn: $('newSheetBtn'),
  helpBtn: $('helpBtn'),
  helpDialog: $('helpDialog'),
  helpClose: $('helpClose'),
  toast: $('toast'),
};

const state = {
  paper: { ...PAPER },
  name: 'Simple dart',
  pose: null,
  steps: [],
  stepIndex: -1,
  model: null,
  mode: 'paint',
  playing: false,
};

let viewer = null;
let playTimer = null;
let toastTimer = null;
let saveTimer = null;
let saveCachePng = null;
let saveCacheVersion = -1;
let saveFailed = false;
let pdfObjectUrl = null;
const pick3d = { active: false, first: null };
let pickDown = null;

const stepHistory = [];
let pendingEdit = null;

/* ------------------------------------------------------------------ */
/* boot                                                                */
/* ------------------------------------------------------------------ */

const paint = new PaintSurface(state.paper);
const flatView = new FlatView(els.flatCanvas, paint);

flatView.onCommitFold = onCommitFold;
flatView.onStatus = (text) => {
  els.flatHint.textContent = text;
};
flatView.onPaint = () => {
  if (viewer) viewer.markPaintDirty();
  refreshPaintTools();
  requestSave();
};

try {
  viewer = new Viewer3D(els.threeCanvas, paint);
} catch (err) {
  console.error('3D preview failed to start', err);
  els.stageFallback.classList.remove('hidden');
  const tip = els.stageFallback.parentElement.querySelector('.stage-tip');
  if (tip) tip.classList.add('hidden');
  els.frameBtn.disabled = true;
  els.pick3dBtn.disabled = true;
}

buildSwatches();
syncPaintControls();
wireEvents();

const saved = readSaved();
if (saved) {
  try {
    restoreSaved(saved);
  } catch (err) {
    console.error('Could not restore saved sheet', err);
    loadSample(false);
  }
} else {
  loadSample(true);
}

setMode('paint');
updateUI();

/* ------------------------------------------------------------------ */
/* model lifecycle                                                     */
/* ------------------------------------------------------------------ */

function loadSample(firstRun) {
  const sample = airplaneSample();
  state.name = sample.name;
  state.pose = sample.pose;
  state.steps = sample.steps.map((s) => ({ ...s }));
  state.stepIndex = sample.startStep;
  paint.paintDemo();
  if (viewer) viewer.markPaintDirty();
  stepHistory.length = 0;
  rebuild();
  if (viewer) viewer.resetCamera();
  if (!firstRun) showToast('Sample plane restored');
  requestSave();
}

function loadBlank() {
  const blank = blankSheet();
  state.name = blank.name;
  state.pose = blank.pose;
  state.steps = [];
  state.stepIndex = -1;
  paint.reset();
  if (viewer) viewer.markPaintDirty();
  stepHistory.length = 0;
  rebuild();
  if (viewer) viewer.resetCamera();
  requestSave();
}

function restoreSaved(data) {
  state.name = data.name || 'Saved sheet';
  state.pose = validPose(data.pose)
    ? data.pose
    : [{ axis: [1, 0, 0], deg: -90 }];
  state.steps = data.steps.map((s) => ({ ...s }));
  state.stepIndex = clamp(
    Number.isInteger(data.stepIndex) ? data.stepIndex : state.steps.length - 1,
    -1,
    state.steps.length - 1
  );
  if (typeof data.color === 'string') paint.setColor(data.color);
  if (typeof data.size === 'number') paint.setSize(clamp(data.size, 4, 64));
  if (typeof data.mirror === 'boolean') paint.setMirror(data.mirror);
  syncPaintControls();
  rebuild();
  if (viewer) viewer.resetCamera();
  if (typeof data.paint === 'string' && data.paint.startsWith('data:image')) {
    paint.loadPNG(data.paint).then(() => {
      if (viewer) viewer.markPaintDirty();
      flatView.render();
      requestSave();
    });
  }
}

/** Rebuild geometry + every view after a structural change. */
function rebuild() {
  clearPick3d();
  flatView.cancelInteraction();
  state.model = buildModel(state.steps, state.paper);
  state.stepIndex = clamp(state.stepIndex, -1, state.steps.length - 1);
  const snapshot = state.model.snapshots[state.stepIndex + 1];
  flatView.setSnapshot(snapshot);
  if (viewer) {
    viewer.setModel(state.model, state.pose, snapshot);
    viewer.setAngles(
      effectiveAngles(state.model, state.steps, state.stepIndex),
      { animate: false, splits: currentSplits() }
    );
    viewer.autoFrame({ delay: 0 });
  }
  updateUI();
}

function selectStep(index, { animate = true, keepPlaying = false } = {}) {
  if (!keepPlaying) stopPlay();
  const prev = state.stepIndex;
  const next = clamp(index, -1, state.steps.length - 1);
  if (next === prev) return;
  clearPick3d();
  flatView.cancelInteraction();
  state.stepIndex = next;
  const snapshot = state.model.snapshots[next + 1];
  flatView.setSnapshot(snapshot);
  if (viewer) {
    viewer.setCreaseSnapshot(snapshot);
    const angles = effectiveAngles(state.model, state.steps, next);
    const splits = effectiveSplits(state.model, state.steps, next);
    const adjacent = Math.abs(next - prev) === 1;
    viewer.setAngles(angles, {
      animate: animate && adjacent,
      duration: 720,
      splits,
    });
    viewer.autoFrame({ delay: animate && adjacent ? 740 : 0 });
  }
  updateUI();
  requestSave();
}

/* ------------------------------------------------------------------ */
/* folding edits                                                       */
/* ------------------------------------------------------------------ */

function onCommitFold({ a, b, side, angle, crease }) {
  stopPlay();
  clearPick3d();
  const prefix = state.steps.slice(0, state.stepIndex + 1);
  const step = {
    id: newModelId(crease ? 'crease' : 'fold'),
    type: 'fold',
    line: [
      [round1(a.x), round1(a.y)],
      [round1(b.x), round1(b.y)],
    ],
    side,
    angle: crease ? 0 : angle,
    crease: !!crease,
    layer: crease ? 'all' : els.layerSelect?.value || 'all',
    label: crease ? 'Crease' : 'Fold',
    note: crease
      ? 'A guide crease. It marks the paper without moving any of it.'
      : '',
  };

  const testModel = buildModel([...prefix, step], state.paper);
  const testSnap = testModel.snapshots[testModel.snapshots.length - 1];
  const beforeSnap = state.model.snapshots[state.stepIndex + 1] || [];

  if (crease) {
    const beforeVerts = countVerts(beforeSnap);
    const afterVerts = countVerts(testSnap);
    if (afterVerts <= beforeVerts) {
      showToast('That crease misses the paper — try a line across the shape');
      return;
    }
  } else {
    const order = testModel.folds.length - 1;
    const moved = testModel.faces.some((f) => f.history.includes(order));
    const stayed = testModel.faces.some((f) => !f.history.includes(order));
    if (!moved || !stayed) {
      showToast('That fold line doesn\u2019t fold any paper — draw it across the shape');
      return;
    }
  }

  pushStepHistory();
  const removed = state.steps.length - prefix.length;
  state.steps = [...prefix, step];
  state.stepIndex = prefix.length;

  state.model = buildModel(state.steps, state.paper);
  const snapshot = state.model.snapshots[state.stepIndex + 1];
  flatView.setSnapshot(snapshot);
  if (viewer) {
    viewer.setModel(state.model, state.pose, snapshot);
    const before = effectiveAngles(
      state.model,
      state.steps,
      state.stepIndex - 1
    );
    const beforeSplits = effectiveSplits(
      state.model,
      state.steps,
      state.stepIndex - 1
    );
    const after = effectiveAngles(state.model, state.steps, state.stepIndex);
    const afterSplits = effectiveSplits(
      state.model,
      state.steps,
      state.stepIndex
    );
    viewer.setAngles(before, { animate: false, splits: beforeSplits });
    viewer.setAngles(after, {
      animate: true,
      duration: 800,
      splits: afterSplits,
    });
    viewer.autoFrame({ delay: 820 });
  }
  updateUI();
  requestSave();

  if (removed > 0) {
    showToast(
      `${crease ? 'Crease' : 'Fold'} added · ${removed} later step${
        removed === 1 ? '' : 's'
      } removed`
    );
  } else {
    showToast(crease ? 'Crease added' : 'Fold added');
  }
}

function deleteStep(i) {
  if (i < 0 || i >= state.steps.length) return;
  stopPlay();
  pushStepHistory();
  const target = state.steps[i];
  const remove = new Set([i]);
  if (target.type === 'fold') {
    state.steps.forEach((s, idx) => {
      if (s.type === 'open' && s.target === target.id) remove.add(idx);
    });
  }
  const oldIndex = state.stepIndex;
  let removedBefore = 0;
  for (const idx of remove) if (idx <= oldIndex) removedBefore++;
  state.steps = state.steps.filter((_, idx) => !remove.has(idx));
  state.stepIndex = clamp(
    oldIndex - removedBefore,
    -1,
    state.steps.length - 1
  );
  rebuild();
  requestSave();
  showToast(
    remove.size > 1
      ? 'Step and its open pose deleted · Ctrl+Z to undo'
      : 'Step deleted · Ctrl+Z to undo'
  );
}

function removeLastStep() {
  if (!state.steps.length) {
    showToast('There are no folds to remove');
    return;
  }
  deleteStep(state.steps.length - 1);
}

function clearFolds() {
  if (!state.steps.length) {
    showToast('There are no folds to clear');
    return;
  }
  stopPlay();
  pushStepHistory();
  state.steps = [];
  state.stepIndex = -1;
  rebuild();
  requestSave();
  showToast('Folds cleared · Ctrl+Z to undo');
}

function beginEdit(index, key) {
  if (pendingEdit && pendingEdit.index === index && pendingEdit.key === key) {
    return;
  }
  flushPendingEdit();
  const step = state.steps[index];
  if (!step) return;
  pendingEdit = {
    index,
    key,
    oldValue: step[key],
    stepIndex: state.stepIndex,
  };
}

function flushPendingEdit() {
  if (!pendingEdit) return;
  const cap = pendingEdit;
  pendingEdit = null;
  const step = state.steps[cap.index];
  if (!step || step[cap.key] === cap.oldValue) return;
  const snapshot = JSON.parse(JSON.stringify(state.steps));
  if (snapshot[cap.index]) snapshot[cap.index][cap.key] = cap.oldValue;
  stepHistory.push({ steps: snapshot, stepIndex: cap.stepIndex });
  if (stepHistory.length > 30) stepHistory.shift();
  updateChrome();
}

function pushStepHistory() {
  stepHistory.push({
    steps: JSON.parse(JSON.stringify(state.steps)),
    stepIndex: state.stepIndex,
  });
  if (stepHistory.length > 30) stepHistory.shift();
  updateChrome();
}

function undoSteps() {
  flushPendingEdit();
  const snap = stepHistory.pop();
  if (!snap) {
    showToast('Nothing to undo');
    return;
  }
  stopPlay();
  state.steps = snap.steps;
  state.stepIndex = snap.stepIndex;
  rebuild();
  requestSave();
  showToast('Undone');
}

/* ------------------------------------------------------------------ */
/* step playback                                                       */
/* ------------------------------------------------------------------ */

function togglePlay() {
  if (state.playing) {
    stopPlay();
    return;
  }
  if (!state.steps.length) {
    showToast('Add a fold first');
    return;
  }
  if (state.stepIndex >= state.steps.length - 1) {
    selectStep(-1, { animate: false });
  }
  state.playing = true;
  updateChrome();
  const tick = () => {
    if (!state.playing) return;
    if (state.stepIndex >= state.steps.length - 1) {
      stopPlay();
      return;
    }
    selectStep(state.stepIndex + 1, { animate: true, keepPlaying: true });
    playTimer = setTimeout(tick, 1150);
  };
  playTimer = setTimeout(tick, 320);
}

function stopPlay() {
  if (playTimer) {
    clearTimeout(playTimer);
    playTimer = null;
  }
  if (state.playing) {
    state.playing = false;
    updateChrome();
  }
}

/* ------------------------------------------------------------------ */
/* UI                                                                  */
/* ------------------------------------------------------------------ */

function updateUI() {
  renderStepList();
  updateChrome();
  renderInspector();
}

function renderStepList() {
  const list = els.stepList;
  list.innerHTML = '';

  const start = document.createElement('li');
  start.className =
    'step-item is-start' + (state.stepIndex === -1 ? ' is-active' : '');
  start.tabIndex = 0;
  start.innerHTML =
    '<span class="step-num">0</span><span class="step-label"><span>The flat sheet</span></span><span></span>';
  start.addEventListener('click', () => selectStep(-1));
  start.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      selectStep(-1);
    }
  });
  list.appendChild(start);

  state.steps.forEach((s, i) => {
    const li = document.createElement('li');
    const typeClass =
      s.type === 'open' ? 'open' : s.crease ? 'crease' : 'fold';
    li.className = 'step-item' + (state.stepIndex === i ? ' is-active' : '');
    li.tabIndex = 0;
    li.dataset.index = String(i);
    li.innerHTML = `
      <span class="step-num">${i + 1}</span>
      <span class="step-label"><i class="type-dot ${typeClass}"></i><span>${escapeHtml(
      s.label || defaultLabel(s)
    )}</span></span>
      <button class="step-delete" title="Delete this step" aria-label="Delete step ${
        i + 1
      }">×</button>`;
    li.addEventListener('click', (e) => {
      if (e.target.closest('.step-delete')) return;
      selectStep(i);
    });
    li.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectStep(i);
      }
    });
    li.querySelector('.step-delete').addEventListener('click', (e) => {
      e.stopPropagation();
      deleteStep(i);
    });
    list.appendChild(li);
  });

  if (!state.steps.length) {
    const empty = document.createElement('li');
    empty.className = 'step-empty';
    empty.textContent =
      'No folds yet. Open the Fold tab and drag a crease on the sheet.';
    list.appendChild(empty);
  }

  const active = list.querySelector('.is-active');
  if (active) {
    requestAnimationFrame(() => {
      active.scrollIntoView({ block: 'nearest' });
    });
  }
}

function updateChrome() {
  const n = state.steps.length;
  const i = state.stepIndex;
  els.modelName.textContent = state.name || 'Untitled sheet';
  els.paperMeta.textContent = `${state.paper.w} × ${state.paper.h} mm`;

  els.stepCount.textContent =
    i >= 0 ? `${i + 1} / ${n}` : n ? `Sheet / ${n}` : '0 / 0';

  els.stagePill.textContent = i >= 0 ? `Step ${i + 1}` : 'Flat sheet';
  if (i >= 0 && state.steps[i]) {
    const s = state.steps[i];
    els.stageCaption.innerHTML = `
      <span class="stage-caption-kicker">STEP ${i + 1}</span>
      <span class="stage-caption-title">${escapeHtml(
        s.label || defaultLabel(s)
      )}</span>`;
  } else {
    els.stageCaption.innerHTML = `
      <span class="stage-caption-kicker">FLAT SHEET</span>
      <span class="stage-caption-title">The unfolded paper</span>`;
  }

  els.prevBtn.disabled = i <= -1;
  els.nextBtn.disabled = i >= n - 1;
  els.playBtn.disabled = n === 0;
  els.playBtn.classList.toggle('is-playing', state.playing);
  els.playBtn.innerHTML = state.playing
    ? '■&nbsp; Stop'
    : '▶&nbsp; Play';

  els.foldUndoBtn.disabled = stepHistory.length === 0;
  els.removeLastBtn.disabled = n === 0;
  els.clearFoldsBtn.disabled = n === 0;
  refreshPaintTools();
}

function renderInspector() {
  flushPendingEdit();
  const box = els.inspector;
  box.innerHTML = '';

  if (!state.steps.length) {
    const p = document.createElement('p');
    p.className = 'inspector-empty';
    p.innerHTML =
      'No folds yet. Open the <strong>Fold</strong> tab, drag a crease on the sheet, then click the side that folds over.';
    box.appendChild(p);
    return;
  }

  if (state.stepIndex === -1) {
    const p = document.createElement('p');
    p.className = 'inspector-empty';
    p.innerHTML =
      'This is the flat sheet. Pick a step to inspect it, or draw a new fold here.';
    box.appendChild(p);
    return;
  }

  const stepIndex = state.stepIndex;
  const step = state.steps[stepIndex];
  if (!step) return;
  const isOpen = step.type === 'open';
  const isCrease = !!step.crease;

  const head = document.createElement('div');
  head.className = 'inspector-head';
  head.innerHTML = `
    <span class="badge ${isOpen ? 'open' : isCrease ? '' : 'fold'}">${
    isOpen ? 'Open pose' : isCrease ? 'Crease' : 'Fold'
  }</span>`;
  const del = document.createElement('button');
  del.className = 'link-danger';
  del.textContent = 'Delete step';
  del.addEventListener('click', () => deleteStep(state.stepIndex));
  head.appendChild(del);
  box.appendChild(head);

  const labelField = document.createElement('label');
  labelField.className = 'field-label';
  labelField.textContent = 'Instruction';
  labelField.htmlFor = 'stepLabelInput';
  box.appendChild(labelField);

  const labelInput = document.createElement('input');
  labelInput.className = 'text-input';
  labelInput.id = 'stepLabelInput';
  labelInput.type = 'text';
  labelInput.value = step.label || defaultLabel(step);
  labelInput.addEventListener('focus', () => beginEdit(stepIndex, 'label'));
  labelInput.addEventListener('change', flushPendingEdit);
  labelInput.addEventListener('blur', flushPendingEdit);
  labelInput.addEventListener('input', () => {
    step.label = labelInput.value;
    const active = els.stepList.querySelector('.is-active .step-label span');
    if (active) active.textContent = step.label || defaultLabel(step);
    updateChrome();
    requestSave();
  });
  box.appendChild(labelInput);

  const noteField = document.createElement('label');
  noteField.className = 'field-label';
  noteField.textContent = 'Notes';
  noteField.htmlFor = 'stepNoteInput';
  box.appendChild(noteField);

  const noteInput = document.createElement('textarea');
  noteInput.id = 'stepNoteInput';
  noteInput.value = step.note || '';
  noteInput.placeholder = 'Add a note about this step…';
  noteInput.addEventListener('focus', () => beginEdit(stepIndex, 'note'));
  noteInput.addEventListener('change', flushPendingEdit);
  noteInput.addEventListener('blur', flushPendingEdit);
  noteInput.addEventListener('input', () => {
    step.note = noteInput.value;
    requestSave();
  });
  box.appendChild(noteInput);

  if (!isOpen && !isCrease) {
    box.appendChild(
      angleControl(
        'Fold angle in 3D',
        step.angle == null ? 180 : step.angle,
        -180,
        180,
        (v) => {
          step.angle = v;
          viewer?.setAngles(
            effectiveAngles(state.model, state.steps, state.stepIndex),
            { animate: false, splits: currentSplits() }
          );
          requestSave();
        },
        'From −180° to 180°. ±180° is fully folded; the sign rotates the flap in the opposite direction.',
        stepIndex
      )
    );
    box.appendChild(layerControl(step));
    if ((step.layer || 'all') === 'all') {
      box.appendChild(bothSidesControl(step));
    }
  } else if (isOpen) {
    box.appendChild(
      angleControl(
        'Open to',
        step.angle == null ? 0 : step.angle,
        -180,
        180,
        (v) => {
          step.angle = v;
          viewer?.setAngles(
            effectiveAngles(state.model, state.steps, state.stepIndex),
            { animate: false, splits: currentSplits() }
          );
          requestSave();
        },
        'From −180° to 180°. Positive and negative open the model in opposite directions; this only changes the 3D pose.',
        stepIndex
      )
    );
    box.appendChild(bothSidesControl(step));
  } else {
    const note = document.createElement('p');
    note.className = 'field-note';
    note.textContent =
      'Guide crease only — it marks the paper but does not move any of it.';
    box.appendChild(note);
  }

}

function currentSplits() {
  if (!state.model) return [];
  return effectiveSplits(state.model, state.steps, state.stepIndex);
}

function layerControl(step) {
  const wrap = document.createElement('div');
  const label = document.createElement('label');
  label.className = 'field-label';
  label.textContent = 'Layer';
  label.htmlFor = 'stepLayerInput';

  const select = document.createElement('select');
  select.id = 'stepLayerInput';
  select.className = 'mini-select';
  select.style.width = '100%';
  for (const [value, text] of [
    ['all', 'All layers'],
    ['right', 'Right half of the sheet'],
    ['left', 'Left half of the sheet'],
  ]) {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = text;
    select.appendChild(opt);
  }
  select.value = step.layer || 'all';
  select.addEventListener('change', () => {
    pushStepHistory();
    step.layer = select.value;
    if (step.layer !== 'all') step.bothSides = false;
    rebuild();
    requestSave();
    showToast('Layer changed — folds rebuilt');
  });

  const note = document.createElement('p');
  note.className = 'field-note';
  note.textContent = 'Only paper from this half of the sheet moves.';
  wrap.appendChild(label);
  wrap.appendChild(select);
  wrap.appendChild(note);
  return wrap;
}

function bothSidesControl(step) {
  const wrap = document.createElement('div');
  const label = document.createElement('label');
  label.className = 'check-field';
  label.style.marginTop = '10px';
  label.title = 'Split the angle equally across the two sides of the crease.';

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = 'bothSidesInput';
  input.checked = !!step.bothSides;
  input.addEventListener('change', () => {
    step.bothSides = input.checked;
    if (viewer) {
      viewer.setAngles(
        effectiveAngles(state.model, state.steps, state.stepIndex),
        {
          splits: currentSplits(),
          animate: true,
          duration: 420,
        }
      );
      viewer.autoFrame({ delay: 430 });
    }
    requestSave();
  });

  const text = document.createElement('span');
  text.textContent = 'Move both sides oppositely';
  label.appendChild(input);
  label.appendChild(text);
  wrap.appendChild(label);

  const note = document.createElement('p');
  note.className = 'field-note';
  note.textContent = 'The angle is divided equally — each side gets half.';
  wrap.appendChild(note);
  return wrap;
}

function angleControl(labelText, value, min, max, onChange, hint, editIndex) {
  const wrap = document.createElement('div');
  const id = `angle-${Math.random().toString(36).slice(2, 8)}`;
  const label = document.createElement('label');
  label.className = 'field-label';
  label.textContent = labelText;
  label.htmlFor = id;
  wrap.appendChild(label);

  const row = document.createElement('div');
  row.className = 'angle-row';
  const range = document.createElement('input');
  range.id = id;
  range.type = 'range';
  range.min = String(min);
  range.max = String(max);
  range.step = '1';
  range.value = String(value);
  const out = document.createElement('span');
  out.className = 'angle-value';
  out.textContent = `${value}°`;
  range.addEventListener('input', () => {
    if (editIndex != null) beginEdit(editIndex, 'angle');
    const v = Number(range.value);
    out.textContent = `${v}°`;
    onChange(v);
  });
  if (editIndex != null) {
    range.addEventListener('change', flushPendingEdit);
    range.addEventListener('blur', flushPendingEdit);
  }
  row.appendChild(range);
  row.appendChild(out);
  wrap.appendChild(row);

  if (hint) {
    const p = document.createElement('p');
    p.className = 'field-note';
    p.textContent = hint;
    wrap.appendChild(p);
  }
  return wrap;
}

/* ------------------------------------------------------------------ */
/* paint controls                                                      */
/* ------------------------------------------------------------------ */

function buildSwatches() {
  els.swatches.innerHTML = '';
  SWATCHES.forEach((color) => {
    const b = document.createElement('button');
    b.className = 'swatch';
    b.style.background = color;
    b.type = 'button';
    b.title = color;
    b.setAttribute('aria-label', `Colour ${color}`);
    b.dataset.color = color;
    b.addEventListener('click', () => {
      paint.setColor(color);
      paint.setEraser(false);
      syncPaintControls();
    });
    els.swatches.appendChild(b);
  });
}

function syncPaintControls() {
  els.colorInput.value = normalizeHex(paint.color);
  els.sizeRange.value = String(paint.size);
  els.sizeValue.textContent = String(Math.round(paint.size));
  els.eraserBtn.classList.toggle('is-active', paint.eraser);
  els.mirrorBtn.classList.toggle('is-active', paint.mirror);
  [...els.swatches.querySelectorAll('.swatch')].forEach((b) => {
    b.classList.toggle(
      'is-active',
      !paint.eraser && b.dataset.color.toLowerCase() === paint.color.toLowerCase()
    );
  });
  refreshPaintTools();
}

function refreshPaintTools() {
  els.paintUndoBtn.disabled = paint.undoStack.length === 0;
}

function wireEvents() {
  els.tabPaint.addEventListener('click', () => setMode('paint'));
  els.tabFold.addEventListener('click', () => setMode('fold'));

  els.colorInput.addEventListener('input', () => {
    paint.setColor(els.colorInput.value);
    paint.setEraser(false);
    syncPaintControls();
  });
  els.sizeRange.addEventListener('input', () => {
    paint.setSize(Number(els.sizeRange.value));
    els.sizeValue.textContent = String(Math.round(paint.size));
  });
  els.eraserBtn.addEventListener('click', () => {
    paint.setEraser(!paint.eraser);
    syncPaintControls();
  });
  els.mirrorBtn.addEventListener('click', () => {
    paint.setMirror(!paint.mirror);
    syncPaintControls();
    requestSave();
  });
  els.paintUndoBtn.addEventListener('click', () => {
    if (paint.undo()) {
      if (viewer) viewer.markPaintDirty();
      flatView.render();
      refreshPaintTools();
      requestSave();
    }
  });
  els.clearPaintBtn.addEventListener('click', () => {
    paint.clear();
    if (viewer) viewer.markPaintDirty();
    flatView.render();
    refreshPaintTools();
    requestSave();
    showToast('Painting cleared · Undo to restore');
  });

  els.foldAngle.addEventListener('input', () => {
    const v = Number(els.foldAngle.value);
    els.foldAngleValue.textContent = `${v}°`;
    flatView.setFoldSettings({ angle: v });
  });
  els.creaseOnly.addEventListener('change', () => {
    flatView.setFoldSettings({ crease: els.creaseOnly.checked });
    flatView.refreshHint();
  });
  els.foldUndoBtn.addEventListener('click', undoSteps);
  els.removeLastBtn.addEventListener('click', removeLastStep);
  els.clearFoldsBtn.addEventListener('click', clearFolds);

  els.prevBtn.addEventListener('click', () =>
    selectStep(state.stepIndex - 1, { animate: true })
  );
  els.nextBtn.addEventListener('click', () =>
    selectStep(state.stepIndex + 1, { animate: true })
  );
  els.playBtn.addEventListener('click', togglePlay);

  els.frameBtn.addEventListener('click', () => viewer?.resetCamera());

  els.exportPdfBtn.addEventListener('click', onExportPdf);
  els.pdfDismiss.addEventListener('click', hidePdfBar);
  els.pick3dBtn.addEventListener('click', togglePick3d);
  els.threeCanvas.addEventListener('pointerdown', onPickPointerDown);
  els.threeCanvas.addEventListener('pointerup', onPickPointerUp);
  flatView.onCancel = () => clearPick3d();

  els.resetSampleBtn.addEventListener('click', () => {
    if (!confirm('Reset to the sample paper plane? This replaces your folds and painting.')) return;
    loadSample(false);
    setMode('paint');
  });
  els.newSheetBtn.addEventListener('click', () => {
    if (!confirm('Start a new blank sheet? This clears your folds and painting.')) return;
    loadBlank();
    setMode('paint');
  });

  els.helpBtn.addEventListener('click', () => els.helpDialog.showModal());
  els.helpClose.addEventListener('click', () => els.helpDialog.close());
  els.helpDialog.addEventListener('click', (e) => {
    if (e.target === els.helpDialog) els.helpDialog.close();
  });

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('pagehide', flushSave);
  window.addEventListener('beforeunload', flushSave);
}

function setMode(mode) {
  if (state.mode === mode) {
    if (mode === 'fold') flatView.refreshHint();
    return;
  }
  state.mode = mode;
  const paintMode = mode === 'paint';
  els.tabPaint.classList.toggle('is-active', paintMode);
  els.tabFold.classList.toggle('is-active', !paintMode);
  els.tabPaint.setAttribute('aria-selected', String(paintMode));
  els.tabFold.setAttribute('aria-selected', String(!paintMode));
  els.paintTools.classList.toggle('hidden', !paintMode);
  els.foldTools.classList.toggle('hidden', paintMode);
  flatView.setMode(mode);
  if (paintMode) {
    els.flatHint.textContent =
      'Paint the sheet — your design wraps onto the folds';
  } else {
    flatView.refreshHint();
  }
}

/* ------------------------------------------------------------------ */
/* 3D crease picker                                                    */
/* ------------------------------------------------------------------ */

function setPickHint(text) {
  els.stagePickHint.textContent = text || '';
  els.stagePickHint.classList.toggle('hidden', !text);
}

function clearPick3d() {
  pick3d.active = false;
  pick3d.first = null;
  pickDown = null;
  if (viewer) viewer.clearPickMarkers();
  els.pick3dBtn.classList.remove('is-active');
  els.pick3dBtn.setAttribute('aria-pressed', 'false');
  els.threeCanvas.style.cursor = '';
  setPickHint('');
}

function togglePick3d() {
  if (!viewer) {
    showToast('3D picking needs WebGL');
    return;
  }
  if (pick3d.active) {
    clearPick3d();
    return;
  }
  stopPlay();
  flatView.cancelInteraction();
  clearPick3d();
  pick3d.active = true;
  pick3d.first = null;
  els.pick3dBtn.classList.add('is-active');
  els.pick3dBtn.setAttribute('aria-pressed', 'true');
  els.threeCanvas.style.cursor = 'crosshair';
  setPickHint('Click two points on the model');
}

function onPickPointerDown(e) {
  if (!pick3d.active || e.button !== 0) return;
  pickDown = { x: e.clientX, y: e.clientY };
}

function onPickPointerUp(e) {
  if (!pick3d.active) {
    pickDown = null;
    return;
  }
  if (!pickDown) return;
  const moved = Math.hypot(e.clientX - pickDown.x, e.clientY - pickDown.y);
  pickDown = null;
  if (moved > 7) return;
  handle3dPick(e.clientX, e.clientY);
}

function handle3dPick(clientX, clientY) {
  if (!viewer || !state.model) return;
  const hit = viewer.pickUv(clientX, clientY);
  if (!hit) {
    showToast('Click on the paper model');
    return;
  }

  if (!pick3d.first) {
    pick3d.first = hit;
    viewer.showPickMarkers([hit.point]);
    setPickHint('Click the second point');
    return;
  }

  const first = pick3d.first;
  const snapshot = state.model.snapshots[state.stepIndex + 1];
  const a = flatPointFromUv(snapshot, first.uv.x, first.uv.y);
  const b = flatPointFromUv(snapshot, hit.uv.x, hit.uv.y);
  if (!a || !b) {
    showToast('Could not map that crease onto the paper');
    return;
  }
  if (Math.hypot(a.x - b.x, a.y - b.y) < 1) {
    showToast('Those points land on the same spot — pick further apart');
    return;
  }

  if (els.creaseOnly.checked) {
    viewer.showPickMarkers([first.point, hit.point]);
    onCommitFold({ a, b, side: 1, angle: 0, crease: true });
    return;
  }

  viewer.showPickMarkers([first.point, hit.point]);
  pick3d.active = false;
  pick3d.first = null;
  els.pick3dBtn.classList.remove('is-active');
  els.pick3dBtn.setAttribute('aria-pressed', 'false');
  els.threeCanvas.style.cursor = '';
  setPickHint('');
  setMode('fold');
  flatView.setPendingLine(a, b);
  showToast('Crease set — pick the moving side in the flat view');
}

/* ------------------------------------------------------------------ */
/* PDF export                                                          */
/* ------------------------------------------------------------------ */

function showPdfBar({ blob, filename, pages }) {
  if (pdfObjectUrl) URL.revokeObjectURL(pdfObjectUrl);
  pdfObjectUrl = URL.createObjectURL(blob);
  els.pdfDownload.href = pdfObjectUrl;
  els.pdfDownload.download = filename;
  els.pdfBarMeta.textContent = `${pages} pages · ${filename}`;
  els.pdfBar.classList.remove('hidden');
}

function hidePdfBar() {
  els.pdfBar.classList.add('hidden');
  els.pdfDownload.removeAttribute('href');
  if (pdfObjectUrl) {
    URL.revokeObjectURL(pdfObjectUrl);
    pdfObjectUrl = null;
  }
}

async function onExportPdf() {
  const btn = els.exportPdfBtn;
  if (btn.disabled) return;
  if (!state.steps.length) {
    showToast('Add some folds before exporting');
    return;
  }
  stopPlay();
  clearPick3d();
  hidePdfBar();
  btn.disabled = true;
  btn.textContent = 'Preparing…';
  try {
    const result = await exportInstructionsPdf({
      name: state.name || 'Paper fold',
      steps: state.steps,
      model: state.model,
      paper: state.paper,
      viewer,
      flatView,
      onProgress: (text) => {
        btn.textContent = text;
      },
    });
    showPdfBar(result);
  } catch (err) {
    console.error('PDF export failed', err);
    showToast('Could not create the PDF');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Export PDF';
    if (viewer && state.model) {
      const snapshot = state.model.snapshots[state.stepIndex + 1];
      viewer.setCreaseSnapshot(snapshot);
      viewer.setAngles(
        effectiveAngles(state.model, state.steps, state.stepIndex),
        { animate: false, splits: currentSplits() }
      );
    }
    flatView.render();
  }
}

/* ------------------------------------------------------------------ */
/* keyboard                                                            */
/* ------------------------------------------------------------------ */

function onKeyDown(e) {
  if (e.defaultPrevented) return;
  if (els.helpDialog.open) return;
  const t = e.target;
  if (
    t instanceof HTMLElement &&
    (t.matches('input, textarea, select') || t.isContentEditable)
  ) {
    return;
  }
  if (e.key === 'Escape') {
    if (pick3d.active) {
      e.preventDefault();
      clearPick3d();
    }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (state.mode === 'paint') {
      if (paint.undo()) {
        if (viewer) viewer.markPaintDirty();
        flatView.render();
        refreshPaintTools();
        requestSave();
        showToast('Stroke undone');
      }
    } else {
      undoSteps();
    }
    return;
  }
  if (e.key === 'ArrowLeft') {
    e.preventDefault();
    selectStep(state.stepIndex - 1, { animate: true });
  } else if (e.key === 'ArrowRight') {
    e.preventDefault();
    selectStep(state.stepIndex + 1, { animate: true });
  } else if (e.key === ' ') {
    if (t instanceof HTMLElement && t.closest('button')) return;
    e.preventDefault();
    togglePlay();
  } else if (e.key.toLowerCase() === 'p') {
    setMode('paint');
  } else if (e.key.toLowerCase() === 'f') {
    setMode('fold');
  }
}

/* ------------------------------------------------------------------ */
/* persistence                                                         */
/* ------------------------------------------------------------------ */

function requestSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 600);
}

function flushSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    if (!saveCachePng || saveCacheVersion !== paint.version) {
      saveCachePng = paint.exportPNG();
      saveCacheVersion = paint.version;
    }
    const data = {
      v: 1,
      name: state.name,
      paper: state.paper,
      pose: state.pose,
      steps: state.steps,
      stepIndex: state.stepIndex,
      paint: saveCachePng,
      color: paint.color,
      size: paint.size,
      mirror: paint.mirror,
    };
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    saveFailed = false;
  } catch (err) {
    console.warn('Could not save to localStorage', err);
    if (!saveFailed) {
      saveFailed = true;
      showToast('Could not save — browser storage is full');
    }
  }
}

function readSaved() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.steps)) return null;
    if (!data.steps.every(isValidStep)) return null;
    return data;
  } catch {
    return null;
  }
}

function validPose(pose) {
  return (
    Array.isArray(pose) &&
    pose.length > 0 &&
    pose.every(
      (p) =>
        p &&
        Array.isArray(p.axis) &&
        p.axis.length === 3 &&
        p.axis.every(Number.isFinite) &&
        Number.isFinite(p.deg)
    )
  );
}

function isValidStep(s) {
  if (!s || (s.type !== 'fold' && s.type !== 'open')) return false;
  if (s.type === 'open') return typeof s.target === 'string';
  return (
    Array.isArray(s.line) &&
    s.line.length === 2 &&
    s.line.every(
      (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)
    )
  );
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function countVerts(faces) {
  let n = 0;
  for (const f of faces || []) n += f.pts.length;
  return n;
}

function defaultLabel(s) {
  if (s.type === 'open') return 'Open pose';
  return s.crease ? 'Crease' : 'Fold';
}

function round1(v) {
  return Math.round(v * 10) / 10;
}

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => {
    switch (c) {
      case '&': return '&amp;';
      case '<': return '&lt;';
      case '>': return '&gt;';
      case '"': return '&quot;';
      default: return '&#39;';
    }
  });
}

function normalizeHex(color) {
  if (/^#[0-9a-f]{6}$/i.test(color)) return color;
  return '#1f5f8b';
}

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add('is-visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.remove('is-visible');
  }, 2400);
}

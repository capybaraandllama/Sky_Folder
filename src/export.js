/**
 * PDF instruction booklet.
 *
 * Each step gets a high-resolution flat diagram of the paper *before* the
 * fold (with the next crease highlighted and the moving side tinted) plus a
 * 3D render of the result. The booklet also includes a cover and a full
 * crease-pattern reference page.
 */

import { effectiveAngles, effectiveSplits } from './geometry.js';

const PAGE_W = 210;
const PAGE_H = 297;
const M = 15;

const INK = [38, 35, 30];
const MUTED = [116, 108, 95];
const FAINT = [162, 153, 138];
const ACCENT = [200, 80, 47];
const RULE = [228, 221, 209];

const THREE_W = 1200;
const THREE_H = 900;
const FLAT_W = 800;
const FLAT_H = 1020;
const PATTERN_W = 800;
const PATTERN_H = 1090;

let jsPdfPromise = null;

function loadJsPdf() {
  if (window.jspdf && window.jspdf.jsPDF) {
    return Promise.resolve(window.jspdf.jsPDF);
  }
  if (!jsPdfPromise) {
    jsPdfPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = './vendor/jspdf/jspdf.umd.min.js';
      s.async = true;
      s.onload = () => {
        if (window.jspdf && window.jspdf.jsPDF) resolve(window.jspdf.jsPDF);
        else reject(new Error('PDF library did not initialise'));
      };
      s.onerror = () => reject(new Error('Could not load the PDF library'));
      document.head.appendChild(s);
    });
  }
  return jsPdfPromise;
}

function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function textColor(doc, color) {
  doc.setTextColor(color[0], color[1], color[2]);
}

function drawColor(doc, color) {
  doc.setDrawColor(color[0], color[1], color[2]);
}

function textBlock(doc, text, x, y, width, size, color, lineHeight, font = 'normal') {
  doc.setFont('helvetica', font);
  doc.setFontSize(size);
  textColor(doc, color);
  const lines = doc.splitTextToSize(String(text || ''), width);
  lines.forEach((line, i) => doc.text(line, x, y + i * lineHeight));
  return { count: lines.length, height: lines.length * lineHeight };
}

function kicker(doc, text, x, y, color = ACCENT) {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.4);
  textColor(doc, color);
  doc.setCharSpace(1.1);
  doc.text(text, x, y);
  doc.setCharSpace(0);
}

function footer(doc, page, total, name) {
  drawColor(doc, RULE);
  doc.setLineWidth(0.2);
  doc.line(M, 282, PAGE_W - M, 282);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  textColor(doc, FAINT);
  const short = name.length > 58 ? `${name.slice(0, 55)}…` : name;
  doc.text(`Fold  ·  ${short}`, M, 287);
  doc.text(`${page} / ${total}`, PAGE_W - M, 287, { align: 'right' });
}

function defaultNote(step) {
  if (step.type === 'open') return 'Open the model in 3D to the shown angle.';
  if (step.crease) return 'Press this crease. No paper moves in this step.';
  return 'Fold the tinted side over along the dashed line.';
}

function flatCaption(step) {
  if (step.type === 'open') {
    return `No new crease — this step only changes the 3D pose${
      step.bothSides ? ' on both sides' : ''
    }.`;
  }
  if (step.crease) {
    return 'Crease along the red dashed line. The paper does not move.';
  }
  const layerNote =
    step.layer === 'right'
      ? ' Only the right half of the sheet moves.'
      : step.layer === 'left'
      ? ' Only the left half of the sheet moves.'
      : '';
  return (
    (step.bothSides
      ? 'Fold along the red dashed line. Both sides move, each by half the angle.'
      : 'Fold along the red dashed line. The tinted side moves.') + layerNote
  );
}

function resultCaption(step) {
  if (step.type === 'open') return 'The opened pose.';
  if (step.crease) return 'The marked sheet, still flat.';
  return 'The paper after this fold.';
}

function metaText(step) {
  if (step.type === 'open') {
    const a = step.angle == null ? 0 : step.angle;
    return `Opened to ${a}°${step.bothSides ? ' (split both sides)' : ''} in 3D`;
  }
  if (step.crease) return 'Guide crease only';
  const a = step.angle == null ? 180 : step.angle;
  return `3D fold angle: ${a}°${step.bothSides ? ' (both sides)' : ''}`;
}

function placeholder3d() {
  const c = document.createElement('canvas');
  c.width = THREE_W;
  c.height = THREE_H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, THREE_W, THREE_H);
  ctx.strokeStyle = '#e8e2d7';
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, THREE_W - 2, THREE_H - 2);
  ctx.fillStyle = '#a59c8c';
  ctx.font = '32px Helvetica, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('3D preview unavailable in this browser', THREE_W / 2, THREE_H / 2);
  return c.toDataURL('image/png');
}

function drawCover(doc, { name, paper, steps, cover3d, totalPages }) {
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, PAGE_W, PAGE_H, 'F');

  drawColor(doc, ACCENT);
  doc.setLineWidth(1.4);
  doc.line(M, 18, M + 24, 18);
  kicker(doc, 'FOLDING INSTRUCTIONS', M, 26);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(30);
  textColor(doc, INK);
  const nameLines = doc.splitTextToSize(name, PAGE_W - 2 * M);
  nameLines.forEach((line, i) => doc.text(line, M, 43 + i * 12));

  const imgW = PAGE_W - 2 * M;
  const imgH = (imgW * THREE_H) / THREE_W;
  const imgY = 55 + (nameLines.length - 1) * 12;
  doc.addImage(cover3d, 'PNG', M, imgY, imgW, imgH);
  drawColor(doc, RULE);
  doc.setLineWidth(0.25);
  doc.rect(M, imgY, imgW, imgH);

  let y = imgY + imgH + 16;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  textColor(doc, MUTED);
  doc.text(
    `${steps} step${steps === 1 ? '' : 's'}   ·   ${paper.w} × ${paper.h} mm sheet`,
    M,
    y
  );
  y += 9;

  let block = textBlock(
    doc,
    'Each step shows the flat fold to make and the result in 3D.',
    M,
    y,
    imgW,
    9.5,
    MUTED,
    4.8
  );
  y += block.height + 3;

  textBlock(
    doc,
    'Violet dotted lines are existing creases. The red dashed line is the next fold. Tinted paper moves.',
    M,
    y,
    imgW,
    9,
    FAINT,
    4.6
  );

  footer(doc, 1, totalPages, name);
}

function drawPatternPage(doc, { name, patternPng, final3d, totalPages }) {
  doc.addPage();
  drawColor(doc, ACCENT);
  doc.setLineWidth(1.2);
  doc.line(M, 18, M + 20, 18);
  kicker(doc, 'REFERENCE', M, 26);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(21);
  textColor(doc, INK);
  doc.text('The folding pattern', M, 41);
  drawColor(doc, RULE);
  doc.setLineWidth(0.3);
  doc.line(M, 47, PAGE_W - M, 47);

  const pw = 110;
  const ph = (pw * PATTERN_H) / PATTERN_W;
  const px = M;
  const py = 56;
  doc.addImage(patternPng, 'PNG', px, py, pw, ph);
  drawColor(doc, RULE);
  doc.setLineWidth(0.25);
  doc.rect(px, py, pw, ph);
  textBlock(
    doc,
    'The unfolded sheet with every crease.',
    px,
    py + ph + 6,
    pw,
    8.6,
    MUTED,
    4.2
  );

  const lx = 132;
  const lw = 63;
  kicker(doc, 'HOW TO READ', lx, 58);
  let y = 66;
  for (const item of [
    'Violet dotted lines are creases.',
    'On each step page, the red dashed line is the next fold.',
    'Tinted paper is the side that moves.',
    'The 3D panel shows the result.',
  ]) {
    const b = textBlock(doc, item, lx, y, lw, 9, MUTED, 4.4);
    y += b.height + 2.5;
  }

  const tw = 63;
  const th = (tw * THREE_H) / THREE_W;
  const ty = Math.max(118, y + 8);
  doc.addImage(final3d, 'PNG', lx, ty, tw, th);
  drawColor(doc, RULE);
  doc.setLineWidth(0.25);
  doc.rect(lx, ty, tw, th);
  textBlock(doc, 'The finished model.', lx, ty + th + 5.5, tw, 8.6, MUTED, 4.2);

  footer(doc, 2, totalPages, name);
}

function drawStepPage(
  doc,
  { name, step, index, total, flatPng, threePng, totalPages }
) {
  doc.addPage();
  drawColor(doc, ACCENT);
  doc.setLineWidth(1.2);
  doc.line(M, 18, M + 20, 18);
  kicker(doc, `STEP ${index + 1}`, M, 26);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  textColor(doc, FAINT);
  doc.text(`${index + 1} / ${total}`, PAGE_W - M, 25, { align: 'right' });

  const label =
    step.label || (step.type === 'open' ? 'Open pose' : step.crease ? 'Crease' : 'Fold');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  textColor(doc, INK);
  const labelLines = doc.splitTextToSize(label, PAGE_W - 2 * M);
  labelLines.forEach((line, i) => doc.text(line, M, 40 + i * 9));
  const ruleY = 47 + (labelLines.length - 1) * 9;
  drawColor(doc, RULE);
  doc.setLineWidth(0.3);
  doc.line(M, ruleY, PAGE_W - M, ruleY);
  const y0 = ruleY + 9;

  // flat diagram, before the step
  const fw = 78;
  const fh = (fw * FLAT_H) / FLAT_W;
  doc.addImage(flatPng, 'PNG', M, y0, fw, fh);
  drawColor(doc, RULE);
  doc.setLineWidth(0.25);
  doc.rect(M, y0, fw, fh);
  kicker(doc, 'FLAT VIEW', M, y0 + fh + 7, FAINT);
  textBlock(doc, flatCaption(step), M, y0 + fh + 12, fw, 8.6, MUTED, 4.2);

  // 3D result
  const tw = 96;
  const th = (tw * THREE_H) / THREE_W;
  const tx = 99;
  const ty = y0 + 6;
  doc.addImage(threePng, 'PNG', tx, ty, tw, th);
  drawColor(doc, RULE);
  doc.setLineWidth(0.25);
  doc.rect(tx, ty, tw, th);
  kicker(doc, '3D RESULT', tx, ty + th + 7, FAINT);
  textBlock(doc, resultCaption(step), tx, ty + th + 12, tw, 8.6, MUTED, 4.2);

  // notes
  const noteY = y0 + 121;
  drawColor(doc, RULE);
  doc.setLineWidth(0.25);
  doc.line(M, noteY - 5, PAGE_W - M, noteY - 5);
  kicker(doc, 'NOTES', M, noteY);

  const note = step.note || defaultNote(step);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const noteLines = doc.splitTextToSize(note, PAGE_W - 2 * M);
  const maxLines = Math.max(4, Math.floor((274 - (noteY + 7)) / 5.1) - 1);
  const shown = noteLines.slice(0, maxLines);
  textColor(doc, MUTED);
  shown.forEach((line, i) => doc.text(line, M, noteY + 7 + i * 5.1));

  const metaY = noteY + 7 + shown.length * 5.1 + 5;
  doc.setFontSize(9);
  textColor(doc, FAINT);
  doc.text(metaText(step), M, metaY);

  footer(doc, 3 + index, totalPages, name);
}

function slugify(name) {
  const s = String(name || 'paper-fold')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'paper-fold';
}

/**
 * Build and download the PDF.
 * The viewer is suspended while the instruction poses are rendered, then
 * restored. The app refreshes its live step afterwards.
 */
export async function exportInstructionsPdf({
  name,
  steps,
  model,
  paper,
  viewer,
  flatView,
  onProgress,
}) {
  if (!steps || !steps.length) throw new Error('No folds to export');
  if (!model || !flatView) throw new Error('Nothing to export');

  onProgress?.('Loading PDF engine…');
  const JsPDF = await loadJsPdf();
  await tick();

  const n = steps.length;
  const totalPages = 2 + n;

  // 3D renders: cover (final) + the result of every step.
  onProgress?.('Rendering 3D views…');
  const poses = [
    {
      angles: effectiveAngles(model, steps, n - 1),
      splits: effectiveSplits(model, steps, n - 1),
      creaseFaces: model.snapshots[n],
    },
  ];
  for (let i = 0; i < n; i++) {
    poses.push({
      angles: effectiveAngles(model, steps, i),
      splits: effectiveSplits(model, steps, i),
      creaseFaces: model.snapshots[i + 1],
    });
  }

  let images3d = [];
  if (viewer) {
    images3d = await viewer.captureSeries(poses, {
      width: THREE_W,
      height: THREE_H,
      onProgress: (done, total) =>
        onProgress?.(`Rendering 3D ${done}/${total}…`),
    });
  }
  const placeholder = placeholder3d();
  const cover3d = images3d[0] || placeholder;
  const step3d = steps.map((_, i) => images3d[i + 1] || placeholder);

  // Flat diagrams: full crease pattern + each step's "before" state.
  const patternCanvas = document.createElement('canvas');
  flatView.renderExportPattern(patternCanvas, {
    faces: model.snapshots[n],
    width: PATTERN_W,
    height: PATTERN_H,
  });
  const patternPng = patternCanvas.toDataURL('image/png');

  const step2d = [];
  for (let i = 0; i < n; i++) {
    const canvas = document.createElement('canvas');
    flatView.renderExportStep(canvas, {
      faces: model.snapshots[i],
      step: steps[i],
      width: FLAT_W,
      height: FLAT_H,
    });
    step2d.push(canvas.toDataURL('image/png'));
    onProgress?.(`Drawing flat view ${i + 1}/${n}…`);
    await tick();
  }

  onProgress?.('Building PDF…');
  await tick();

  const doc = new JsPDF({ unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({
    title: `${name} — folding instructions`,
    subject: 'Paper folding instructions',
    creator: 'Fold',
    author: 'Fold',
  });

  drawCover(doc, { name, paper, steps: n, cover3d, totalPages });
  drawPatternPage(doc, { name, patternPng, final3d: cover3d, totalPages });
  steps.forEach((step, i) => {
    drawStepPage(doc, {
      name,
      step,
      index: i,
      total: n,
      flatPng: step2d[i],
      threePng: step3d[i],
      totalPages,
    });
  });

  const filename = `fold-${slugify(name)}-instructions.pdf`;
  const blob = doc.output('blob');
  return { blob, filename, pages: totalPages };
}

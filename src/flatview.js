/**
 * The left-hand 2D workspace.
 *  - "paint" mode: the flat sheet, ready for painting
 *  - "fold" mode:  the current flat folded state, plus a fold-line designer
 */

import { composeXform, cross } from './geometry.js';

const MARGIN = 30;
const PAPER_RADIUS = 3;

export class FlatView {
  constructor(canvas, paint) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.paint = paint;
    this.paper = paint.paper;

    this.mode = 'paint';
    this.snapshot = null;
    this.pending = null; // {a:{x,y}, b:{x,y}}
    this.hoverSide = 0;
    this.pointer = null; // {sx, sy, x, y, inside}
    this.drag = null; // {a:{x,y}, b:{x,y}}
    this.painting = false;
    this.snap = null; // {x,y} in paper coords, for start endpoint
    this.foldSettings = { angle: 180, crease: false };

    this.onCommitFold = null;
    this.onStatus = null;
    this.onPaint = null;

    this.width = 1;
    this.height = 1;
    this.dpr = 1;

    this._silhouette = document.createElement('canvas');
    this._silCtx = this._silhouette.getContext('2d');

    this._raf = null;
    this.canvas.style.cursor = 'none';
    this._bind();
    this._resize();

    this._ro = new ResizeObserver(() => {
      this._resize();
      this.render();
    });
    this._ro.observe(canvas);
  }

  /* ---------------------------------------------------------------- */
  /* setup                                                             */
  /* ---------------------------------------------------------------- */

  setMode(mode) {
    if (this.mode === mode) return;
    this.cancelInteraction();
    this.mode = mode;
    this.pointer = null;
    this.snap = null;
    this.canvas.style.cursor = mode === 'fold' ? 'crosshair' : 'none';
    this.render();
  }

  setSnapshot(faces) {
    this.snapshot = faces;
    this.render();
  }

  /** Use a crease defined elsewhere (e.g. drawn on the 3D model). */
  setPendingLine(a, b) {
    this.pending = { a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } };
    this.drag = null;
    this.hoverSide = 0;
    this.snap = null;
    if (this.mode === 'fold') this._setFoldHint();
    this.requestRender();
  }

  setFoldSettings(settings) {
    this.foldSettings = { ...this.foldSettings, ...settings };
  }

  setStatus(text) {
    if (this.onStatus) this.onStatus(text);
  }

  /* ---------------------------------------------------------------- */
  /* layout                                                            */
  /* ---------------------------------------------------------------- */

  _resize() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (w === this.width && h === this.height && dpr === this.dpr) return;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this._silhouette.width = this.canvas.width;
    this._silhouette.height = this.canvas.height;
    this.render();
  }

  _viewFor(width, height, margin = MARGIN) {
    const W = this.paper.w;
    const H = this.paper.h;
    const s = Math.min(
      (width - margin * 2) / W,
      (height - margin * 2) / H
    );
    const pw = s * W;
    const ph = s * H;
    return { s, ox: (width - pw) / 2, oy: (height - ph) / 2, pw, ph };
  }

  _view() {
    const W = this.paper.w;
    const H = this.paper.h;
    const top = 36;
    const left = 46;
    const right = 20;
    const bottom = 22;
    const availW = Math.max(40, this.width - left - right);
    const availH = Math.max(40, this.height - top - bottom);
    const s = Math.min(availW / W, availH / H);
    const pw = s * W;
    const ph = s * H;
    return {
      s,
      ox: left + (availW - pw) / 2,
      oy: top + (availH - ph) / 2,
      pw,
      ph,
    };
  }

  _boundsOfFaces(faces, line) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const add = (x, y) => {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    };
    for (const f of faces || []) for (const p of f.pts) add(p.x, p.y);
    if (line) for (const p of line) add(p[0], p[1]);
    if (!Number.isFinite(minX)) {
      return { minX: 0, minY: 0, maxX: this.paper.w, maxY: this.paper.h };
    }
    return { minX, minY, maxX, maxY };
  }

  _viewForBounds(width, height, bounds, margin) {
    const W = this.paper.w;
    const H = this.paper.h;
    const bw = Math.max(bounds.maxX - bounds.minX, 1e-3);
    const bh = Math.max(bounds.maxY - bounds.minY, 1e-3);
    const s = Math.min(
      (width - margin * 2) / bw,
      (height - margin * 2) / bh
    );
    const cx = (bounds.minX + bounds.maxX) / 2;
    const cy = (bounds.minY + bounds.maxY) / 2;
    return {
      s,
      ox: width / 2 - cx * s,
      oy: height / 2 - (H - cy) * s,
      pw: s * W,
      ph: s * H,
    };
  }

  _toScreen(v, x, y) {
    return { x: v.ox + x * v.s, y: v.oy + (this.paper.h - y) * v.s };
  }

  _toPaper(v, sx, sy) {
    return {
      x: (sx - v.ox) / v.s,
      y: this.paper.h - (sy - v.oy) / v.s,
    };
  }

  _paperRectPath(v) {
    const p = new Path2D();
    const x0 = v.ox;
    const y0 = v.oy;
    const w = v.pw;
    const h = v.ph;
    const r = PAPER_RADIUS;
    p.moveTo(x0 + r, y0);
    p.lineTo(x0 + w - r, y0);
    p.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
    p.lineTo(x0 + w, y0 + h - r);
    p.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
    p.lineTo(x0 + r, y0 + h);
    p.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r);
    p.lineTo(x0, y0 + r);
    p.quadraticCurveTo(x0, y0, x0 + r, y0);
    p.closePath();
    return p;
  }

  _facePath(pts, v) {
    const p = new Path2D();
    pts.forEach((pt, i) => {
      const { x, y } = this._toScreen(v, pt.x, pt.y);
      if (i === 0) p.moveTo(x, y);
      else p.lineTo(x, y);
    });
    p.closePath();
    return p;
  }

  /* ---------------------------------------------------------------- */
  /* rendering                                                         */
  /* ---------------------------------------------------------------- */

  requestRender() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => {
      this._raf = null;
      this.render();
    });
  }

  render() {
    const ctx = this.ctx;
    const dpr = this.dpr;
    const v = this._view();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    if (this.mode === 'paint') this._renderPaint(ctx, v);
    else this._renderFold(ctx, v);
    this._drawRulers(ctx, v);
  }

  _drawRulers(ctx, v) {
    const W = this.paper.w;
    const H = this.paper.h;
    const xBase = v.oy - 7;
    const xTop = xBase - 20;
    const yBase = v.ox - 7;
    const yLeft = yBase - 30;
    const font = '8.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

    ctx.save();
    ctx.lineWidth = 1;
    ctx.font = font;
    ctx.textBaseline = 'alphabetic';

    // bands
    ctx.fillStyle = 'rgba(248, 244, 236, 0.94)';
    ctx.fillRect(v.ox, xTop, v.pw, xBase - xTop);
    ctx.fillRect(yLeft, v.oy, yBase - yLeft, v.ph);

    ctx.strokeStyle = 'rgba(85, 76, 60, 0.18)';
    ctx.beginPath();
    ctx.moveTo(v.ox, xBase + 0.5);
    ctx.lineTo(v.ox + v.pw, xBase + 0.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(yBase + 0.5, v.oy);
    ctx.lineTo(yBase + 0.5, v.oy + v.ph);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(v.ox, xTop + 0.5);
    ctx.lineTo(v.ox + v.pw, xTop + 0.5);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(yLeft + 0.5, v.oy);
    ctx.lineTo(yLeft + 0.5, v.oy + v.ph);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(85, 76, 60, 0.42)';
    ctx.fillStyle = 'rgba(95, 86, 70, 0.72)';

    const minorX = v.s * 10 >= 5 ? 10 : 20;
    for (let x = 0; x <= W; x += minorX) {
      const sx = v.ox + x * v.s;
      if (sx < v.ox - 0.5 || sx > v.ox + v.pw + 0.5) continue;
      const major = x % 50 === 0 || x === W;
      ctx.beginPath();
      ctx.moveTo(sx, xBase);
      ctx.lineTo(sx, xBase - (major ? 7 : 4));
      ctx.stroke();
      if (x % 50 === 0 && x < W) {
        ctx.textAlign = x === 0 ? 'left' : 'center';
        ctx.fillText(String(x), sx, xBase - 11);
      }
    }

    const minorY = v.s * 10 >= 5 ? 10 : 20;
    for (let y = 0; y <= H; y += minorY) {
      const sy = v.oy + (H - y) * v.s;
      if (sy < v.oy - 0.5 || sy > v.oy + v.ph + 0.5) continue;
      const major = y % 50 === 0 || y === H;
      ctx.beginPath();
      ctx.moveTo(yBase, sy);
      ctx.lineTo(yBase - (major ? 7 : 4), sy);
      ctx.stroke();
      if (y % 50 === 0 || y === H) {
        ctx.textAlign = 'right';
        ctx.fillText(String(y), yBase - 10, sy + 3);
      }
    }

    // paper extent marks
    const sxW = v.ox + v.pw;
    ctx.beginPath();
    ctx.moveTo(sxW, xBase);
    ctx.lineTo(sxW, xBase - 7);
    ctx.stroke();
    const syH = v.oy;
    ctx.beginPath();
    ctx.moveTo(yBase, syH);
    ctx.lineTo(yBase - 7, syH);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(95, 86, 70, 0.72)';
    ctx.fillText(String(H), yBase - 10, syH + 3);

    // unit
    ctx.textAlign = 'left';
    ctx.font = '7.5px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = 'rgba(115, 105, 88, 0.6)';
    ctx.fillText('mm', Math.min(v.ox + v.pw + 6, this.width - 13), xBase - 4);

    ctx.restore();
  }

  _textureMatrix(faceXform, v) {
    const W = this.paper.w;
    const H = this.paper.h;
    const tw = this.paint.texW;
    const th = this.paint.texH;
    const pixToPaper = [W / tw, 0, 0, 0, -H / th, H];
    const paperToScreen = [v.s, 0, v.ox, 0, -v.s, v.oy + H * v.s];
    return composeXform(
      paperToScreen,
      composeXform(faceXform || [1, 0, 0, 0, 1, 0], pixToPaper)
    );
  }

  /**
   * Guide creases: draw every non-border face edge as a dotted line.
   * `space` is 'flat' (the folded flat state) or 'uv' (the original sheet).
   */
  _drawFoldLines(ctx, v, faces, space) {
    if (!faces || !faces.length) return;
    const W = this.paper.w;
    const H = this.paper.h;
    const seen = new Set();
    ctx.save();
    ctx.strokeStyle = 'rgba(104, 76, 142, 0.8)';
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.setLineDash([1.4, 4.2]);
    for (const f of faces) {
      const n = f.pts.length;
      for (let i = 0; i < n; i++) {
        const a = f.pts[i];
        const b = f.pts[(i + 1) % n];
        if (isPaperBoundaryEdge(a, b, W, H)) continue;
        const ax = space === 'uv' ? a.ux : a.x;
        const ay = space === 'uv' ? a.uy : a.y;
        const bx = space === 'uv' ? b.ux : b.x;
        const by = space === 'uv' ? b.uy : b.y;
        const ka = `${ax.toFixed(3)},${ay.toFixed(3)}`;
        const kb = `${bx.toFixed(3)},${by.toFixed(3)}`;
        const key = ka < kb ? `${ka};${kb}` : `${kb};${ka}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const A = this._toScreen(v, ax, ay);
        const B = this._toScreen(v, bx, by);
        ctx.beginPath();
        ctx.moveTo(A.x, A.y);
        ctx.lineTo(B.x, B.y);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** High-resolution flat diagram of the state before a step, with its crease. */
  renderExportStep(canvas, { faces, step, width = 800, height = 1020 } = {}) {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    if (!faces || !faces.length) return canvas;

    const linePts = step && step.type === 'fold' && step.line ? step.line : null;
    const bounds = this._boundsOfFaces(faces, linePts);
    const v = this._viewForBounds(
      width,
      height,
      bounds,
      Math.min(width, height) * 0.075
    );

    // soft paper shadow
    const sil = document.createElement('canvas');
    sil.width = width;
    sil.height = height;
    const sctx = sil.getContext('2d');
    sctx.fillStyle = '#f1ebdd';
    for (const f of faces) sctx.fill(this._facePath(f.pts, v));
    ctx.save();
    ctx.shadowColor = 'rgba(58, 48, 32, 0.18)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 9;
    ctx.drawImage(sil, 0, 0);
    ctx.restore();

    // textured flat paper, bottom layers first
    const ordered = [...faces].sort(
      (a, b) => a.history.length - b.history.length || a.id - b.id
    );
    for (const f of ordered) {
      const path = this._facePath(f.pts, v);
      ctx.save();
      ctx.clip(path);
      const m = this._textureMatrix(f.xform, v);
      ctx.transform(m[0], m[3], m[1], m[4], m[2], m[5]);
      ctx.drawImage(this.paint.texture, 0, 0);
      ctx.restore();
    }

    // paper edges and existing creases
    ctx.strokeStyle = 'rgba(46, 52, 58, 0.2)';
    ctx.lineWidth = 1;
    for (const f of ordered) ctx.stroke(this._facePath(f.pts, v));
    this._drawFoldLines(ctx, v, faces, 'flat');

    if (linePts) {
      const a = { x: linePts[0][0], y: linePts[0][1] };
      const b = { x: linePts[1][0], y: linePts[1][1] };
      const dx = b.x - a.x;
      const dy = b.y - a.y;

      // tint the paper that moves
      if (!step.crease && step.side) {
        ctx.save();
        ctx.fillStyle = 'rgba(200, 80, 47, 0.12)';
        for (const f of faces) {
          let cx = 0;
          let cy = 0;
          for (const p of f.pts) {
            cx += p.x;
            cy += p.y;
          }
          cx /= f.pts.length;
          cy /= f.pts.length;
          const sd = step.side * cross(dx, dy, cx - a.x, cy - a.y);
          if (sd > 0) ctx.fill(this._facePath(f.pts, v));
        }
        ctx.restore();
      }

      // the new crease, dashed
      const A = this._toScreen(v, a.x, a.y);
      const B = this._toScreen(v, b.x, b.y);
      ctx.save();
      ctx.strokeStyle = '#b5411f';
      ctx.lineWidth = Math.max(2.4, width / 330);
      ctx.lineCap = 'round';
      ctx.setLineDash([9, 6]);
      ctx.beginPath();
      ctx.moveTo(A.x, A.y);
      ctx.lineTo(B.x, B.y);
      ctx.stroke();
      ctx.restore();
    }

    return canvas;
  }

  /** High-resolution crease pattern on the original sheet. */
  renderExportPattern(canvas, { faces, width = 800, height = 1090 } = {}) {
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    const v = this._viewFor(width, height, Math.min(width, height) * 0.06);
    const path = this._paperRectPath(v);

    ctx.save();
    ctx.shadowColor = 'rgba(58, 48, 32, 0.18)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 9;
    ctx.fillStyle = '#fbf8f0';
    ctx.fill(path);
    ctx.restore();

    ctx.save();
    ctx.clip(path);
    const m = this._textureMatrix(null, v);
    ctx.transform(m[0], m[3], m[1], m[4], m[2], m[5]);
    ctx.drawImage(this.paint.texture, 0, 0);
    ctx.restore();

    ctx.strokeStyle = 'rgba(84, 74, 58, 0.2)';
    ctx.lineWidth = 1;
    ctx.stroke(path);

    if (faces && faces.length) this._drawFoldLines(ctx, v, faces, 'uv');
    return canvas;
  }

  _renderPaint(ctx, v) {
    const path = this._paperRectPath(v);
    // shadow
    ctx.save();
    ctx.shadowColor = 'rgba(58, 48, 32, 0.18)';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = '#fbf8f0';
    ctx.fill(path);
    ctx.restore();

    // paper
    ctx.save();
    ctx.clip(path);
    const m = this._textureMatrix(null, v);
    ctx.transform(m[0], m[3], m[1], m[4], m[2], m[5]);
    ctx.drawImage(this.paint.texture, 0, 0);
    ctx.restore();

    // edge
    ctx.strokeStyle = 'rgba(84, 74, 58, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke(path);

    // fold guides on the original sheet
    this._drawFoldLines(ctx, v, this.snapshot, 'uv');

    if (this.pointer && this.pointer.inside) {
      const r = (this.paint.size / 2) * (v.pw / this.paint.texW);
      ctx.beginPath();
      ctx.arc(this.pointer.sx, this.pointer.sy, Math.max(2, r), 0, Math.PI * 2);
      ctx.strokeStyle = this.paint.eraser
        ? 'rgba(40,40,40,0.55)'
        : 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(20,20,20,0.35)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  _renderFold(ctx, v) {
    const faces = this.snapshot;
    if (!faces || !faces.length) {
      this._renderPaint(ctx, v);
      return;
    }

    // silhouette shadow via an offscreen alpha mask
    const sil = this._silCtx;
    sil.setTransform(1, 0, 0, 1, 0, 0);
    sil.clearRect(0, 0, this._silhouette.width, this._silhouette.height);
    sil.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    sil.fillStyle = '#f1ebdd';
    for (const f of faces) {
      const p = this._facePath(f.pts, v);
      sil.fill(p);
    }
    ctx.save();
    ctx.shadowColor = 'rgba(58, 48, 32, 0.16)';
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 8;
    ctx.drawImage(this._silhouette, 0, 0, this.width, this.height);
    ctx.restore();

    // faces, bottom layers first
    const ordered = [...faces].sort(
      (a, b) => a.history.length - b.history.length || a.id - b.id
    );
    for (const f of ordered) {
      const path = this._facePath(f.pts, v);
      ctx.save();
      ctx.clip(path);
      const m = this._textureMatrix(f.xform, v);
      ctx.transform(m[0], m[3], m[1], m[4], m[2], m[5]);
      ctx.drawImage(this.paint.texture, 0, 0);
      ctx.restore();
    }

    // faint face boundaries
    ctx.strokeStyle = 'rgba(46, 52, 58, 0.18)';
    ctx.lineWidth = 0.8;
    for (const f of ordered) {
      ctx.stroke(this._facePath(f.pts, v));
    }

    // fold lines, dotted
    this._drawFoldLines(ctx, v, faces, 'flat');

    if (this.drag) {
      this._drawLine(ctx, v, this.drag.a, this.drag.b, false);
      this._drawHandle(ctx, v, this.drag.a);
    } else if (this.pending) {
      this._drawPending(ctx, v);
    } else if (this.snap) {
      this._drawHandle(ctx, v, this.snap);
    }
  }

  _drawHandle(ctx, v, p) {
    const s = this._toScreen(v, p.x, p.y);
    ctx.beginPath();
    ctx.arc(s.x, s.y, 4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.fill();
    ctx.strokeStyle = '#c8502f';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  _drawLine(ctx, v, a, b, strong) {
    const A = this._toScreen(v, a.x, a.y);
    const B = this._toScreen(v, b.x, b.y);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(A.x, A.y);
    ctx.lineTo(B.x, B.y);
    ctx.strokeStyle = strong ? '#b5411f' : '#c8502f';
    ctx.lineWidth = strong ? 2.4 : 1.8;
    ctx.setLineDash([7, 5]);
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }

  _drawPending(ctx, v) {
    const { a, b } = this.pending;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;

    const rectPath = this._paperRectPath(v);
    ctx.save();
    ctx.clip(rectPath);

    const A0 = this._toScreen(v, a.x, a.y);
    const B0 = this._toScreen(v, b.x, b.y);
    const ulen = Math.hypot(B0.x - A0.x, B0.y - A0.y) || 1;
    const uxS = (B0.x - A0.x) / ulen;
    const uyS = (B0.y - A0.y) / ulen;
    const big = Math.max(this.width, this.height) * 3;

    const half = (sign, fill) => {
      const Nx = nx * sign;
      const Ny = ny * sign;
      // screen-space direction of the paper-space normal (y is flipped)
      const sxDir = Nx;
      const syDir = -Ny;
      const AX = A0.x - uxS * big;
      const AY = A0.y - uyS * big;
      const BX = B0.x + uxS * big;
      const BY = B0.y + uyS * big;
      ctx.beginPath();
      ctx.moveTo(AX, AY);
      ctx.lineTo(BX, BY);
      ctx.lineTo(BX + sxDir * big, BY + syDir * big);
      ctx.lineTo(AX + sxDir * big, AY + syDir * big);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    };
    const baseLeft = 'rgba(196, 92, 60, 0.045)';
    const baseRight = 'rgba(58, 104, 148, 0.045)';
    const hotLeft = 'rgba(196, 92, 60, 0.16)';
    const hotRight = 'rgba(58, 104, 148, 0.16)';
    half(1, this.hoverSide === 1 ? hotLeft : baseLeft);
    half(-1, this.hoverSide === -1 ? hotRight : baseRight);
    ctx.restore();

    this._drawLine(ctx, v, a, b, true);
    this._drawHandle(ctx, v, a);
    this._drawHandle(ctx, v, b);
  }

  /* ---------------------------------------------------------------- */
  /* interaction                                                       */
  /* ---------------------------------------------------------------- */

  _bind() {
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this._down(e));
    c.addEventListener('pointermove', (e) => this._move(e));
    c.addEventListener('pointerup', (e) => this._up(e));
    c.addEventListener('pointercancel', () => this.cancelInteraction());
    c.addEventListener('pointerleave', () => {
      if (this.painting) this._endPaint();
      this.pointer = null;
      this.snap = null;
      this.requestRender();
    });
    c.addEventListener('contextmenu', (e) => {
      if (this.pending || this.drag) {
        e.preventDefault();
        this.cancelInteraction();
      }
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.pending || this.drag) {
          e.preventDefault();
          this.cancelInteraction();
        }
      }
    });
  }

  cancelInteraction() {
    const hadFold = !!(this.pending || this.drag);
    if (this.painting) this._endPaint();
    this.pending = null;
    this.drag = null;
    this.hoverSide = 0;
    this.snap = null;
    if (this.mode === 'fold') this._setFoldHint();
    if (hadFold && this.onCancel) this.onCancel();
    this.requestRender();
  }

  _local(e) {
    const rect = this.canvas.getBoundingClientRect();
    return { sx: e.clientX - rect.left, sy: e.clientY - rect.top };
  }

  _down(e) {
    if (e.button !== 0) return;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointer events have no capture target */
    }
    const { sx, sy } = this._local(e);
    const v = this._view();
    const p = this._toPaper(v, sx, sy);

    if (this.mode === 'paint') {
      if (p.x < 0 || p.x > this.paper.w || p.y < 0 || p.y > this.paper.h) return;
      this.painting = true;
      const t = this.paint.paperToTex(
        clamp(p.x, 0, this.paper.w),
        clamp(p.y, 0, this.paper.h)
      );
      this.paint.begin(t.x, t.y);
      if (this.onPaint) this.onPaint();
      this.requestRender();
      return;
    }

    // fold mode: pick the side under the pointer, then commit
    if (this.pending) {
      const side = this._sideAt(this.pending, p);
      if (side) {
        this.hoverSide = side;
        this._commit();
      }
      return;
    }

    this.drag = { a: this._snapPoint(p, v), b: this._snapPoint(p, v), moved: false };
    this.pointer = { sx, sy, x: p.x, y: p.y, inside: true };
    this.requestRender();
  }

  _move(e) {
    const { sx, sy } = this._local(e);
    const v = this._view();
    const p = this._toPaper(v, sx, sy);
    this.pointer = { sx, sy, x: p.x, y: p.y, inside: p.x >= 0 && p.x <= this.paper.w && p.y >= 0 && p.y <= this.paper.h };

    if (this.mode === 'paint') {
      if (this.painting) {
        const t = this.paint.paperToTex(clamp(p.x, 0, this.paper.w), clamp(p.y, 0, this.paper.h));
        this.paint.move(t.x, t.y);
        if (this.onPaint) this.onPaint();
      }
      this.requestRender();
      return;
    }

    if (this.drag) {
      const q = this._snapPoint(p, v, this.drag.a, e.shiftKey);
      if (Math.hypot(q.x - this.drag.a.x, q.y - this.drag.a.y) > 0.5) this.drag.moved = true;
      this.drag.b = q;
      this.snap = null;
    } else if (this.pending) {
      const side = this._sideAt(this.pending, p);
      if (side !== this.hoverSide) {
        this.hoverSide = side;
        this._setFoldHint();
      }
    } else {
      this.snap = this._snapPoint(p, v);
    }
    this.requestRender();
  }

  _up(e) {
    const { sx, sy } = this._local(e);
    const v = this._view();
    const p = this._toPaper(v, sx, sy);

    if (this.mode === 'paint') {
      if (this.painting) this._endPaint();
      this.requestRender();
      return;
    }

    if (this.drag) {
      const q = this._snapPoint(p, v, this.drag.a, e.shiftKey);
      this.drag.b = q;
      const a = this.drag.a;
      const b = this.drag.b;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const minLen = this.paper.w * 0.04;
      this.drag = null;
      if (len >= minLen) {
        if (this.foldSettings.crease) {
          this._commitLine(a, b, 1, 0, true);
        } else {
          this.pending = { a, b };
          const side = this._sideAt(this.pending, p);
          this.hoverSide = side;
          this._setFoldHint();
        }
      } else {
        this._setFoldHint();
      }
      this.requestRender();
    }
  }

  _endPaint() {
    this.painting = false;
    this.paint.end();
    if (this.onPaint) this.onPaint();
  }

  _commit() {
    const side = this.hoverSide;
    if (!this.pending || !side) return;
    const { a, b } = this.pending;
    this._commitLine(a, b, side, this.foldSettings.angle, false);
  }

  _commitLine(a, b, side, angle, crease) {
    this.pending = null;
    this.hoverSide = 0;
    this.drag = null;
    this.snap = null;
    this._setFoldHint();
    if (this.onCommitFold) {
      this.onCommitFold({ a, b, side, angle, crease });
    }
    this.requestRender();
  }

  _snapPoint(p, v, from = null, angleSnap = false) {
    // paper bounds
    let x = clamp(p.x, 0, this.paper.w);
    let y = clamp(p.y, 0, this.paper.h);

    // snap to nearby vertices of the current flat state
    let best = null;
    let bestD = 12 / v.s;
    if (this.snapshot) {
      for (const f of this.snapshot) {
        for (const pt of f.pts) {
          const d = Math.hypot(pt.x - p.x, pt.y - p.y);
          if (d < bestD) {
            bestD = d;
            best = { x: pt.x, y: pt.y };
          }
        }
      }
    }
    const corners = [
      { x: 0, y: 0 },
      { x: this.paper.w, y: 0 },
      { x: this.paper.w, y: this.paper.h },
      { x: 0, y: this.paper.h },
    ];
    for (const pt of corners) {
      const d = Math.hypot(pt.x - p.x, pt.y - p.y);
      if (d < bestD) {
        bestD = d;
        best = pt;
      }
    }
    if (best) return best;

    if (from && angleSnap) {
      const dx = x - from.x;
      const dy = y - from.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-6) {
        const stepDeg = 15;
        const a = Math.atan2(dy, dx);
        const snapA = Math.round(a / ((stepDeg * Math.PI) / 180)) * ((stepDeg * Math.PI) / 180);
        x = from.x + Math.cos(snapA) * len;
        y = from.y + Math.sin(snapA) * len;
        x = clamp(x, 0, this.paper.w);
        y = clamp(y, 0, this.paper.h);
      }
    }
    return { x, y };
  }

  _sideAt(line, p) {
    const dx = line.b.x - line.a.x;
    const dy = line.b.y - line.a.y;
    const v = this._view();
    const dist = Math.abs(cross(dx, dy, p.x - line.a.x, p.y - line.a.y)) / Math.hypot(dx, dy);
    if (dist * v.s < 6) return 0;
    return cross(dx, dy, p.x - line.a.x, p.y - line.a.y) >= 0 ? 1 : -1;
  }

  _setFoldHint() {
    if (!this.onStatus) return;
    if (this.pending) {
      this.onStatus(
        this.hoverSide
          ? 'Click to fold the tinted side over · Esc to cancel'
          : 'Move over one side of the crease, then click it'
      );
    } else if (this.foldSettings.crease) {
      this.onStatus('Drag on the paper to add a crease (no fold)');
    } else {
      this.onStatus('Drag on the paper to draw a fold line');
    }
  }

  /** Programmatic status refresh (tab switches etc). */
  refreshHint() {
    this._setFoldHint();
  }
}

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v;
}

function isPaperBoundaryEdge(a, b, W, H) {
  const eps = 1e-6;
  if (Math.abs(a.ux - b.ux) < eps) {
    return Math.abs(a.ux) < eps || Math.abs(a.ux - W) < eps;
  }
  if (Math.abs(a.uy - b.uy) < eps) {
    return Math.abs(a.uy) < eps || Math.abs(a.uy - H) < eps;
  }
  return false;
}

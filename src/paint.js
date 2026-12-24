/**
 * Painted paper texture.
 *
 * We keep three canvases:
 *   base     – paper colour + subtle grain (never edited)
 *   layer    – transparent, holds the user's strokes (erasable)
 *   texture  – composite of base + layer, used as the 3D texture
 *
 * Texture pixels: (0,0) is the top-left of the sheet.  Paper coordinates
 * (used by the geometry) have y up, so the 3D view maps paper (x,y) to
 * uv (x / w, y / h).
 */

export const PAPER_COLOR = '#fbf8f0';

export class PaintSurface {
  constructor(paper, texWidth = 1024) {
    this.paper = paper;
    this.texW = texWidth;
    this.texH = Math.round((texWidth * paper.h) / paper.w);

    this.base = makeCanvas(this.texW, this.texH);
    this.layer = makeCanvas(this.texW, this.texH);
    this.texture = makeCanvas(this.texW, this.texH);

    this.baseCtx = this.base.getContext('2d');
    this.layerCtx = this.layer.getContext('2d', { willReadFrequently: true });
    this.texCtx = this.texture.getContext('2d');

    this.color = '#1f5f8b';
    this.size = 18;
    this.eraser = false;
    this.mirror = false;

    this.undoStack = [];
    this.maxUndo = 12;
    this.last = null;
    this.textureDirty = true;
    this.version = 0;

    this._paintBase();
    this._composite();
  }

  _paintBase() {
    const ctx = this.baseCtx;
    ctx.fillStyle = PAPER_COLOR;
    ctx.fillRect(0, 0, this.texW, this.texH);

    // soft large-scale mottling
    for (let i = 0; i < 26; i++) {
      const x = Math.random() * this.texW;
      const y = Math.random() * this.texH;
      const r = 60 + Math.random() * 220;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      const shade = Math.random() > 0.5 ? '255,252,244' : '226,218,201';
      g.addColorStop(0, `rgba(${shade},0.05)`);
      g.addColorStop(1, `rgba(${shade},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }

    // fine paper grain
    const img = ctx.getImageData(0, 0, this.texW, this.texH);
    const data = img.data;
    for (let i = 0; i < data.length; i += 4) {
      const n = (Math.random() - 0.5) * 10;
      data[i] = clamp255(data[i] + n);
      data[i + 1] = clamp255(data[i + 1] + n);
      data[i + 2] = clamp255(data[i + 2] + n);
    }
    ctx.putImageData(img, 0, 0);
  }

  _composite() {
    const ctx = this.texCtx;
    ctx.clearRect(0, 0, this.texW, this.texH);
    ctx.drawImage(this.base, 0, 0);
    ctx.drawImage(this.layer, 0, 0);
    this.textureDirty = true;
    this.version++;
  }

  _snapshot() {
    if (this.undoStack.length >= this.maxUndo) this.undoStack.shift();
    this.undoStack.push(
      this.layerCtx.getImageData(0, 0, this.texW, this.texH)
    );
  }

  setColor(c) {
    this.color = c;
    this.eraser = false;
  }

  setSize(s) {
    this.size = s;
  }

  setEraser(on) {
    this.eraser = on;
  }

  setMirror(on) {
    this.mirror = on;
  }

  _drawSeg(x0, y0, x1, y1, mirrored) {
    const ctx = this.layerCtx;
    const tx = mirrored ? this.texW - x0 : x0;
    const tx1 = mirrored ? this.texW - x1 : x1;
    ctx.globalCompositeOperation = this.eraser ? 'destination-out' : 'source-over';
    ctx.strokeStyle = this.color;
    ctx.fillStyle = this.color;
    ctx.lineWidth = this.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(tx, y0);
    ctx.lineTo(tx1, y1);
    ctx.stroke();
  }

  begin(x, y) {
    this._snapshot();
    this.last = { x, y };
    const ctx = this.layerCtx;
    ctx.globalCompositeOperation = this.eraser ? 'destination-out' : 'source-over';
    ctx.fillStyle = this.color;
    const dab = (px) => {
      ctx.beginPath();
      ctx.arc(px, y, this.size / 2, 0, Math.PI * 2);
      ctx.fill();
    };
    dab(x);
    if (this.mirror) dab(this.texW - x);
    this._composite();
  }

  move(x, y) {
    if (!this.last) return;
    const p = this.last;
    this._drawSeg(p.x, p.y, x, y, false);
    if (this.mirror) this._drawSeg(p.x, p.y, x, y, true);
    this.last = { x, y };
    this._composite();
  }

  end() {
    this.last = null;
  }

  undo() {
    const snap = this.undoStack.pop();
    if (!snap) return false;
    this.layerCtx.globalCompositeOperation = 'source-over';
    this.layerCtx.putImageData(snap, 0, 0);
    this._composite();
    return true;
  }

  clear() {
    this._snapshot();
    this.layerCtx.clearRect(0, 0, this.texW, this.texH);
    this._composite();
  }

  exportPNG() {
    return this.layer.toDataURL('image/png');
  }

  /** Load a saved transparent layer PNG (data URL). */
  loadPNG(dataURL) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        this.layerCtx.clearRect(0, 0, this.texW, this.texH);
        this.layerCtx.drawImage(img, 0, 0, this.texW, this.texH);
        this._composite();
        resolve(true);
      };
      img.onerror = () => resolve(false);
      img.src = dataURL;
    });
  }

  reset() {
    this.undoStack = [];
    this.layerCtx.clearRect(0, 0, this.texW, this.texH);
    this._composite();
  }

  /** A small demo livery, used by the sample plane. */
  paintDemo() {
    const ctx = this.layerCtx;
    ctx.clearRect(0, 0, this.texW, this.texH);
    const ppm = this.texW / this.paper.w;
    const tx = (x) => x * ppm;
    const ty = (y) => this.texH - y * ppm;

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'round';
    ctx.globalAlpha = 1;

    // wing stripes
    ctx.strokeStyle = '#1f5f8b';
    ctx.lineWidth = 5.2 * ppm;
    for (const y of [52, 66, 80]) {
      ctx.beginPath();
      ctx.moveTo(tx(40), ty(y));
      ctx.lineTo(tx(170), ty(y));
      ctx.stroke();
    }

    // orange accent band, where it will read on the outside of the folds
    ctx.strokeStyle = '#c8502f';
    ctx.lineWidth = 9 * ppm;
    ctx.beginPath();
    ctx.moveTo(tx(62), ty(112));
    ctx.lineTo(tx(148), ty(112));
    ctx.stroke();

    // little ink dots
    ctx.fillStyle = '#2c2a25';
    for (const [x, y] of [[70, 100], [140, 100], [88, 128], [122, 128]]) {
      ctx.beginPath();
      ctx.arc(tx(x), ty(y), 2.6 * ppm, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
    this.undoStack = [];
    this._composite();
  }

  /** Texture pixel coordinate -> paper coordinate (y up). */
  texToPaper(x, y) {
    return {
      x: (x / this.texW) * this.paper.w,
      y: this.paper.h - (y / this.texH) * this.paper.h,
    };
  }

  /** Paper coordinate -> texture pixel coordinate. */
  paperToTex(x, y) {
    return {
      x: (x / this.paper.w) * this.texW,
      y: (1 - y / this.paper.h) * this.texH,
    };
  }
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

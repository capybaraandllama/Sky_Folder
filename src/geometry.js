/**
 * Paper folding geometry.
 *
 * Coordinate convention
 * ---------------------
 * Paper coordinates: origin bottom-left, x to the right, y up, units = mm.
 * The unfolded sheet is the rectangle [0,w] x [0,h].
 *
 * A fold is described by a directed line a -> b on the *flat* state of the
 * paper at that moment, plus a side.  The side with
 *      cross(b - a, p - a) * side > 0
 * is the part that moves (the flap).  All folds are modelled as a flat fold
 * (180 degrees) for the crease pattern; the 3D view may show any fold at a
 * different angle ("display angle"), which is what lets a folded plane be
 * opened up for the final pose.
 *
 * Each face keeps:
 *   pts      polygon as [{x, y, ux, uy}]  (x,y = flat view, ux,uy = sheet)
 *   history  fold order numbers that moved it
 *   xform    affine mapping paper coords -> flat view coords
 *
 * Rendering with arbitrary angles is a product of rotations about each
 * fold's hinge line, applied chronologically to the *unfolded* sheet.
 * At 180 degrees this reproduces the flat folded state exactly.
 */

export const DEG = Math.PI / 180;
const EPS = 1e-9;
const AREA_EPS = 1e-5;

/* ------------------------------------------------------------------ */
/* small helpers                                                       */
/* ------------------------------------------------------------------ */

export function cross(dx, dy, px, py) {
  return dx * py - dy * px;
}

export function polyArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

export function polyCentroid(pts) {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    const f = p.x * q.y - q.x * p.y;
    a += f;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  a *= 0.5;
  if (Math.abs(a) < 1e-9) {
    let sx = 0;
    let sy = 0;
    for (const p of pts) {
      sx += p.x;
      sy += p.y;
    }
    return { x: sx / pts.length, y: sy / pts.length };
  }
  return { x: cx / (6 * a), y: cy / (6 * a) };
}

export function reflectPt(p, ax, ay, dx, dy) {
  const vx = p.x - ax;
  const vy = p.y - ay;
  const t = vx * dx + vy * dy;
  return { x: ax + 2 * t * dx - vx, y: ay + 2 * t * dy - vy };
}

/* ------------------------------------------------------------------ */
/* affine transforms [a,b,c,d,e,f]: x' = a*x + b*y + c, y' = d*x + e*y + f */
/* ------------------------------------------------------------------ */

export const IDENTITY = [1, 0, 0, 0, 1, 0];

export function composeXform(m, n) {
  // m after n
  return [
    m[0] * n[0] + m[1] * n[3],
    m[0] * n[1] + m[1] * n[4],
    m[0] * n[2] + m[1] * n[5] + m[2],
    m[3] * n[0] + m[4] * n[3],
    m[3] * n[1] + m[4] * n[4],
    m[3] * n[2] + m[4] * n[5] + m[5],
  ];
}

export function applyXform(m, x, y) {
  return { x: m[0] * x + m[1] * y + m[2], y: m[3] * x + m[4] * y + m[5] };
}

export function invertXform(m) {
  const det = m[0] * m[4] - m[1] * m[3];
  const a = m[4] / det;
  const b = -m[1] / det;
  const d = -m[3] / det;
  const e = m[0] / det;
  return [a, b, -(a * m[2] + b * m[5]), d, e, -(d * m[2] + e * m[5])];
}

export function reflectionXform(ax, ay, dx, dy) {
  const a = 2 * dx * dx - 1;
  const b = 2 * dx * dy;
  const d = 2 * dy * dx;
  const e = 2 * dy * dy - 1;
  return [a, b, ax - (a * ax + b * ay), d, e, ay - (d * ax + e * ay)];
}

/* ------------------------------------------------------------------ */
/* polygon clipping by a half plane                                    */
/* ------------------------------------------------------------------ */

function cleanPoly(pts) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q) {
      out.push(p);
      continue;
    }
    const d = Math.hypot(p.x - q.x, p.y - q.y);
    if (d > 1e-9) out.push(p);
  }
  while (out.length > 1) {
    const a = out[0];
    const b = out[out.length - 1];
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-9) out.pop();
    else break;
  }
  return out;
}

/**
 * Clip a face polygon to one side of a line.
 * sign = +1 keeps the left side of a -> b, -1 the right side.
 * Returns a new points array or null if (nearly) empty.
 */
function clipFace(face, ax, ay, dx, dy, sign) {
  const pts = face.pts;
  const n = pts.length;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    const dp = sign * cross(dx, dy, p.x - ax, p.y - ay);
    const dq = sign * cross(dx, dy, q.x - ax, q.y - ay);
    if (dp >= -EPS) out.push(p);
    if ((dp > EPS && dq < -EPS) || (dp < -EPS && dq > EPS)) {
      const t = dp / (dp - dq);
      out.push({
        x: p.x + (q.x - p.x) * t,
        y: p.y + (q.y - p.y) * t,
        ux: p.ux + (q.ux - p.ux) * t,
        uy: p.uy + (q.uy - p.uy) * t,
      });
    }
  }
  const cleaned = cleanPoly(out);
  if (cleaned.length < 3) return null;
  if (Math.abs(polyArea(cleaned)) < AREA_EPS) return null;
  return cleaned;
}

/* ------------------------------------------------------------------ */
/* 3D rotation about a hinge line in the z = 0 plane                   */
/* ------------------------------------------------------------------ */

/**
 * Rotate a 3D point about a line in the z=0 plane.
 * line: {ax, ay, dx, dy} with (dx,dy) unit length.
 * theta: signed radians.
 */
export function rotatePoint(p, line, theta) {
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  const vx = p.x - line.ax;
  const vy = p.y - line.ay;
  const vz = p.z || 0;
  const kx = line.dx;
  const ky = line.dy;
  // k x v
  const cx = ky * vz;
  const cy = -kx * vz;
  const cz = kx * vy - ky * vx;
  const kv = kx * vx + ky * vy;
  return {
    x: line.ax + vx * cos + cx * sin + kx * kv * (1 - cos),
    y: line.ay + vy * cos + cy * sin + ky * kv * (1 - cos),
    z: vz * cos + cz * sin,
  };
}

/* ------------------------------------------------------------------ */
/* model building                                                      */
/* ------------------------------------------------------------------ */

function lineFromStep(step) {
  const [a, b] = step.line;
  const x1 = Array.isArray(a) ? a[0] : a.x;
  const y1 = Array.isArray(a) ? a[1] : a.y;
  const x2 = Array.isArray(b) ? b[0] : b.x;
  const y2 = Array.isArray(b) ? b[1] : b.y;
  const dx0 = x2 - x1;
  const dy0 = y2 - y1;
  const len = Math.hypot(dx0, dy0);
  if (!len) return null;
  return {
    ax: x1,
    ay: y1,
    bx: x2,
    by: y2,
    dx: dx0 / len,
    dy: dy0 / len,
    len,
  };
}

function cloneFaces(faces) {
  return faces.map((f) => ({
    id: f.id,
    pts: f.pts.map((p) => ({ x: p.x, y: p.y, ux: p.ux, uy: p.uy })),
    history: f.history.slice(),
    xform: f.xform.slice(),
  }));
}

export function stepAngle(step) {
  if (step.type === 'fold') {
    if (step.crease) return 0;
    return step.angle == null ? 180 : step.angle;
  }
  if (step.type === 'open') return step.angle == null ? 0 : step.angle;
  return 0;
}

/**
 * Build the folded model.
 * Returns:
 *   faces      final faces (all creases cut)
 *   folds      [{order, stepIndex, stepId, ax, ay, bx, by, dx, dy, side}]
 *   foldsByStep Map(stepIndex -> fold order)
 *   orderByStepId Map(stepId -> fold order)
 *   snapshots  snapshots[0] = initial, snapshots[k+1] = flat state after step k
 *   senses     per-fold rotation sense (+1/-1)
 */
export function buildModel(steps, paper) {
  const W = paper.w;
  const H = paper.h;
  const initial = [
    {
      id: 0,
      pts: [
        { x: 0, y: 0, ux: 0, uy: 0 },
        { x: W, y: 0, ux: W, uy: 0 },
        { x: W, y: H, ux: W, uy: H },
        { x: 0, y: H, ux: 0, uy: H },
      ],
      history: [],
      xform: IDENTITY.slice(),
    },
  ];

  let faces = initial;
  const snapshots = [cloneFaces(initial)];
  const folds = [];
  const foldsByStep = new Map();
  const orderByStepId = new Map();
  let nextFaceId = 1;

  steps.forEach((step, si) => {
    if (step.type === 'fold') {
      const L = lineFromStep(step);
      if (L) {
        const next = [];
        for (const f of faces) {
          const plus = clipFace(f, L.ax, L.ay, L.dx, L.dy, 1);
          const minus = clipFace(f, L.ax, L.ay, L.dx, L.dy, -1);
          if (plus) {
            next.push({
              id: nextFaceId++,
              pts: plus,
              history: f.history.slice(),
              xform: f.xform.slice(),
            });
          }
          if (minus) {
            next.push({
              id: nextFaceId++,
              pts: minus,
              history: f.history.slice(),
              xform: f.xform.slice(),
            });
          }
        }
        faces = next;

        if (!step.crease && step.side) {
          const order = folds.length;
          folds.push({
            order,
            stepIndex: si,
            stepId: step.id,
            ax: L.ax,
            ay: L.ay,
            bx: L.bx,
            by: L.by,
            dx: L.dx,
            dy: L.dy,
            side: step.side,
          });
          foldsByStep.set(si, order);
          orderByStepId.set(step.id, order);

          const refl = reflectionXform(L.ax, L.ay, L.dx, L.dy);
          const layer = step.layer || 'all';
          for (const f of faces) {
            const c = polyCentroid(f.pts);
            const sd = step.side * cross(L.dx, L.dy, c.x - L.ax, c.y - L.ay);
            if (sd <= 0) continue;
            if (layer !== 'all') {
              let ux = 0;
              for (const p of f.pts) ux += p.ux;
              ux /= f.pts.length;
              if (layer === 'right' && ux < W / 2) continue;
              if (layer === 'left' && ux > W / 2) continue;
            }
            f.pts = f.pts.map((p) => ({
              ...p,
              ...reflectPt(p, L.ax, L.ay, L.dx, L.dy),
            }));
            f.history.push(order);
            f.xform = composeXform(refl, f.xform);
          }
        }
      }
    }
    snapshots.push(cloneFaces(faces));
  });

  let totalUVArea = 0;
  let totalFlatArea = 0;
  for (const f of faces) {
    totalUVArea += Math.abs(polyArea(f.pts.map((p) => ({ x: p.ux, y: p.uy }))));
    totalFlatArea += Math.abs(polyArea(f.pts));
  }

  const model = {
    paper,
    faces,
    folds,
    foldsByStep,
    orderByStepId,
    snapshots,
    totalUVArea,
    totalFlatArea,
  };
  model.senses = computeSenses(model);
  return model;
}

/** Effective display angles (radians) for every fold, at the state after step `upTo`. */
export function effectiveAngles(model, steps, upTo) {
  const angles = new Array(model.folds.length).fill(0);
  for (let si = 0; si <= upTo && si < steps.length; si++) {
    const step = steps[si];
    if (step.type === 'fold') {
      const o = model.foldsByStep.get(si);
      if (o != null) angles[o] = stepAngle(step) * DEG;
    } else if (step.type === 'open') {
      const o = model.orderByStepId.get(step.target);
      if (o != null) angles[o] = stepAngle(step) * DEG;
    }
  }
  return angles;
}

/**
 * Per-fold "both sides" flags for the state after `upTo`.
 * A flagged fold splits its display angle equally: the moving side rotates by
 * half, and the other side rotates by the opposite half.
 */
export function effectiveSplits(model, steps, upTo) {
  const splits = new Array(model.folds.length).fill(false);
  for (let si = 0; si <= upTo && si < steps.length; si++) {
    const step = steps[si];
    let o = null;
    if (step.type === 'fold') o = model.foldsByStep.get(si);
    else if (step.type === 'open') o = model.orderByStepId.get(step.target);
    if (o == null) continue;
    splits[o] = !!step.bothSides;
  }
  return splits;
}

/**
 * Pick a stable rotation direction for every fold so that a *positive* display
 * angle lifts the flap toward +z (the front of the sheet), and a negative angle
 * rotates it the other way. The test uses 90 degrees, independent of the step's
 * current display angle, so the sign convention does not change when an angle
 * is edited later. At +/-180 degrees the two directions produce the same flat
 * pose.
 */
export function computeSenses(model) {
  const senses = new Array(model.folds.length).fill(1);
  if (!model.folds.length) return senses;
  const theta = Math.PI / 2;
  const line = { ax: 0, ay: 0, dx: 1, dy: 0 };

  for (const fold of model.folds) {
    line.ax = fold.ax;
    line.ay = fold.ay;
    line.dx = fold.dx;
    line.dy = fold.dy;

    // representative flap point: the moving face centroid furthest from the hinge
    let rep = null;
    let best = -1;
    for (const f of model.faces) {
      if (!f.history.includes(fold.order)) continue;
      const c = polyCentroid(f.pts);
      const d = Math.abs(cross(fold.dx, fold.dy, c.x - fold.ax, c.y - fold.ay));
      if (d > best) {
        best = d;
        rep = c;
      }
    }
    if (!rep) continue;

    // at the design angle the flap has been reflected across the hinge
    const pre = reflectPt(rep, fold.ax, fold.ay, fold.dx, fold.dy);
    const p = { x: pre.x, y: pre.y, z: 0 };
    const zPlus = rotatePoint(p, line, theta).z;
    const zMinus = rotatePoint(p, line, -theta).z;
    senses[fold.order] = zPlus >= zMinus ? 1 : -1;
  }
  return senses;
}


/**
 * Map a point on the original sheet (paper coords from a 3D hit) back to the
 * flat state at the current step, using the snapshot's face transforms.
 * Returns null if the point is not on the paper.
 */
export function flatPointFromUv(faces, ux, uy) {
  if (!faces || !faces.length) return null;
  const eps = 1e-4;
  const probes = [
    [0, 0],
    [eps, 0],
    [-eps, 0],
    [0, eps],
    [0, -eps],
  ];
  for (const [dx, dy] of probes) {
    const px = ux + dx;
    const py = uy + dy;
    for (const f of faces) {
      if (!f || !f.pts || f.pts.length < 3) continue;
      if (pointInUvPolygon(f.pts, px, py)) {
        return applyXform(f.xform, ux, uy);
      }
    }
  }
  return null;
}

function pointInUvPolygon(pts, x, y) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i].ux;
    const yi = pts[i].uy;
    const xj = pts[j].ux;
    const yj = pts[j].uy;
    if (
      yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi) + xi
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/** 3D position of a point on the sheet after applying a face's fold history. */
export function pointAt(ux, uy, history, model, angles) {
  let p = { x: ux, y: uy, z: 0 };
  for (const order of history) {
    const fold = model.folds[order];
    if (!fold) continue;
    const a = angles[order] || 0;
    if (!a) continue;
    p = rotatePoint(
      p,
      { ax: fold.ax, ay: fold.ay, dx: fold.dx, dy: fold.dy },
      a * model.senses[order]
    );
  }
  return p;
}

export function faceBounds(pts) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

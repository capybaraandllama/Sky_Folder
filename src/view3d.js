/**
 * Three.js stage: the folded paper model, lit like a small paper object
 * resting on a table.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { DEG } from './geometry.js';

const DEFAULT_POSE = [{ axis: [1, 0, 0], deg: -90 }];
const LAYER_GAP = 0.06; // mm of display separation between stacked paper layers

export class Viewer3D {
  constructor(canvas, paint) {
    this.canvas = canvas;
    this.paint = paint;
    this.model = null;
    this.paper = paint.paper;
    this.angles = [];
    this.splits = [];
    this.senses = [];
    this._anim = null;
    this._paintDirty = true;
    this._poseTarget = new THREE.Quaternion();
    this._poseAnim = null;
    this._camAnim = null;
    this._frameTimer = null;
    this._suspended = false;
    this._scratch = {
      M: new THREE.Matrix4(),
      D: new THREE.Matrix4(),
      Dinv: new THREE.Matrix4(),
      C: new THREE.Matrix4(),
      Cinv: new THREE.Matrix4(),
      Rdisp: new THREE.Matrix4(),
      Rdesign: new THREE.Matrix4(),
      tmp: new THREE.Matrix4(),
      q: new THREE.Quaternion(),
      axis: new THREE.Vector3(),
      hinge: new THREE.Vector3(),
      rp: new THREE.Vector3(),
      v: new THREE.Vector3(),
    };

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(32, 1, 0.5, 20000);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.enablePan = false;
    this.controls.rotateSpeed = 0.85;
    this.controls.zoomSpeed = 0.9;
    this.controls.minPolarAngle = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    const md = Math.max(paint.paper.w, paint.paper.h);
    this.camera.position.set(0, md * 1.1, md * 1.6);
    this.controls.update();
    this.controls.addEventListener('start', () => {
      this._camAnim = null;
    });

    this.poseGroup = new THREE.Group();
    this.modelGroup = new THREE.Group();
    this.poseGroup.add(this.modelGroup);
    this.scene.add(this.poseGroup);

    this.pickGroup = new THREE.Group();
    this.scene.add(this.pickGroup);
    this._pickMat = new THREE.MeshBasicMaterial({
      color: 0xc8502f,
      depthTest: false,
      transparent: true,
      opacity: 0.95,
    });

    this._buildLights();
    this._buildTexture();
    this._buildMesh();
    this._resize();

    this._ro = new ResizeObserver(() => this._resize());
    this._ro.observe(canvas);

    this._loop = this._loop.bind(this);
    this._raf = requestAnimationFrame(this._loop);
  }

  /* ---------------------------------------------------------------- */
  /* scene setup                                                       */
  /* ---------------------------------------------------------------- */

  _buildLights() {
    const hemi = new THREE.HemisphereLight(0xfffdf8, 0xd6c9b2, 1.35);
    const ambient = new THREE.AmbientLight(0xfff6ea, 0.32);
    this.scene.add(ambient);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfff2dc, 4.2);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.8;
    this.keyLight = key;
    this.scene.add(key);
    this.scene.add(key.target);

    const fill = new THREE.DirectionalLight(0xd6e5f2, 0.85);
    this.fillLight = fill;
    this.scene.add(fill);
    this.scene.add(fill.target);

    const rim = new THREE.DirectionalLight(0xffe9d0, 0.5);
    this.rimLight = rim;
    this.scene.add(rim);
    this.scene.add(rim.target);

    // transparent shadow catcher
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShadowMaterial({ color: 0x2b2418, opacity: 0.22 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.ground = ground;
    this.scene.add(ground);
  }

  _buildTexture() {
    const tex = new THREE.CanvasTexture(this.paint.texture);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    tex.needsUpdate = true;
    this.texture = tex;
  }

  _buildMesh(creaseFaces) {
    if (this.mesh) {
      this.modelGroup.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh.material.dispose();
      this.mesh = null;
    }
    const faces = this.model ? this.model.faces : [];
    let triCount = 0;
    for (const f of faces) triCount += Math.max(0, f.pts.length - 2);
    const vcount = triCount * 3;

    const positions = new Float32Array(vcount * 3);
    const uvs = new Float32Array(vcount * 2);
    this._vertices = []; // {faceIndex, ux, uy}
    this._faceVertices = faces.map(() => []);
    const W = this.paper.w;
    const H = this.paper.h;

    let vi = 0;
    faces.forEach((f, fi) => {
      const n = f.pts.length;
      for (let i = 1; i < n - 1; i++) {
        const tri = [f.pts[0], f.pts[i], f.pts[i + 1]];
        for (const p of tri) {
          this._vertices.push({ faceIndex: fi, ux: p.ux, uy: p.uy });
          this._faceVertices[fi].push(vi);
          uvs[vi * 2] = p.ux / W;
          uvs[vi * 2 + 1] = p.uy / H;
          vi++;
        }
      }
    });

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(vcount * 3), 3));

    const mat = new THREE.MeshStandardMaterial({
      map: this.texture,
      side: THREE.DoubleSide,
      roughness: 0.86,
      metalness: 0,
      color: 0xffffff,
    });
    mat.shadowSide = THREE.DoubleSide;

    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    this.mesh = mesh;
    this.modelGroup.add(mesh);

    this._buildCreases(creaseFaces || faces);
    this._updatePositions();
  }

  _buildCreases(faces) {
    this._creaseFaces = faces;
    if (this.lines) {
      this.modelGroup.remove(this.lines);
      this.lines.geometry.dispose();
      this.lines.material.dispose();
      this.lines = null;
    }
    const edges = new Map();
    faces.forEach((f) => {
      const n = f.pts.length;
      const sig = f.history.join('.');
      for (let i = 0; i < n; i++) {
        const a = f.pts[i];
        const b = f.pts[(i + 1) % n];
        const ka = `${a.ux.toFixed(4)},${a.uy.toFixed(4)}`;
        const kb = `${b.ux.toFixed(4)},${b.uy.toFixed(4)}`;
        const key = sig + '|' + (ka < kb ? `${ka};${kb}` : `${kb};${ka}`);
        if (edges.has(key)) continue;
        edges.set(key, { a, b, history: f.history });
      }
    });

    const lineVerts = [];
    for (const e of edges.values()) {
      lineVerts.push({ ux: e.a.ux, uy: e.a.uy, history: e.history });
      lineVerts.push({ ux: e.b.ux, uy: e.b.uy, history: e.history });
    }
    this._lineVerts = lineVerts;

    const lgeo = new THREE.BufferGeometry();
    lgeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(lineVerts.length * 3), 3)
    );
    const lmat = new THREE.LineBasicMaterial({
      color: 0x6b5b45,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    lmat.polygonOffset = true;
    lmat.polygonOffsetFactor = -2;
    lmat.polygonOffsetUnits = -2;
    const lines = new THREE.LineSegments(lgeo, lmat);
    lines.renderOrder = 2;
    lines.frustumCulled = false;
    this.lines = lines;
    this.modelGroup.add(lines);
  }

  /** Rebuild only the crease overlay for the current flat state (per step). */
  setCreaseSnapshot(faces) {
    if (!this.mesh) return;
    this._buildCreases(faces);
    this._updatePositions();
  }

  /* ---------------------------------------------------------------- */
  /* model / pose                                                      */
  /* ---------------------------------------------------------------- */

  setModel(model, pose, creaseFaces) {
    const paperChanged =
      !this.model ||
      this.model.paper.w !== model.paper.w ||
      this.model.paper.h !== model.paper.h;
    this.model = model;
    this.paper = model.paper;
    this.senses = model.senses;
    this.clearPickMarkers();
    this.angles = new Array(model.folds.length).fill(0);
    this._anim = null;
    this.modelGroup.position.set(-model.paper.w / 2, -model.paper.h / 2, 0);
    if (paperChanged || !this._sized) {
      this._sizeScene();
      this._sized = true;
    }
    this._buildMesh(creaseFaces);
    this._setPose(pose || DEFAULT_POSE, false);
    if (paperChanged) this.resetCamera();
  }

  _setPose(pose, animate) {
    const target = new THREE.Quaternion();
    const tmp = new THREE.Quaternion();
    for (const p of pose || DEFAULT_POSE) {
      const axis = new THREE.Vector3(...p.axis).normalize();
      tmp.setFromAxisAngle(axis, p.deg * DEG);
      target.premultiply(tmp);
    }
    if (!animate) {
      this.poseGroup.quaternion.copy(target);
      this._poseTarget.copy(target);
      this._poseAnim = null;
      return;
    }
    this._poseAnim = {
      from: this.poseGroup.quaternion.clone(),
      to: target.clone(),
      start: performance.now(),
      dur: 420,
    };
    this._poseTarget.copy(target);
  }

  /** Display pose (used by the sample to sit the opened plane level). */
  setPose(pose, animate = true) {
    this._setPose(pose, animate);
  }

  setAngles(targetAngles, { animate = true, duration = 650, splits } = {}) {
    if (!this.model) return;
    const target = targetAngles.slice();
    const targetSplits = splits
      ? splits.map((v) => (v ? 1 : 0))
      : this.splits.slice();
    if (!animate) {
      this.angles = target;
      this.splits = targetSplits;
      this._anim = null;
      this._updatePositions();
      return;
    }
    let changed = false;
    for (let i = 0; i < target.length; i++) {
      if (Math.abs((this.angles[i] || 0) - target[i]) > 1e-5) {
        changed = true;
        break;
      }
    }
    if (!changed) {
      for (let i = 0; i < targetSplits.length; i++) {
        if (Math.abs((this.splits[i] || 0) - targetSplits[i]) > 1e-5) {
          changed = true;
          break;
        }
      }
    }
    if (!changed) return;
    const fromSplits = targetSplits.map((_, i) => this.splits[i] || 0);
    this._anim = {
      from: this.angles.slice(),
      to: target,
      fromSplits,
      toSplits: targetSplits,
      start: performance.now(),
      dur: duration,
    };
  }

  /* ---------------------------------------------------------------- */
  /* geometry update                                                   */
  /* ---------------------------------------------------------------- */

  _appliedCount(history) {
    let n = 0;
    for (const order of history) {
      if ((this.angles[order] || 0) > 1e-6) n++;
    }
    return n;
  }

  /**
   * Display transform for one face.
   * Moving folds rotate the flap; a fold marked "both sides" also rotates the
   * faces on the other side of the crease by the opposite half of the angle.
   * Hinges are carried past previously opened folds via the conjugation.
   */
  _faceMatrix(history, out) {
    const { D, Dinv, C, Cinv, Rdisp, Rdesign, tmp, q, axis, hinge, rp } =
      this._scratch;
    out.identity();
    D.identity();
    const folds = this.model.folds;

    for (let order = 0; order < folds.length; order++) {
      const moving = history.includes(order);
      const split = (this.splits && this.splits[order]) || 0;
      if (!moving && split <= 1e-6) continue;

      const fold = folds[order];
      axis.set(fold.dx, fold.dy, 0).normalize();
      hinge.set(fold.ax, fold.ay, 0);
      const a = this.angles[order] || 0;
      const sense = this.senses[order] || 1;

      if (a) {
        const theta = moving
          ? a * (1 - 0.5 * split) * sense
          : -a * 0.5 * split * sense;
        if (theta) {
          q.setFromAxisAngle(axis, theta);
          Rdisp.makeRotationFromQuaternion(q);
          rp.copy(hinge).applyMatrix4(Rdisp);
          Rdisp.setPosition(
            hinge.x - rp.x,
            hinge.y - rp.y,
            hinge.z - rp.z
          );
          if (!out.equals(D)) {
            Dinv.copy(D).invert();
            C.copy(out).multiply(Dinv);
            Cinv.copy(C).invert();
            tmp.copy(C).multiply(Rdisp).multiply(Cinv);
          } else {
            tmp.copy(Rdisp);
          }
          out.premultiply(tmp);
        }
      }

      // design transform (every crease folded flat) for later hinges
      if (moving) {
        q.setFromAxisAngle(axis, Math.PI);
        Rdesign.makeRotationFromQuaternion(q);
        rp.copy(hinge).applyMatrix4(Rdesign);
        Rdesign.setPosition(hinge.x - rp.x, hinge.y - rp.y, hinge.z - rp.z);
        D.premultiply(Rdesign);
      }
    }
    return out;
  }

  _updatePositions() {
    if (!this.mesh || !this.model) return;
    const geo = this.mesh.geometry;
    const pos = geo.attributes.position.array;
    const faces = this.model.faces;
    const { M, v } = this._scratch;

    for (let fi = 0; fi < faces.length; fi++) {
      const face = faces[fi];
      this._faceMatrix(face.history, M);
      const zOff = this._appliedCount(face.history) * LAYER_GAP;
      for (const idx of this._faceVertices[fi]) {
        const vert = this._vertices[idx];
        v.set(vert.ux, vert.uy, 0).applyMatrix4(M);
        pos[idx * 3] = v.x;
        pos[idx * 3 + 1] = v.y;
        pos[idx * 3 + 2] = v.z + zOff;
      }
    }
    geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals();
    geo.computeBoundingSphere();

    if (this.lines && this._lineVerts) {
      const lpos = this.lines.geometry.attributes.position.array;
      const cache = new Map();
      for (let i = 0; i < this._lineVerts.length; i++) {
        const lv = this._lineVerts[i];
        const key = lv.history.join('.');
        let entry = cache.get(key);
        if (!entry) {
          const m = new THREE.Matrix4();
          this._faceMatrix(lv.history, m);
          entry = { m, zOff: this._appliedCount(lv.history) * LAYER_GAP };
          cache.set(key, entry);
        }
        v.set(lv.ux, lv.uy, 0).applyMatrix4(entry.m);
        lpos[i * 3] = v.x;
        lpos[i * 3 + 1] = v.y;
        lpos[i * 3 + 2] = v.z + entry.zOff;
      }
      this.lines.geometry.attributes.position.needsUpdate = true;
      this.lines.geometry.computeBoundingSphere();
    }
  }

  /**
   * Render a series of poses at print resolution and return PNG data URLs.
   * Uses the existing renderer into an offscreen target, so the visible stage
   * is untouched (and is suspended while the poses are swapped in).
   */
  async captureSeries(poses, { width = 1200, height = 900, onProgress } = {}) {
    if (!this.mesh || !this.model || !poses || !poses.length) return [];
    const savedAngles = this.angles.slice();
    const savedSplits = this.splits.slice();
    const savedCreases = this._creaseFaces;
    this._anim = null;
    this._suspended = true;

    const renderer = this.renderer;
    const prevTarget = renderer.getRenderTarget();
    const prevClear = new THREE.Color();
    renderer.getClearColor(prevClear);
    const prevAlpha = renderer.getClearAlpha();

    let target = null;
    const urls = [];
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const octx = out.getContext('2d');
    const image = octx.createImageData(width, height);

    try {
      target = new THREE.WebGLRenderTarget(width, height, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
      });
      target.texture.colorSpace = THREE.SRGBColorSpace;
      renderer.setClearColor(0xefe9dd, 1);

      const cam = new THREE.PerspectiveCamera(
        30,
        width / height,
        this.camera.near,
        this.camera.far
      );
      const dir = new THREE.Vector3(0.5, 0.85, -0.6).normalize();
      const qv = new THREE.Vector3();
      const off = this.modelGroup.position;
      const poseQ = this.poseGroup.quaternion;
      const pixels = new Uint8Array(width * height * 4);

      for (let i = 0; i < poses.length; i++) {
        const pose = poses[i];
        this.angles = pose.angles.slice();
        this.splits = pose.splits
          ? pose.splits.map((v) => (v ? 1 : 0))
          : new Array(this.model.folds.length).fill(0);
        this._buildCreases(pose.creaseFaces);
        this._updatePositions();

        const sphere = this._currentSphere();
        const center = sphere.center;
        const verts = this.mesh.geometry.attributes.position.array;

        // Start from a comfortable sphere fit, then tighten by projecting all
        // vertices and adjusting the distance until the model fills ~86% of
        // the limiting frame dimension.
        let dist =
          (Math.max(sphere.radius, 20) /
            Math.sin((cam.fov * DEG) / 2)) *
          1.15;
        for (let pass = 0; pass < 4; pass++) {
          cam.position.copy(center).add(dir.clone().multiplyScalar(dist));
          cam.lookAt(center);
          cam.updateMatrixWorld();
          cam.updateProjectionMatrix();
          let worst = 0;
          for (let k = 0; k < verts.length; k += 3) {
            qv.set(
              verts[k] + off.x,
              verts[k + 1] + off.y,
              verts[k + 2] + off.z
            ).applyQuaternion(poseQ);
            qv.project(cam);
            const m = Math.max(Math.abs(qv.x), Math.abs(qv.y));
            if (m > worst) worst = m;
          }
          if (worst < 1e-5) break;
          dist *= worst / 0.86;
        }
        cam.position.copy(center).add(dir.clone().multiplyScalar(dist));
        cam.lookAt(center);
        cam.updateMatrixWorld();

        renderer.setRenderTarget(target);
        renderer.render(this.scene, cam);
        renderer.readRenderTargetPixels(target, 0, 0, width, height, pixels);

        for (let y = 0; y < height; y++) {
          const src = (height - 1 - y) * width * 4;
          image.data.set(pixels.subarray(src, src + width * 4), y * width * 4);
        }
        octx.putImageData(image, 0, 0);
        urls.push(out.toDataURL('image/png'));

        if (onProgress) onProgress(i + 1, poses.length);
        await new Promise((resolve) => requestAnimationFrame(() => resolve()));
      }
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.setClearColor(prevClear, prevAlpha);
      this.angles = savedAngles;
      this.splits = savedSplits;
      if (savedCreases) this._buildCreases(savedCreases);
      this._updatePositions();
      this._suspended = false;
      if (target) target.dispose();
    }
    return urls;
  }

  /** Raycast the paper mesh; returns paper UV + world point, or null. */
  pickUv(clientX, clientY) {
    if (!this.mesh) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hits = ray.intersectObject(this.mesh, false);
    if (!hits.length) return null;
    const hit = hits[0];
    let u = null;
    let v = null;
    if (hit.uv) {
      u = hit.uv.x;
      v = hit.uv.y;
    } else if (hit.faceIndex != null) {
      const geo = this.mesh.geometry;
      const pos = geo.attributes.position;
      const uvAttr = geo.attributes.uv;
      if (pos && uvAttr) {
        const ia = hit.faceIndex * 3;
        const pa = new THREE.Vector3().fromBufferAttribute(pos, ia);
        const pb = new THREE.Vector3().fromBufferAttribute(pos, ia + 1);
        const pc = new THREE.Vector3().fromBufferAttribute(pos, ia + 2);
        const p = this.mesh.worldToLocal(hit.point.clone());
        const v0 = pb.clone().sub(pa);
        const v1 = pc.clone().sub(pa);
        const v2 = p.clone().sub(pa);
        const d00 = v0.dot(v0);
        const d01 = v0.dot(v1);
        const d11 = v1.dot(v1);
        const d20 = v2.dot(v0);
        const d21 = v2.dot(v1);
        const den = d00 * d11 - d01 * d01;
        if (Math.abs(den) > 1e-12) {
          const wb = (d11 * d20 - d01 * d21) / den;
          const wc = (d00 * d21 - d01 * d20) / den;
          const wa = 1 - wb - wc;
          u =
            wa * uvAttr.getX(ia) +
            wb * uvAttr.getX(ia + 1) +
            wc * uvAttr.getX(ia + 2);
          v =
            wa * uvAttr.getY(ia) +
            wb * uvAttr.getY(ia + 1) +
            wc * uvAttr.getY(ia + 2);
        }
      }
    }
    if (u == null || v == null) return null;
    return {
      uv: { x: u * this.paper.w, y: v * this.paper.h },
      point: hit.point.clone(),
    };
  }

  showPickMarkers(points) {
    this.clearPickMarkers();
    if (!this.pickGroup) return;
    const maxDim = this._maxDim || Math.max(this.paper.w, this.paper.h);
    const r = Math.max(1.8, maxDim * 0.012);
    for (const p of points) {
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(r, 14, 12),
        this._pickMat
      );
      marker.position.copy(p);
      marker.renderOrder = 20;
      marker.frustumCulled = false;
      this.pickGroup.add(marker);
    }
  }

  clearPickMarkers() {
    if (!this.pickGroup) return;
    for (const marker of this.pickGroup.children) {
      if (marker.geometry) marker.geometry.dispose();
    }
    this.pickGroup.clear();
  }

  markPaintDirty() {
    this._paintDirty = true;
  }

  /* ---------------------------------------------------------------- */
  /* camera / sizing                                                   */
  /* ---------------------------------------------------------------- */

  _sizeScene() {
    const W = this.paper.w;
    const H = this.paper.h;
    const maxDim = Math.max(W, H);
    this._maxDim = maxDim;

    const key = this.keyLight;
    key.position.set(maxDim * 0.75, maxDim * 1.15, -maxDim * 0.6);
    key.target.position.set(0, 0, 0);
    const sc = key.shadow.camera;
    const r = maxDim * 0.85;
    sc.left = -r;
    sc.right = r;
    sc.top = r;
    sc.bottom = -r;
    sc.near = 1;
    sc.far = maxDim * 5;
    sc.updateProjectionMatrix();
    key.shadow.mapSize.set(2048, 2048);

    this.fillLight.position.set(-maxDim * 0.8, maxDim * 0.55, maxDim * 0.9);
    this.fillLight.target.position.set(0, 0, 0);
    this.rimLight.position.set(maxDim * 0.3, maxDim * 0.35, maxDim * 1.2);
    this.rimLight.target.position.set(0, 0, 0);

    this.ground.scale.set(maxDim * 12, maxDim * 12, 1);
    this.ground.position.set(0, -0.8, 0);

    this.camera.near = maxDim * 0.005;
    this.camera.far = maxDim * 25;
    this.camera.updateProjectionMatrix();

    this.controls.minDistance = maxDim * 0.35;
    this.controls.maxDistance = maxDim * 5;
  }

  _currentSphere() {
    const offset = this.modelGroup.position;
    const q = this.poseGroup.quaternion;
    const posAttr = this.mesh && this.mesh.geometry.attributes.position;
    const pts = [];
    if (posAttr && posAttr.count) {
      for (let i = 0; i < posAttr.array.length; i += 3) {
        pts.push(
          new THREE.Vector3(
            posAttr.array[i] + offset.x,
            posAttr.array[i + 1] + offset.y,
            posAttr.array[i + 2] + offset.z
          ).applyQuaternion(q)
        );
      }
    }
    if (!pts.length) {
      const m = Math.max(this.paper.w, this.paper.h) / 2;
      return { center: new THREE.Vector3(), radius: m * 0.9 };
    }
    const sphere = new THREE.Sphere().setFromPoints(pts);
    return { center: sphere.center, radius: Math.max(sphere.radius, 20) };
  }

  _fitDistance(radius) {
    const vfov = this.camera.fov * DEG;
    const hfov =
      2 * Math.atan(Math.tan(vfov / 2) * Math.max(this.camera.aspect, 0.01));
    const fov = Math.min(vfov, hfov);
    return (radius / Math.sin(fov / 2)) * 1.14;
  }

  resetCamera({ animate = false } = {}) {
    const { center, radius } = this._currentSphere();
    const dist = this._fitDistance(radius);
    const dir = new THREE.Vector3(0.5, 0.6, -0.66).normalize();
    const target = center.clone();
    const pos = center.clone().add(dir.multiplyScalar(dist));
    this._moveCamera(pos, target, animate ? 420 : 0);
    this.controls.minDistance = Math.max(radius * 0.4, 20);
    this.controls.maxDistance = dist * 4;
  }

  /** Keep the model framed after a step change, preserving the current view direction. */
  autoFrame({ delay = 0 } = {}) {
    if (this._frameTimer) clearTimeout(this._frameTimer);
    if (!delay) {
      this._frameCurrent(true);
      return;
    }
    this._frameTimer = setTimeout(() => {
      this._frameTimer = null;
      this._frameCurrent(true);
    }, delay);
  }

  _frameCurrent(animate) {
    const { center, radius } = this._currentSphere();
    const dir = this.camera.position
      .clone()
      .sub(this.controls.target)
      .normalize();
    if (!dir.lengthSq()) dir.set(0.5, 0.6, -0.66).normalize();
    const dist = this._fitDistance(radius);
    const target = center.clone();
    const pos = center.clone().add(dir.multiplyScalar(dist));
    this._moveCamera(pos, target, animate ? 420 : 0);
  }

  _moveCamera(pos, target, duration) {
    if (!duration) {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this._camAnim = null;
      this.controls.update();
      return;
    }
    this._camAnim = {
      fromPos: this.camera.position.clone(),
      toPos: pos.clone(),
      fromTarget: this.controls.target.clone(),
      toTarget: target.clone(),
      start: performance.now(),
      dur: duration,
    };
  }

  _resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    if (w === this._w && h === this._h) return;
    this._w = w;
    this._h = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /* ---------------------------------------------------------------- */
  /* loop                                                              */
  /* ---------------------------------------------------------------- */

  _loop(now) {
    this._raf = requestAnimationFrame(this._loop);
    if (this._suspended) return;

    if (this._paintDirty) {
      this.texture.needsUpdate = true;
      this._paintDirty = false;
    }

    if (this._anim) {
      const a = this._anim;
      const t = Math.min(1, (now - a.start) / a.dur);
      const e = easeInOutCubic(t);
      for (let i = 0; i < this.angles.length; i++) {
        this.angles[i] = a.from[i] + (a.to[i] - a.from[i]) * e;
      }
      if (a.toSplits) {
        this.splits = this.splits || [];
        for (let i = 0; i < a.toSplits.length; i++) {
          this.splits[i] =
            a.fromSplits[i] + (a.toSplits[i] - a.fromSplits[i]) * e;
        }
      }
      this._updatePositions();
      if (t >= 1) {
        this.angles = a.to.slice();
        if (a.toSplits) this.splits = a.toSplits.slice();
        this._anim = null;
        this._updatePositions();
      }
    }

    if (this._camAnim) {
      const a = this._camAnim;
      const t = Math.min(1, (now - a.start) / a.dur);
      const e = easeInOutCubic(t);
      this.camera.position.lerpVectors(a.fromPos, a.toPos, e);
      this.controls.target.lerpVectors(a.fromTarget, a.toTarget, e);
      if (t >= 1) this._camAnim = null;
    }

    if (this._poseAnim) {
      const a = this._poseAnim;
      const t = Math.min(1, (now - a.start) / a.dur);
      const e = easeInOutCubic(t);
      this.poseGroup.quaternion.slerpQuaternions(a.from, a.to, e);
      if (t >= 1) {
        this.poseGroup.quaternion.copy(a.to);
        this._poseAnim = null;
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    cancelAnimationFrame(this._raf);
    this._ro.disconnect();
    this.controls.dispose();
    this.clearPickMarkers();
    this._pickMat.dispose();
    this.renderer.dispose();
  }
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

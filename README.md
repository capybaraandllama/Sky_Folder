# Fold — paper planes & origami studio

A small browser studio for designing folded-paper models. Paint a design on the
flat sheet, fold it step by step, and watch the painted design wrap onto the
model in 3D after every fold.

The included sample is a classic paper dart with nine illustrated steps, including both wing folds.

![Fold](docs/screenshot.png)

## Run it

No build step and nothing to install. Three.js is vendored in `vendor/`.

```bash
python3 serve.py          # http://127.0.0.1:8000
# or
python3 -m http.server 8000
```

Open the URL in a modern browser. Your work is saved to `localStorage`
automatically, so a reload picks up where you left off.


## Deploy to GitHub Pages

This is a static site with no build step, so GitHub Pages can serve the
repository directly. `.nojekyll` is included to turn off Jekyll processing.

1. Create a **public** repository on GitHub.
2. From this folder, commit and push:

   ```bash
   git add -A
   git commit -m "Add Fold paper-folding studio"
   git branch -M main
   git remote add origin git@github.com:<your-user>/<your-repo>.git
   git push -u origin main
   ```

   (Use the HTTPS remote URL instead if you do not use SSH keys with GitHub.)

3. In the repository: **Settings → Pages → Build and deployment**
   - Source: **Deploy from a branch**
   - Branch: **main**, folder **/ (root)**
   - Save.

4. Wait a minute or two for the first build. The site is at
   `https://<your-user>.github.io/<your-repo>/`.

5. To update, push to `main`; Pages redeploys automatically.

Notes:

- Pages for **private** repositories requires a paid GitHub plan. If the repo
  must be private, Cloudflare Pages or Netlify are good alternatives.
- All asset paths are relative, so the project-page subpath works without any
  base-path configuration.
- `serve.py`, `tests/`, and the README are published as plain files too, but are
  not used by the app. Ask if you want a minimal artifact via GitHub Actions.
- Custom domain: add it under **Settings → Pages → Custom domain**, point DNS at
  GitHub, and HTTPS is provisioned automatically.

### With the GitHub CLI

If `gh` is installed and logged in:

```bash
git add -A
git commit -m "Add Fold paper-folding studio"
gh repo create <your-repo> --public --source=. --remote=origin --push
```

Then enable Pages in the repository settings as above.

## The workspace

The flat paper has two tabs:

- **Paint** — the original flat sheet. Draw on it with the brush, use the
  eraser, or turn on **Mirror** to paint symmetrically about the centre line.
  Fold lines are overlaid as dotted violet guides.
- **Fold** — the current flat, folded state as a diagram. Its fold lines are
  drawn as dotted violet guides. Draw a crease here to add the next fold.

Alongside them, the **3D preview** shows the same paper folded and lit on a
table. It re-frames itself after each step. Drag to orbit and scroll to zoom.

The flat canvas has **millimetre rulers along the X and Y axes**, aligned to the
sheet, so you can paint and place folds by measurement.

The painting is a texture over the whole sheet, so it follows every face through
every fold — including the back sides.

## Export a PDF

Click **Export PDF** in the header. The app renders every step, builds an A4
instruction booklet in the browser, then shows a **PDF ready** bar — click
**Save PDF** to download it.

The booklet contains:

- a cover with the finished model,
- a reference page showing the full crease pattern on the unfolded sheet,
- one page per step with the flat paper *before* the fold (the next crease in
  red, the moving side tinted), the 3D result, the step's notes, and its angle.

The PDF uses your current painting and works without a network or build step.
If WebGL is unavailable, the 2D diagrams still export and the 3D slots show a
placeholder.

## The sample dart

The built-in model folds a classic dart from the sheet:

1. **Crease the centre line** — fold in half lengthwise, press, then unfold.
2. **Fold the left corner to the centre** — bring the top edge onto the centre line.
3. **Fold the right corner to the centre** — mirror the last fold.
4. **Fold the left edge in again** — the slanted edge goes to the centre.
5. **Fold the right edge in again** — mirror.
6. **Fold the plane in half** — right half over left, along the centre line.
7. **Fold the right wing up** — on the folded plane, crease parallel to the body
   and fold the top wing up. Use the **Layer → Right half** option.
8. **Fold the left wing up** — the same crease on the other layer.
9. **Open the wings** — open the centre fold to about 30°, then adjust the wing creases.

Each step in the app carries its own longer note, and every step is animated in
the 3D view. The two wing steps use the **Layer** menu (right/left half of the
sheet), and the last step uses **Move both sides oppositely** so the body opens
symmetrically.

## Designing a fold

1. Switch to the **Fold** tab and choose the state you want to fold from
   (usually the last step).
2. Draw the crease. Drag across the paper in the Fold tab, or click
   **Pick crease** above the 3D view and click two points on the folded model.
   Lines snap to face corners; hold **Shift** while dragging to snap the angle
   to 15° increments.
3. Click the side you want to fold over. The two sides are tinted while you
   hover, and the pending crease is a red dashed line. Press **Esc** or
   right-click to cancel. Once made, creases show as dotted violet fold lines
   on both flat views.
4. Set the **3D fold angle** anywhere from **−180° to 180°**. The sign chooses
   which way the flap rotates; ±180° are both fully folded. Use **Layer** to
   move only the left or right half of the sheet (fold the wings one at a time),
   tick **Crease only** for a guide line, or **Move both sides oppositely** to
   split the angle between the two sides of the crease.

The new step is animated in 3D and appended to the instructions. If you add a
fold in the middle of the sequence, the later steps are removed (there is an
Undo in the Fold toolbar and <kbd>Ctrl</kbd>/<kbd>Cmd</kbd>+<kbd>Z</kbd>).

Select any step to rename it, edit its note, change its 3D angle, or delete it.
The **Open pose** step in the sample shows how a fold can be opened after it has
been made, which is how the dart gets its dihedral.

## Keyboard

| Key | Action |
| --- | --- |
| <kbd>←</kbd> / <kbd>→</kbd> | previous / next step |
| <kbd>Space</kbd> | play or stop the fold sequence |
| <kbd>P</kbd> / <kbd>F</kbd> | Paint tab / Fold tab |
| <kbd>Esc</kbd> | cancel a pending fold line |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> | undo paint strokes (Paint tab) or fold edits (Fold tab) |

## Step format

A model is a paper size plus a list of steps. Fold lines are in **paper
coordinates** measured in millimetres with the origin at the bottom-left of the
sheet.

```js
{
  id: 'plane-halve',
  type: 'fold',
  line: [[105, 0], [105, 297]], // directed line on the flat state
  side: -1,                    // which side moves: +1 = left of a -> b
  angle: 180,                  // 3D display angle: -180..180; sign = rotation
                               // direction; ±180 = folded flat
  crease: false,               // true = guide crease, do not move paper
  layer: 'all',                // 'all' | 'left' | 'right' half of the sheet
  bothSides: false,            // true = split the display angle across both sides
  label: 'Fold the plane in half',
  note: 'Fold the right half over onto the left half…'
}
```

- `side: 1` folds the part on the **left** of the directed line `a → b`;
  `side: -1` folds the right side.
- `angle` only affects the 3D view. The crease pattern is always laid out with
  every fold flat (180°), so later folds are designed on the same flat diagram.
- `type: 'open'` is a display-only step that changes an earlier fold's angle:
  `{ type: 'open', target: '<fold step id>', angle: 32 }`.
- A crease is a `fold` step with `crease: true` and `angle: 0`. It cuts the
  faces in the diagram but does not move them.

A model can also carry a presentation `pose` — a list of `{ axis: [x, y, z], deg }`
rotations applied to the finished paper. The samples lie flat on the table.
`startStep` picks the step shown on load.

Sample: `airplaneSample()` in `src/models.js`.

## How the folding works

- The sheet starts as one convex polygon. Every fold line cuts all faces it
  crosses, and each face remembers its polygon **on the original sheet** (its
  UVs), the list of folds that moved it, and a 2D affine transform into the flat
  diagram.
- The flat diagram is rebuilt by splitting faces and reflecting the moving side
  about each crease.
- The 3D model is the original sheet put through the same folds as rotations
  about their hinge lines, using any display angle. At 180° this reproduces the
  flat diagram exactly.
- If an earlier fold is opened, later hinges are carried along with it rather
  than staying at their flat-design positions. That is what lets you add a fold
  after opening a flap and have it still line up.
- Faces are rendered with the painted sheet as a texture, so the design follows
  the paper. A small crease overlay makes the folds readable.

### Limits

- Folds must be flat-foldable straight creases. There are no squash folds,
  reverse folds, pleat collapses, or curved folds, so models like the crane or
  boat are out of scope.
- A fold normally moves **everything** on one side of the line. The **Layer**
  menu can restrict a fold to the left or right half of the original sheet —
  this is how the sample folds the two wings separately after halving. Arbitrary
  stack layers are not individually selectable.
- Paper is one fixed A4-proportioned sheet (210 × 297 mm), rendered as a
  two-sided surface with no thickness. Stacked layers are separated by a tiny
  display offset (0.06 mm per layer) so the outermost flap is the one you see;
  this is a rendering aid, not a physical thickness simulation.

## Project layout

A visual tour of the modules, runtime flow, and fold engine is in
[`docs/source-map.html`](docs/source-map.html) (served at
`/docs/source-map.html`).

```
index.html          markup and import map
styles.css          layout and visual design
src/app.js          state, UI wiring, persistence
src/geometry.js     crease splitting, flat state, 3D fold transforms
src/flatview.js     paint surface + flat-fold diagram + fold designer
src/paint.js        paper texture, strokes, undo, save/restore
src/view3d.js       Three.js scene, auto-framing, fold animation
src/export.js       PDF booklet layout and rendering
src/models.js       paper size and the sample dart
docs/source-map.html  source map: modules, data flow, engine
vendor/three/       Three.js r169 (MIT)
vendor/jspdf/       jsPDF 2.5.2 (MIT), loaded on demand
tests/geom-test.html  numeric checks + orthographic projections
```

To check the geometry engine, open `tests/geom-test.html` through the local
server. It verifies that the face partition preserves the sheet area, that the
3D transform at 180° reproduces the flat state, and prints bounds for each step.

## Credits

- [Three.js](https://threejs.org/) r169, MIT License (vendored).
- [jsPDF](https://github.com/parallax/jsPDF) 2.5.2, MIT License (vendored).
- Everything else is plain HTML, CSS and JavaScript.

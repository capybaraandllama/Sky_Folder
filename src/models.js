/**
 * Built-in models.
 *
 * Fold lines are given on the flat paper (paper coordinates, mm, origin
 * bottom-left).  `side: 1` means the flap on the left of the line a -> b
 * moves; `side: -1` means the right side moves.
 */

export const PAPER = { w: 210, h: 297 };

const LAY_FLAT = [{ axis: [1, 0, 0], deg: -90 }];

/** Classic dart from an A4-ish sheet. */
export function airplaneSample() {
  const W = PAPER.w;
  const H = PAPER.h;
  const cx = W / 2;
  const yCorner = H - W / 2; // corner fold line meets the left edge here
  const yLower = H - (W / 2) / Math.tan((22.5 * Math.PI) / 180);

  const steps = [
    {
      id: 'plane-center',
      type: 'fold',
      crease: true,
      line: [
        [cx, 0],
        [cx, H],
      ],
      side: 1,
      angle: 0,
      label: 'Crease the centre line',
      note: 'Lay the paper in portrait. Fold the left edge over to the right edge, press the crease, then unfold. This centre line is the guide for the nose folds.',
    },
    {
      id: 'plane-corner-left',
      type: 'fold',
      line: [
        [0, yCorner],
        [cx, H],
      ],
      side: 1,
      angle: 180,
      label: 'Fold the left corner to the centre',
      note: 'Bring the top-left corner down so the top edge lies along the centre line. Press the diagonal crease.',
    },
    {
      id: 'plane-corner-right',
      type: 'fold',
      line: [
        [cx, H],
        [W, yCorner],
      ],
      side: 1,
      angle: 180,
      label: 'Fold the right corner to the centre',
      note: 'Repeat on the right side so the two top edges meet along the centre line.',
    },
    {
      id: 'plane-nose-left',
      type: 'fold',
      line: [
        [0, yLower],
        [cx, H],
      ],
      side: 1,
      angle: 180,
      label: 'Fold the left edge in again',
      note: 'Fold the new slanted edge in to meet the centre line. This is what gives the dart its long, pointed nose.',
    },
    {
      id: 'plane-nose-right',
      type: 'fold',
      line: [
        [cx, H],
        [W, yLower],
      ],
      side: 1,
      angle: 180,
      label: 'Fold the right edge in again',
      note: 'Mirror the last fold on the right. The nose is now a narrow double-thick point.',
    },
    {
      id: 'plane-halve',
      type: 'fold',
      line: [
        [cx, 0],
        [cx, H],
      ],
      side: -1,
      angle: 180,
      label: 'Fold the plane in half',
      note: 'Fold the right half over onto the left half along the centre line. Press the fold firmly.',
    },
    {
      id: 'plane-wing-right',
      type: 'fold',
      line: [
        [cx - 34, 0],
        [cx - 34, H],
      ],
      side: 1,
      layer: 'right',
      angle: 40,
      label: 'Fold the right wing up',
      note: 'Keep the plane folded in half. Fold the top wing up along a crease parallel to the body, leaving a narrow strip along the centre for the fuselage.',
    },
    {
      id: 'plane-wing-left',
      type: 'fold',
      line: [
        [cx - 34, 0],
        [cx - 34, H],
      ],
      side: 1,
      layer: 'left',
      angle: 40,
      label: 'Fold the left wing up',
      note: 'Now fold the other wing (the bottom layer) up along the same crease. The two wings should match.',
    },
    {
      id: 'plane-open',
      type: 'open',
      target: 'plane-halve',
      angle: 32,
      bothSides: true,
      label: 'Open the wings',
      note: 'Open the centre fold until the body forms a shallow V — about 30° — then adjust the two wing creases. Give it a gentle throw.',
    },
  ];

  return {
    name: 'Simple dart',
    paper: { ...PAPER },
    steps,
    pose: [...LAY_FLAT],
    startStep: steps.length - 1,
  };
}

/** An empty sheet to design on. */
export function blankSheet() {
  return {
    name: 'Blank sheet',
    paper: { ...PAPER },
    steps: [],
    pose: [...LAY_FLAT],
    startStep: -1,
  };
}

export function newModelId(prefix = 'step') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

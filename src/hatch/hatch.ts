import type { Mask } from '../model/mask';
import type { Pt } from '../model/vector';

export type Segment = [Pt, Pt];

export interface HatchOpts {
  angleDeg: number;
  spacingPx: number;
  minLenPx: number;
}

const STEP = 0.5;

/**
 * Parallel hatch lines clipped to a mask, in pixel coordinates.
 * Lines lie on a global grid {p : p.n = k * spacing}, so masks of neighboring
 * regions produce lines that continue each other.
 */
export function hatchMask(mask: Mask, opts: HatchOpts): Segment[] {
  const { width, height, data } = mask;
  const { spacingPx, minLenPx } = opts;
  const out: Segment[] = [];
  if (width <= 0 || height <= 0 || !(spacingPx > 0)) return out;

  const a = (opts.angleDeg * Math.PI) / 180;
  const ux = Math.cos(a);
  const uy = Math.sin(a);
  const nx = -uy;
  const ny = ux;

  const xs = [0, width - 1];
  const ys = [0, height - 1];
  let nMin = Infinity;
  let nMax = -Infinity;
  let tMin = Infinity;
  let tMax = -Infinity;
  for (const cx of xs) {
    for (const cy of ys) {
      const n = cx * nx + cy * ny;
      const t = cx * ux + cy * uy;
      if (n < nMin) nMin = n;
      if (n > nMax) nMax = n;
      if (t < tMin) tMin = t;
      if (t > tMax) tMax = t;
    }
  }

  const kMin = Math.ceil(nMin / spacingPx);
  const kMax = Math.floor(nMax / spacingPx);
  const maxX = width - 1;
  const maxY = height - 1;

  for (let k = kMin; k <= kMax; k++) {
    const bx = k * spacingPx * nx;
    const by = k * spacingPx * ny;
    let inRun = false;
    let sx = 0;
    let sy = 0;
    let ex = 0;
    let ey = 0;
    // Index-based walk avoids float accumulation of t.
    const steps = Math.floor((tMax - tMin) / STEP);
    for (let i = 0; i <= steps + 1; i++) {
      let inside = false;
      let px = 0;
      let py = 0;
      if (i <= steps) {
        const t = tMin + i * STEP;
        px = bx + t * ux;
        py = by + t * uy;
        const ix = Math.round(px);
        const iy = Math.round(py);
        inside = ix >= 0 && ix <= maxX && iy >= 0 && iy <= maxY && data[iy * width + ix] !== 0;
      }
      if (inside) {
        if (!inRun) {
          inRun = true;
          sx = px;
          sy = py;
        }
        ex = px;
        ey = py;
      } else if (inRun) {
        inRun = false;
        if (Math.hypot(ex - sx, ey - sy) >= minLenPx) out.push([[sx, sy], [ex, ey]]);
      }
    }
  }
  return out;
}

/** Hatch at angleDeg plus a second set at angleDeg + crossAngleDeg. */
export function crossHatch(mask: Mask, opts: HatchOpts & { crossAngleDeg: 90 | 60 }): Segment[] {
  const { crossAngleDeg, ...base } = opts;
  return [
    ...hatchMask(mask, base),
    ...hatchMask(mask, { ...base, angleDeg: base.angleDeg + crossAngleDeg }),
  ];
}

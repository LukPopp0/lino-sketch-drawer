import type { CV } from './cv';
import type { LabelMap, Mask } from '../model/mask';
import type { FillShape, Pt, StrokeLine } from '../model/vector';
import type { Segment } from '../hatch/hatch';

type CvMat = InstanceType<CV['Mat']>;

/** Simplified contour points in px, flattened as [x0, y0, x1, y1, ...]. */
function simplified(cv: CV, contour: CvMat, tolPx: number): number[] {
  const approx = new cv.Mat();
  try {
    cv.approxPolyDP(contour, approx, tolPx, true);
    // Fetch the view after the cv call (heap may have grown).
    return Array.from(approx.data32S);
  } finally {
    approx.delete();
  }
}

function toRing(flat: number[], pxPerMm: number): Pt[] {
  const ring: Pt[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) ring.push([flat[i] / pxPerMm, flat[i + 1] / pxPerMm]);
  return ring;
}

function maskToMat(cv: CV, mask: Mask): CvMat {
  const mat = new cv.Mat(mask.height, mask.width, cv.CV_8UC1);
  const md = mat.data;
  const src = mask.data;
  for (let i = 0; i < src.length; i++) md[i] = src[i] ? 255 : 0;
  return mat;
}

/** Traces a mask into filled shapes (outer ring plus holes), in mm. */
export function traceFills(cv: CV, mask: Mask, pxPerMm: number, tolPx: number): FillShape[] {
  const mat = maskToMat(cv, mask);
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  try {
    cv.findContours(mat, contours, hierarchy, cv.RETR_CCOMP, cv.CHAIN_APPROX_SIMPLE);
    const count = contours.size();
    const rings: (Pt[] | null)[] = [];
    for (let i = 0; i < count; i++) {
      const c = contours.get(i);
      try {
        const ring = toRing(simplified(cv, c, tolPx), pxPerMm);
        rings.push(ring.length >= 3 ? ring : null);
      } finally {
        c.delete();
      }
    }
    const h = hierarchy.data32S; // row i: [next, prev, firstChild, parent]
    const shapes: FillShape[] = [];
    for (let i = 0; i < count; i++) {
      if (h[i * 4 + 3] !== -1) continue;
      const outer = rings[i];
      if (!outer) continue;
      const shape: FillShape = { kind: 'fill', rings: [outer] };
      for (let c = h[i * 4 + 2]; c !== -1; c = h[c * 4]) {
        const hole = rings[c];
        if (hole) shape.rings.push(hole);
      }
      shapes.push(shape);
    }
    return shapes;
  } finally {
    mat.delete();
    contours.delete();
    hierarchy.delete();
  }
}

/** Closed outline strokes around every label region except skipLabel. */
export function traceOutlines(
  cv: CV,
  labels: LabelMap,
  skipLabel: number,
  pxPerMm: number,
  widthMm: number,
  tolPx: number,
): StrokeLine[] {
  const out: StrokeLine[] = [];
  for (let label = 0; label < labels.count; label++) {
    if (label === skipLabel) continue;
    const mask: Mask = {
      width: labels.width,
      height: labels.height,
      data: new Uint8Array(labels.data.length),
    };
    for (let i = 0; i < labels.data.length; i++) mask.data[i] = labels.data[i] === label ? 1 : 0;
    const mat = maskToMat(cv, mask);
    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();
    try {
      cv.findContours(mat, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);
      for (let i = 0; i < contours.size(); i++) {
        const c = contours.get(i);
        try {
          const points = toRing(simplified(cv, c, tolPx), pxPerMm);
          if (points.length >= 3) out.push({ kind: 'stroke', points, widthMm, closed: true });
        } finally {
          c.delete();
        }
      }
    } finally {
      mat.delete();
      contours.delete();
      hierarchy.delete();
    }
  }
  return out;
}

/**
 * Per-ink masks in print order. order holds 0-based ink indices; ink i is label i + 1.
 * separate: mask k = pixels of ink order[k]. reduction: mask k = pixels of any of order[k..].
 */
export function colorLayerMasks(
  labels: LabelMap,
  order: number[],
  mode: 'separate' | 'reduction',
): Mask[] {
  return order.map((_, k) => {
    const wanted = new Set(
      (mode === 'separate' ? [order[k]] : order.slice(k)).map((ink) => ink + 1),
    );
    const data = new Uint8Array(labels.data.length);
    for (let i = 0; i < data.length; i++) data[i] = wanted.has(labels.data[i]) ? 1 : 0;
    return { width: labels.width, height: labels.height, data };
  });
}

/** Converts hatch segments (px) into open 2-point strokes (mm). */
export function segmentsToStrokes(segs: Segment[], pxPerMm: number, widthMm: number): StrokeLine[] {
  return segs.map(([a, b]) => ({
    kind: 'stroke' as const,
    points: [
      [a[0] / pxPerMm, a[1] / pxPerMm] as Pt,
      [b[0] / pxPerMm, b[1] / pxPerMm] as Pt,
    ],
    widthMm,
    closed: false,
  }));
}

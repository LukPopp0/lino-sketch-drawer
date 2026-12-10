import type { CV } from './cv';
import type { LabelMap, Mask } from '../model/mask';
import type { FillShape, Pt, StrokeLine } from '../model/vector';
import type { Segment } from '../hatch/hatch';
import { CLEAR_EDGE, LARGE_REGION_MM2, sameShadeBorders, type Segmentation } from './regions';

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

/** Simplifies an open or closed run of px points; returns flat [x0, y0, ...]. */
function simplifyRun(cv: CV, flat: number[], closed: boolean, tolPx: number): number[] {
  const pts = cv.matFromArray(flat.length / 2, 1, cv.CV_32SC2, flat);
  const approx = new cv.Mat();
  try {
    cv.approxPolyDP(pts, approx, tolPx, closed);
    return Array.from(approx.data32S);
  } finally {
    pts.delete();
    approx.delete();
  }
}

/**
 * Outline strokes along the borders of the `owner` labels' regions (0 = darkest).
 *
 * - Each border is drawn once, by its darker side: a pixel run of an owner region's contour is
 *   kept only where the neighbour across it is a lighter label. A border between two owner
 *   labels therefore gets one line, and a border towards a darker label (for example a solid
 *   black fill, whose edge is already crisp) gets none from this side.
 * - Contours enclosing less than `minAreaPx` get no outline: in textured parts of a photo the
 *   bands form many small regions, and outlining them all prints as a black mass.
 * - The image border is not a carved line, so it gets no outline; contours touching it become
 *   open polylines.
 */
export function traceOutlines(
  cv: CV,
  labels: LabelMap,
  owner: (label: number) => boolean,
  pxPerMm: number,
  widthMm: number,
  tolPx: number,
  minAreaPx = 0,
): StrokeLine[] {
  const { width: w, height: h, data: lab } = labels;
  const out: StrokeLine[] = [];
  for (let label = 0; label < labels.count; label++) {
    if (!owner(label)) continue;
    const mask: Mask = { width: w, height: h, data: new Uint8Array(lab.length) };
    for (let i = 0; i < lab.length; i++) mask.data[i] = lab[i] === label ? 1 : 0;
    const mat = maskToMat(cv, mask);
    const contours = new cv.MatVector();
    const hierarchy = new cv.Mat();
    // A boundary pixel is kept when a 4-neighbour across the border is lighter and the
    // pixel is not on the image edge.
    const keep = (x: number, y: number): boolean => {
      if (x <= 0 || y <= 0 || x >= w - 1 || y >= h - 1) return false;
      const i = y * w + x;
      return lab[i - 1] > label || lab[i + 1] > label || lab[i - w] > label || lab[i + w] > label;
    };
    try {
      cv.findContours(mat, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_NONE);
      for (let c = 0; c < contours.size(); c++) {
        const contour = contours.get(c);
        try {
          if (minAreaPx > 0 && cv.contourArea(contour) < minAreaPx) continue;
          const flat = Array.from(contour.data32S as Int32Array);
          const n = flat.length / 2;
          if (n < 3) continue;
          const kept = Array.from({ length: n }, (_, i) => keep(flat[2 * i], flat[2 * i + 1]));
          if (kept.every(Boolean)) {
            const ring = simplifyRun(cv, flat, true, tolPx);
            if (ring.length >= 6) out.push({ kind: 'stroke', points: toRing(ring, pxPerMm), widthMm, closed: true });
            continue;
          }
          // Open runs of kept points; start after a dropped point so no run wraps around.
          const first = kept.indexOf(false);
          let run: number[] = [];
          const flush = () => {
            if (run.length >= 4) {
              const pts = simplifyRun(cv, run, false, tolPx);
              out.push({ kind: 'stroke', points: toRing(pts, pxPerMm), widthMm, closed: false });
            }
            run = [];
          };
          for (let k = 1; k <= n; k++) {
            const i = (first + k) % n;
            if (kept[i]) run.push(flat[2 * i], flat[2 * i + 1]);
            else flush();
          }
          flush();
        } finally {
          contour.delete();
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

/**
 * Outline strokes (mm) for clear edges between large colour regions that share a shade (see
 * `sameShadeBorders`). segPxPerMm: region-map px per mm.
 */
export function traceRegionBorders(
  cv: CV,
  sg: Segmentation,
  bands: Int32Array,
  segPxPerMm: number,
  widthMm: number,
): StrokeLine[] {
  const contours = (mask: Uint8Array, mw: number, mh: number): number[][] => {
    const mat = new cv.Mat(mh, mw, cv.CV_8UC1);
    const found = new cv.MatVector();
    const hierarchy = new cv.Mat();
    try {
      mat.data.set(mask);
      cv.findContours(mat, found, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_NONE);
      const out: number[][] = [];
      for (let i = 0; i < found.size(); i++) {
        const c = found.get(i);
        out.push(Array.from(c.data32S as Int32Array));
        c.delete();
      }
      return out;
    } finally {
      mat.delete();
      found.delete();
      hierarchy.delete();
    }
  };
  const minArea = LARGE_REGION_MM2 * segPxPerMm * segPxPerMm;
  // At least 0.7 px, so the 0.25 mm staircase of the region map does not stay in the strokes.
  const tolPx = Math.max(0.7, 0.25 * widthMm * segPxPerMm);
  const out: StrokeLine[] = [];
  for (const run of sameShadeBorders(sg, bands, minArea, CLEAR_EDGE, contours)) {
    const flat = simplifyRun(cv, run.points, run.closed, tolPx);
    if (flat.length < 4) continue;
    const points: Pt[] = [];
    for (let i = 0; i + 1 < flat.length; i += 2) {
      points.push([(flat[i] + 0.5) / segPxPerMm, (flat[i + 1] + 0.5) / segPxPerMm]);
    }
    out.push({ kind: 'stroke', points, widthMm, closed: run.closed });
  }
  return out;
}

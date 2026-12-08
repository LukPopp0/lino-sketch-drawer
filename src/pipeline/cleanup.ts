import type { CV } from './cv';
import type { LabelMap } from '../model/mask';

/** Odd ellipse kernel size for a feature size in px; 1 means no morphology. */
function kernelSize(minFeaturePx: number): number {
  const k = Math.max(1, Math.round(minFeaturePx));
  // Odd size so the disk (radius (k - 1) / 2) is centred on a pixel.
  return k % 2 === 0 ? k + 1 : k;
}

/**
 * Euclidean distance (to the nearest pixel not equal to `where`) for every
 * pixel equal to `where`, thresholded by `keep`. Runs in linear time, so the
 * cost does not depend on the radius.
 */
function distanceMask(
  cv: CV,
  bits: Uint8Array,
  width: number,
  height: number,
  where: 0 | 1,
  keep: (d: number) => boolean,
): Uint8Array {
  const n = width * height;
  const src = new cv.Mat(height, width, cv.CV_8UC1);
  const dst = new cv.Mat();
  try {
    const sd = src.data;
    for (let i = 0; i < n; i++) sd[i] = bits[i] === where ? 255 : 0;
    cv.distanceTransform(src, dst, cv.DIST_L2, cv.DIST_MASK_PRECISE);
    const dd = dst.data32F; // fetched after the cv call (heap may have grown)
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) out[i] = keep(dd[i]) ? 1 : 0;
    return out;
  } finally {
    src.delete();
    dst.delete();
  }
}

/** Disk erosion: keep pixels with no background within radius r. */
function erode(cv: CV, bits: Uint8Array, w: number, h: number, r: number): Uint8Array {
  return distanceMask(cv, bits, w, h, 1, (d) => d > r);
}

/** Disk dilation: set pixels with a foreground pixel within radius r. */
function dilate(cv: CV, bits: Uint8Array, w: number, h: number, r: number): Uint8Array {
  // Foreground pixels have distance 0 and stay set.
  return distanceMask(cv, bits, w, h, 0, (d) => d <= r);
}

/** Largest kernel handled by the direct (ellipse morphologyEx) path. */
const DIRECT_MAX_KERNEL = 7; // measured crossover on noisy 2400x1600, 8 labels: k=7 direct wins, k=9 distance wins

/** Open then close with an ellipse kernel via cv.morphologyEx. Cost grows with k. */
function openCloseDirect(cv: CV, bits: Uint8Array, w: number, h: number, k: number): Uint8Array {
  const n = w * h;
  const mask = new cv.Mat(h, w, cv.CV_8UC1);
  const tmp = new cv.Mat();
  const kernel = cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(k, k));
  try {
    const md = mask.data;
    for (let i = 0; i < n; i++) md[i] = bits[i] ? 255 : 0;
    cv.morphologyEx(mask, tmp, cv.MORPH_OPEN, kernel);
    cv.morphologyEx(tmp, mask, cv.MORPH_CLOSE, kernel);
    const out = mask.data; // fetched after the cv calls (heap may have grown)
    const res = new Uint8Array(n);
    for (let i = 0; i < n; i++) res[i] = out[i] ? 1 : 0;
    return res;
  } finally {
    mask.delete();
    tmp.delete();
    kernel.delete();
  }
}

/** Open then close with a disk of radius (k - 1) / 2 via distance transforms (cost independent of k). */
function openCloseDistance(cv: CV, bits: Uint8Array, w: number, h: number, k: number): Uint8Array {
  const r = (k - 1) / 2;
  const opened = dilate(cv, erode(cv, bits, w, h, r), w, h, r);
  return erode(cv, dilate(cv, opened, w, h, r), w, h, r);
}

/** Open+close of a 0/1 mask; `method` is for tests, normally chosen by kernel size. */
export function openClose(
  cv: CV,
  bits: Uint8Array,
  w: number,
  h: number,
  k: number,
  method: 'direct' | 'distance' = k <= DIRECT_MAX_KERNEL ? 'direct' : 'distance',
): Uint8Array {
  return method === 'direct' ? openCloseDirect(cv, bits, w, h, k) : openCloseDistance(cv, bits, w, h, k);
}

/**
 * Morphological open+close per label, then absorbs components smaller than
 * minAreaPx into their most common neighbouring label.
 */
export function cleanupLabels(
  cv: CV,
  labels: LabelMap,
  minFeaturePx: number,
  minAreaPx: number,
): LabelMap {
  const { width, height, count } = labels;
  const n = width * height;
  const data = Uint8Array.from(labels.data);

  const k = kernelSize(minFeaturePx);
  if (k > 1) {
    const claims = new Uint8Array(n);
    const claimer = new Uint8Array(n);
    const src = labels.data;
    for (let label = 0; label < count; label++) {
      const bits = new Uint8Array(n);
      for (let i = 0; i < n; i++) bits[i] = src[i] === label ? 1 : 0;
      const closed = openClose(cv, bits, width, height, k);
      for (let i = 0; i < n; i++) {
        if (closed[i]) {
          claims[i]++;
          claimer[i] = label;
        }
      }
    }
    // Tie-break: a pixel claimed by exactly one label takes it; unclaimed or
    // multiply claimed pixels keep their original label.
    for (let i = 0; i < n; i++) if (claims[i] === 1) data[i] = claimer[i];
  }

  if (minAreaPx > 0) absorbSmallComponents(cv, data, width, height, count, minAreaPx);
  return { width, height, data, count };
}

/** Rewrites `data` in place. */
function absorbSmallComponents(
  cv: CV,
  data: Uint8Array,
  width: number,
  height: number,
  count: number,
  minAreaPx: number,
): void {
  const n = width * height;
  for (let label = 0; label < count; label++) {
    const snapshot = Uint8Array.from(data);
    const mask = new cv.Mat(height, width, cv.CV_8UC1);
    const comp = new cv.Mat();
    const stats = new cv.Mat();
    const centroids = new cv.Mat();
    try {
      const md = mask.data;
      for (let i = 0; i < n; i++) md[i] = snapshot[i] === label ? 255 : 0;
      const num = cv.connectedComponentsWithStats(mask, comp, stats, centroids, 8);
      const cc = comp.data32S as Int32Array;
      const st = stats.data32S as Int32Array;
      const ring = new Map<number, Map<number, number>>();
      for (let c = 1; c < num; c++) if (st[c * 5 + 4] < minAreaPx) ring.set(c, new Map());
      if (ring.size === 0) continue;

      // Count labels on the 8-neighbour ring of each small component.
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const votes = ring.get(cc[y * width + x]);
          if (!votes) continue;
          const c = cc[y * width + x];
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx;
              const ny = y + dy;
              if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
              const q = ny * width + nx;
              if (cc[q] === c) continue;
              votes.set(snapshot[q], (votes.get(snapshot[q]) ?? 0) + 1);
            }
          }
        }
      }
      // Most common ring label; ties go to the lowest (darkest) label.
      const target = new Map<number, number>();
      for (const [c, votes] of ring) {
        let best = -1;
        let bestN = 0;
        for (const [l, v] of votes) {
          if (v > bestN || (v === bestN && l < best)) {
            best = l;
            bestN = v;
          }
        }
        if (best >= 0) target.set(c, best);
      }
      for (let i = 0; i < n; i++) {
        const t = target.get(cc[i]);
        if (t !== undefined) data[i] = t;
      }
    } finally {
      mask.delete();
      comp.delete();
      stats.delete();
      centroids.delete();
    }
  }
}

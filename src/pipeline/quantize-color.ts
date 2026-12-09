import type { Mat } from '@techstark/opencv-js';
import type { CV } from './cv';
import type { LabelMap } from '../model/mask';
import type { Swatch } from '../model/settings';
import { deltaE, hexToRgb, labToRgb, rgbToHex, rgbToLab, type Lab } from '../model/color';

export interface ColorQuantOpts {
  count: number;
  paperHex: string;
  swatches: Swatch[];
}

const MAX_SAMPLES = 50000;
/** Runtime value of cv.KMEANS_PP_CENTERS (missing from the package typings). */
const KMEANS_PP_CENTERS = 2;

/** Converts an RGB CV_8UC3 Mat to a CV_32FC3 Lab Mat (true CIE Lab units). Caller frees. */
function toLab(cv: CV, rgb: Mat): Mat {
  const f = new cv.Mat();
  const lab = new cv.Mat();
  try {
    rgb.convertTo(f, cv.CV_32FC3, 1 / 255);
    cv.cvtColor(f, lab, cv.COLOR_RGB2Lab);
    return lab;
  } catch (e) {
    lab.delete();
    throw e;
  } finally {
    f.delete();
  }
}

/** K-means over a fixed-stride subsample; returns min(k, sample count) Lab centers. */
function kmeansCenters(cv: CV, lab: Mat, wantK: number): Lab[] {
  const total = lab.rows * lab.cols;
  const stride = Math.max(1, Math.ceil(total / MAX_SAMPLES));
  const n = Math.ceil(total / stride);
  const k = Math.min(wantK, n);
  const samples = new cv.Mat(n, 3, cv.CV_32F);
  const bestLabels = new cv.Mat();
  const centers = new cv.Mat();
  try {
    const src = lab.data32F;
    const dst = samples.data32F;
    for (let i = 0; i < n; i++) {
      const p = i * stride * 3;
      dst[i * 3] = src[p];
      dst[i * 3 + 1] = src[p + 1];
      dst[i * 3 + 2] = src[p + 2];
    }
    // A single 1x3 sample would be read by kmeans as three 1-D samples; use it directly.
    if (n === 1) return [[src[0], src[1], src[2]]];
    const criteria = new cv.TermCriteria(cv.TermCriteria_EPS + cv.TermCriteria_MAX_ITER, 20, 0.5);
    cv.setRNGSeed(1);
    cv.kmeans(samples, k, bestLabels, criteria, 3, KMEANS_PP_CENTERS, centers);
    const c = centers.data32F;
    const out: Lab[] = [];
    for (let i = 0; i < k; i++) out.push([c[i * 3], c[i * 3 + 1], c[i * 3 + 2]]);
    return out;
  } finally {
    samples.delete();
    bestLabels.delete();
    centers.delete();
  }
}

/**
 * Automatic ink centers: drop the center nearest paper, sort the rest light to dark (L
 * descending, so the default print order is lightest first) and pad to `count` by repeating
 * the lightest one (only needed when there were fewer samples than K).
 */
function autoCenters(centers: Lab[], paperLab: Lab, count: number): Lab[] {
  let drop = 0;
  for (let i = 1; i < centers.length; i++) {
    if (deltaE(centers[i], paperLab) < deltaE(centers[drop], paperLab)) drop = i;
  }
  const rest = centers.filter((_, i) => i !== drop).sort((a, b) => b[0] - a[0]);
  const fill = rest.length > 0 ? rest[0] : centers[drop];
  while (rest.length < count) rest.push(fill);
  return rest;
}

/**
 * Locked swatches keep their hex and each consumes the nearest remaining automatic center
 * (greedy, in index order); unlocked slots then take the remaining centers, light to dark.
 */
function buildPalette(auto: Lab[], swatches: Swatch[]): string[] {
  const remaining = [...auto];
  const count = auto.length;
  for (let i = 0; i < count; i++) {
    const s = swatches[i];
    if (!s?.locked || remaining.length === 0) continue;
    const target = rgbToLab(hexToRgb(s.hex));
    let best = 0;
    for (let j = 1; j < remaining.length; j++) {
      if (deltaE(remaining[j], target) < deltaE(remaining[best], target)) best = j;
    }
    remaining.splice(best, 1);
  }
  let next = 0;
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const s = swatches[i];
    out.push(s?.locked ? s.hex : rgbToHex(labToRgb(remaining[next++])));
  }
  return out;
}

export function quantizeColor(
  cv: CV,
  rgb: Mat,
  opts: ColorQuantOpts,
): { labels: LabelMap; palette: string[]; empty: boolean[] } {
  const paperLab = rgbToLab(hexToRgb(opts.paperHex));
  const lab = toLab(cv, rgb);
  try {
    const auto = autoCenters(kmeansCenters(cv, lab, opts.count + 1), paperLab, opts.count);
    const palette = buildPalette(auto, opts.swatches);

    const refs = [paperLab, ...palette.map((h) => rgbToLab(hexToRgb(h)))];
    const nRef = refs.length;
    const ref = new Float32Array(nRef * 3);
    refs.forEach((r, i) => ref.set(r, i * 3));

    const width = lab.cols;
    const height = lab.rows;
    const n = width * height;
    const src = lab.data32F;
    const data = new Uint8Array(n);
    const used = new Uint8Array(nRef);
    for (let p = 0; p < n; p++) {
      const l = src[p * 3];
      const a = src[p * 3 + 1];
      const b = src[p * 3 + 2];
      let best = 0;
      let bestD = Infinity;
      for (let j = 0; j < nRef; j++) {
        const dl = l - ref[j * 3];
        const da = a - ref[j * 3 + 1];
        const db = b - ref[j * 3 + 2];
        const d = dl * dl + da * da + db * db;
        if (d < bestD) {
          bestD = d;
          best = j;
        }
      }
      data[p] = best;
      used[best] = 1;
    }
    const empty = palette.map((_, i) => !used[i + 1]);
    return { labels: { width, height, data, count: nRef }, palette, empty };
  } finally {
    lab.delete();
  }
}

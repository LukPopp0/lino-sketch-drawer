import type { CV } from './cv';
import type { Mat } from '@techstark/opencv-js';
import type { LabelMap } from '../model/mask';

/** Sorts, clamps to 1..255 and forces strictly increasing values. */
export function normalizeThresholds(input: number[]): number[] {
  const t = input.map((v) => Math.min(255, Math.max(1, Math.round(v)))).sort((a, b) => a - b);
  for (let i = 1; i < t.length; i++) t[i] = Math.max(t[i], t[i - 1] + 1);
  // Overflow past 255: push back down so values stay strictly increasing.
  for (let i = t.length - 1; i >= 0; i--) {
    const cap = i === t.length - 1 ? 255 : t[i + 1] - 1;
    t[i] = Math.min(t[i], cap);
  }
  return t;
}

/** How automatic thresholds were chosen: multi-level Otsu or the even-spacing fallback. */
export type ThresholdMethod = 'otsu' | 'even';

function evenThresholds(shades: number): number[] {
  return Array.from({ length: shades - 1 }, (_, j) => Math.round((255 * (j + 1)) / shades));
}

/**
 * Multi-level Otsu: the thresholds that split the 256-bin histogram into `shades` bands with
 * the least total variance inside the bands, so each band holds one group of similar tones
 * (a large flat sky or background stays in one band instead of being cut to equalise areas).
 * Exact, by dynamic programming over the bins. A band is the gray range [t[k-1], t[k]).
 * Falls back to even spacing when the photo has fewer distinct tones than shades.
 */
export function otsuThresholds(
  hist: ArrayLike<number>,
  shades: number,
): { thresholds: number[]; method: ThresholdMethod } {
  const L = 256;
  // Prefix sums of counts and of gray * count; a band [a, b) scores sum^2 / count, and
  // maximising the total score minimises the within-band variance.
  const n = new Float64Array(L + 1);
  const s = new Float64Array(L + 1);
  for (let g = 0; g < L; g++) {
    n[g + 1] = n[g] + hist[g];
    s[g + 1] = s[g] + g * hist[g];
  }
  const score = (a: number, b: number): number => {
    const c = n[b] - n[a];
    if (c <= 0) return 0;
    const t = s[b] - s[a];
    return (t * t) / c;
  };
  // best[k][j]: best score for bins [0, j) in k + 1 bands; from[k][j]: start of the last band.
  let best = new Float64Array(L + 1);
  for (let j = 0; j <= L; j++) best[j] = score(0, j);
  const from: Int32Array[] = [];
  for (let k = 1; k < shades; k++) {
    const next = new Float64Array(L + 1).fill(-Infinity);
    const arg = new Int32Array(L + 1);
    for (let j = k + 1; j <= L; j++) {
      for (let i = k; i < j; i++) {
        const v = best[i] + score(i, j);
        if (v > next[j]) {
          next[j] = v;
          arg[j] = i;
        }
      }
    }
    best = next;
    from.push(arg);
  }
  const out: number[] = [];
  let j = L;
  for (let k = shades - 2; k >= 0; k--) {
    j = from[k][j];
    out.unshift(j);
  }
  // An empty band means the photo has fewer distinct tones than shades.
  const edges = [0, ...out, L];
  for (let k = 0; k + 1 < edges.length; k++) {
    if (n[edges[k + 1]] - n[edges[k]] <= 0) return { thresholds: evenThresholds(shades), method: 'even' };
  }
  // Every cut inside a run of empty bins scores the same; take the middle of the run, which
  // stays put when smoothing shifts the tones a little and leaves room for hand edits.
  const empty = (g: number) => n[g + 1] - n[g] <= 0;
  const mid = out.map((t) => {
    let lo = t;
    while (lo > 1 && empty(lo - 1)) lo--;
    let hi = t;
    while (hi < L - 1 && empty(hi)) hi++;
    return Math.round((lo + hi) / 2);
  });
  return { thresholds: mid, method: 'otsu' };
}

export function quantizeGray(
  cv: CV,
  rgb: Mat,
  shades: number,
  thresholds: number[] | null,
): { labels: LabelMap; thresholds: number[]; method: ThresholdMethod | null } {
  const gray = new cv.Mat();
  try {
    cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);
    const px = gray.data as Uint8Array;
    let raw = thresholds;
    let method: ThresholdMethod | null = null;
    if (!raw || raw.length !== shades - 1) {
      // Missing or wrong-length supplied thresholds fall back to automatic ones.
      const hist = new Uint32Array(256);
      for (let i = 0; i < px.length; i++) hist[px[i]]++;
      ({ thresholds: raw, method } = otsuThresholds(hist, shades));
    }
    const t = normalizeThresholds(raw);
    const data = new Uint8Array(px.length);
    for (let i = 0; i < px.length; i++) {
      let label = 0;
      while (label < t.length && px[i] >= t[label]) label++;
      data[i] = label;
    }
    return { labels: { width: gray.cols, height: gray.rows, data, count: shades }, thresholds: t, method };
  } finally {
    gray.delete();
  }
}

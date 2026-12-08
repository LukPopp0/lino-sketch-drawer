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

function evenThresholds(shades: number): number[] {
  return Array.from({ length: shades - 1 }, (_, j) => Math.round((255 * (j + 1)) / shades));
}

/** Equal-count quantiles of a 256-bin histogram. */
function quantileThresholds(hist: Uint32Array, total: number, shades: number): number[] {
  // One gray value holding a whole band's share (flat or dominant background)
  // makes quantiles meaningless: space the thresholds evenly instead.
  let maxBin = 0;
  for (let g = 0; g < 256; g++) maxBin = Math.max(maxBin, hist[g]);
  if (maxBin * shades >= total) return evenThresholds(shades);

  const out: number[] = [];
  for (let i = 1; i < shades; i++) {
    // smallest g with (count of pixels with gray < g) * shades >= i * total
    let below = 0;
    let g = 0;
    while (g < 255 && below * shades < i * total) {
      below += hist[g];
      g++;
    }
    out.push(g);
  }
  // Safety net: colliding quantiles fall back to even spacing.
  for (let i = 1; i < out.length; i++) if (out[i] <= out[i - 1]) return evenThresholds(shades);
  return out;
}

export function quantizeGray(
  cv: CV,
  rgb: Mat,
  shades: number,
  thresholds: number[] | null,
): { labels: LabelMap; thresholds: number[] } {
  const gray = new cv.Mat();
  try {
    cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);
    const px = gray.data as Uint8Array;
    let raw = thresholds;
    if (!raw || raw.length !== shades - 1) {
      // Missing or wrong-length supplied thresholds fall back to automatic ones.
      const hist = new Uint32Array(256);
      for (let i = 0; i < px.length; i++) hist[px[i]]++;
      raw = quantileThresholds(hist, px.length, shades);
    }
    const t = normalizeThresholds(raw);
    const data = new Uint8Array(px.length);
    for (let i = 0; i < px.length; i++) {
      let label = 0;
      while (label < t.length && px[i] >= t[label]) label++;
      data[i] = label;
    }
    return { labels: { width: gray.cols, height: gray.rows, data, count: shades }, thresholds: t };
  } finally {
    gray.delete();
  }
}

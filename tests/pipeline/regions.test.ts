import { beforeAll, describe, expect, it } from 'vitest';
import type { CV } from '../../src/pipeline/cv';
import { prepare } from '../../src/pipeline/prepare';
import { quantizeRegions } from '../../src/pipeline/quantize-gray';
import {
  connectedRelabel,
  mergeRegions,
  regionShades,
  sameShadeBorders,
  segmentRegions,
  separateShades,
  slic,
  SOFT_BORDER,
  type Segmentation,
} from '../../src/pipeline/regions';
import { getCv } from '../helpers/cv';
import { makeImage } from '../helpers/images';

let cv: CV;
beforeAll(async () => {
  cv = await getCv();
});

/** Lab image from a function of (x, y) returning [L, a, b]. */
function labOf(w: number, h: number, f: (x: number, y: number) => [number, number, number]): Float32Array {
  const lab = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) lab.set(f(x, y), 3 * (y * w + x));
  return lab;
}

const regionCount = (r: Int32Array) => new Set(r).size;

describe('connectedRelabel', () => {
  it('splits a label into its 4-connected parts', () => {
    // 1 0 1 (two separate 1s and one 0)
    const { region, count } = connectedRelabel(Int32Array.from([1, 0, 1]), 3, 1);
    expect(count).toBe(3);
    expect(region[0]).not.toBe(region[2]);
  });
});

describe('mergeRegions', () => {
  it('merges a smooth gradient into one region', () => {
    const w = 120;
    const h = 40;
    const lab = labOf(w, h, (x) => [30 + (50 * x) / (w - 1), 0, -20]);
    const sp = slic(lab, w, h, 8, 10);
    expect(regionCount(sp)).toBeGreaterThan(10);
    const { count } = mergeRegions(lab, sp, w, h, 4, 16);
    expect(count).toBe(1);
  });

  it('keeps two colours of the same lightness apart', () => {
    const w = 120;
    const h = 40;
    const lab = labOf(w, h, (x) => (x < 60 ? [60, 40, 40] : [60, -40, 40]));
    const { region, count } = mergeRegions(lab, slic(lab, w, h, 8, 10), w, h, 4, 16);
    expect(count).toBe(2);
    expect(region[0]).not.toBe(region[w - 1]);
  });

  it('keeps dark and light apart when a short ramp joins them', () => {
    // L 20 flat | linear ramp | L 80 flat, at 4 px/mm (review of #43): a 60 L step spread over
    // a few mm is a shading edge, not a gradient sky; wider ramps are held apart by the mean bound.
    for (const [flat, ramp] of [8, 12, 16, 20, 32, 48].flatMap((r) => [[24, r], [50, r]])) {
      const w = 2 * flat + ramp;
      const h = 40;
      const lab = labOf(w, h, (x) => [x < flat ? 20 : x >= flat + ramp ? 80 : 20 + (60 * (x - flat + 0.5)) / ramp, 0, 0]);
      const { region } = mergeRegions(lab, slic(lab, w, h, 8, 10), w, h, SOFT_BORDER, 64);
      expect(region[0], `flat ${flat} px, ramp ${ramp} px`).not.toBe(region[w - 1]);
    }
  });

  it('absorbs regions below the minimum size', () => {
    const w = 60;
    const h = 60;
    // A 2 x 2 px dot of a very different colour.
    const lab = labOf(w, h, (x, y) => (x >= 30 && x < 32 && y >= 30 && y < 32 ? [10, 50, 50] : [70, 0, 0]));
    const { region } = mergeRegions(lab, slic(lab, w, h, 8, 10), w, h, 4, 16);
    const sizes = new Map<number, number>();
    for (const r of region) sizes.set(r, (sizes.get(r) ?? 0) + 1);
    expect(Math.min(...sizes.values())).toBeGreaterThanOrEqual(16);
    const dot = region[30 * w + 30];
    expect(region[30 * w + 33]).toBe(dot); // merged into its surroundings
  });
});

/** Two regions, left and right half, with the given Lab colours. */
function halves(left: [number, number, number], right: [number, number, number]): Segmentation {
  const w = 40;
  const h = 20;
  const region = new Int32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 20; x < w; x++) region[y * w + x] = 1;
  return { width: w, height: h, region, count: 2, lab: labOf(w, h, (x) => (x < 20 ? left : right)), pxPerMm: 1 };
}

describe('separateShades', () => {
  const sg = halves([50, 0, 0], [50, 40, 0]); // clear edge (contrast 40)

  it('moves the darker of two large same-shade neighbours one shade down', () => {
    expect(Array.from(separateShades(sg, Float64Array.from([100, 130]), Int32Array.from([2, 2]), 100, 6, 10))).toEqual([1, 2]);
  });

  it('never moves a region lighter: two black neighbours stay black', () => {
    expect(Array.from(separateShades(sg, Float64Array.from([20, 50]), Int32Array.from([0, 0]), 100, 6, 10))).toEqual([0, 0]);
  });

  it('does not move a region into the shade of another clearly different neighbour', () => {
    // Stripes C | A | B (review of #43): C gray 60 shade 0, A gray 100 and B gray 120 shade 1,
    // all edges clear. Moving A down to shade 0 would erase the A | C edge (difference 40).
    const w = 60;
    const h = 20;
    const region = new Int32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) region[y * w + x] = x < 20 ? 0 : x < 40 ? 1 : 2;
    const lab = labOf(w, h, (x) => [x < 20 ? 25 : x < 40 ? 42 : 50, 0, 0]);
    const stripes: Segmentation = { width: w, height: h, region, count: 3, lab, pxPerMm: 1 };
    const out = separateShades(stripes, Float64Array.from([60, 100, 120]), Int32Array.from([0, 1, 1]), 10, 6, 10);
    expect(Array.from(out)).toEqual([0, 1, 1]);
  });

  it('leaves close tones, soft edges and small regions alone', () => {
    const band = Int32Array.from([2, 2]);
    expect(Array.from(separateShades(sg, Float64Array.from([100, 105]), band, 100, 6, 10))).toEqual([2, 2]);
    const soft = halves([50, 0, 0], [52, 0, 0]);
    expect(Array.from(separateShades(soft, Float64Array.from([100, 130]), band, 100, 6, 10))).toEqual([2, 2]);
    expect(Array.from(separateShades(sg, Float64Array.from([100, 130]), band, 1000, 6, 10))).toEqual([2, 2]);
  });
});

describe('sameShadeBorders', () => {
  const contours = (cvRef: () => CV) => (mask: Uint8Array, mw: number, mh: number) => {
    const c = cvRef();
    const mat = new c.Mat(mh, mw, c.CV_8UC1);
    mat.data.set(mask);
    const found = new c.MatVector();
    const hier = new c.Mat();
    c.findContours(mat, found, hier, c.RETR_LIST, c.CHAIN_APPROX_NONE);
    const out: number[][] = [];
    for (let i = 0; i < found.size(); i++) {
      const k = found.get(i);
      out.push(Array.from(k.data32S as Int32Array));
      k.delete();
    }
    mat.delete();
    found.delete();
    hier.delete();
    return out;
  };

  it('draws the clear border of two large same-shade regions once, without the frame', () => {
    const sg = halves([50, 0, 0], [50, 40, 0]);
    const runs = sameShadeBorders(sg, Int32Array.from([1, 1]), 100, 6, contours(() => cv));
    expect(runs).toHaveLength(1);
    expect(runs[0].closed).toBe(false);
    for (let i = 0; i < runs[0].points.length; i += 2) expect(runs[0].points[i]).toBe(19);
  });

  it('draws nothing between different shades or across a soft border', () => {
    const sg = halves([50, 0, 0], [50, 40, 0]);
    expect(sameShadeBorders(sg, Int32Array.from([1, 2]), 100, 6, contours(() => cv))).toHaveLength(0);
    // Solid black: a black line on a black fill would not show.
    expect(sameShadeBorders(sg, Int32Array.from([0, 0]), 100, 6, contours(() => cv))).toHaveLength(0);
    const soft = halves([50, 0, 0], [52, 0, 0]);
    expect(sameShadeBorders(soft, Int32Array.from([1, 1]), 100, 6, contours(() => cv))).toHaveLength(0);
  });

  it('traces a region away from the map origin in map coordinates', () => {
    // 40 x 20 map, region 1 is a 10 x 6 block at x 25..34, y 7..12 inside region 0.
    const w = 40;
    const h = 20;
    const region = new Int32Array(w * h);
    for (let y = 7; y < 13; y++) for (let x = 25; x < 35; x++) region[y * w + x] = 1;
    const lab = labOf(w, h, (x, y) => (region[y * w + x] ? [50, 40, 0] : [50, 0, 0]));
    const sg: Segmentation = { width: w, height: h, region, count: 2, lab, pxPerMm: 1 };
    const runs = sameShadeBorders(sg, Int32Array.from([1, 1]), 50, 6, contours(() => cv));
    expect(runs).toHaveLength(1);
    expect(runs[0].closed).toBe(true);
    const xs = runs[0].points.filter((_, i) => i % 2 === 0);
    const ys = runs[0].points.filter((_, i) => i % 2 === 1);
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([24, 35, 6, 13]);
  });
});

describe('regionShades', () => {
  it('takes the shade most pixels of a region have after cleanup', () => {
    // Region map 4 x 1 (two regions of 2 px), label map 8 x 2 at twice the size.
    const sg: Segmentation = {
      width: 4,
      height: 1,
      region: Int32Array.from([0, 0, 1, 1]),
      count: 2,
      lab: new Float32Array(12),
      pxPerMm: 1,
    };
    const data = Uint8Array.from([2, 2, 2, 1, 0, 0, 0, 0, 2, 2, 2, 2, 0, 0, 0, 1]);
    expect(Array.from(regionShades(sg, { width: 8, height: 2, data, count: 3 }))).toEqual([2, 0]);
  });
});

describe('segmentRegions and quantizeRegions', () => {
  const base = { detail: 100, brightness: 0, contrast: 0, gamma: 1, clahe: false };

  /** Blue sky getting lighter towards the horizon, with an orange shape of the sky's brightness. */
  const skyAndShape = () =>
    makeImage(400, 200, (x, y) => {
      if (x >= 150 && x < 250 && y >= 60 && y < 140) return [215, 150, 110, 255];
      const t = y / 199;
      return [Math.round(110 + 110 * t), Math.round(160 + 80 * t), 240, 255];
    });

  it('gives a gradient sky one shade and keeps a same-brightness shape apart', () => {
    const p = prepare(cv, skyAndShape(), { ...base, printWidthMm: 40 });
    try {
      const sg = segmentRegions(cv, p.rgb, p.pxPerMm);
      const { labels } = quantizeRegions(cv, p.rgb, sg, 4, null);
      const at = (x: number, y: number) => labels.data[y * labels.width + x];
      // Top and bottom of the sky share a shade although their gray differs.
      expect(at(20, 5)).toBe(at(20, 194));
      expect(at(380, 5)).toBe(at(20, 194));
      // The shape gets a different shade from the sky around it.
      expect(at(200, 100)).not.toBe(at(200, 30));
    } finally {
      p.rgb.delete();
    }
  });

  it('handles a photo smaller than one superpixel', () => {
    const p = prepare(cv, makeImage(3, 2, () => [120, 130, 140, 255]), { ...base, printWidthMm: 1 });
    try {
      const sg = segmentRegions(cv, p.rgb, p.pxPerMm);
      expect(sg.count).toBe(1);
      const { labels } = quantizeRegions(cv, p.rgb, sg, 3, null);
      expect(labels.data).toHaveLength(p.rgb.cols * p.rgb.rows);
      expect(new Set(labels.data).size).toBe(1);
    } finally {
      p.rgb.delete();
    }
  });
});

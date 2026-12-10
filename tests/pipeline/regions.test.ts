import { beforeAll, describe, expect, it } from 'vitest';
import type { CV } from '../../src/pipeline/cv';
import { prepare } from '../../src/pipeline/prepare';
import { quantizeRegions } from '../../src/pipeline/quantize-gray';
import {
  connectedRelabel,
  mergeRegions,
  sameShadeBorders,
  segmentRegions,
  separateShades,
  slic,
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

  it('leaves close tones, soft edges and small regions alone', () => {
    const band = Int32Array.from([2, 2]);
    expect(Array.from(separateShades(sg, Float64Array.from([100, 105]), band, 100, 6, 10))).toEqual([2, 2]);
    const soft = halves([50, 0, 0], [52, 0, 0]);
    expect(Array.from(separateShades(soft, Float64Array.from([100, 130]), band, 100, 6, 10))).toEqual([2, 2]);
    expect(Array.from(separateShades(sg, Float64Array.from([100, 130]), band, 1000, 6, 10))).toEqual([2, 2]);
  });
});

describe('sameShadeBorders', () => {
  const contours = (cvRef: () => CV, sg: Segmentation) => (mask: Uint8Array) => {
    const c = cvRef();
    const mat = new c.Mat(sg.height, sg.width, c.CV_8UC1);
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
    const runs = sameShadeBorders(sg, Int32Array.from([1, 1]), 100, 6, contours(() => cv, sg));
    expect(runs).toHaveLength(1);
    expect(runs[0].closed).toBe(false);
    for (let i = 0; i < runs[0].points.length; i += 2) expect(runs[0].points[i]).toBe(19);
  });

  it('draws nothing between different shades or across a soft border', () => {
    const sg = halves([50, 0, 0], [50, 40, 0]);
    expect(sameShadeBorders(sg, Int32Array.from([1, 2]), 100, 6, contours(() => cv, sg))).toHaveLength(0);
    // Solid black: a black line on a black fill would not show.
    expect(sameShadeBorders(sg, Int32Array.from([0, 0]), 100, 6, contours(() => cv, sg))).toHaveLength(0);
    const soft = halves([50, 0, 0], [52, 0, 0]);
    expect(sameShadeBorders(soft, Int32Array.from([1, 1]), 100, 6, contours(() => cv, soft))).toHaveLength(0);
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

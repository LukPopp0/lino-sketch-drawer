import { beforeAll, describe, expect, it } from 'vitest';
import type { CV } from '../../src/pipeline/cv';
import { prepare } from '../../src/pipeline/prepare';
import { normalizeThresholds, quantizeGray } from '../../src/pipeline/quantize-gray';
import { getCv } from '../helpers/cv';
import { gradientImage, makeImage, solidImage } from '../helpers/images';

const base = { detail: 100, brightness: 0, contrast: 0, gamma: 1, clahe: false };
let cv: CV;
beforeAll(async () => {
  cv = await getCv();
});

function run(img: ImageData, shades: number, thresholds: number[] | null) {
  const p = prepare(cv, img, { ...base, printWidthMm: img.width / 10 });
  try {
    return quantizeGray(cv, p.rgb, shades, thresholds);
  } finally {
    p.rgb.delete();
  }
}

const increasing = (t: number[]) => t.every((v, i) => i === 0 || v > t[i - 1]);

describe('quantizeGray', () => {
  it('splits a gradient into all bands, dark to light', () => {
    const { labels, thresholds } = run(gradientImage(400, 10), 4, null);
    expect(new Set(labels.data)).toEqual(new Set([0, 1, 2, 3]));
    expect(labels.data[0]).toBe(0);
    expect(labels.data[399]).toBe(3);
    expect(thresholds).toHaveLength(3);
    expect(increasing(thresholds)).toBe(true);
  });

  it('handles a flat photo', () => {
    const { labels, thresholds } = run(solidImage(100, 100, [128, 128, 128, 255]), 4, null);
    expect(thresholds).toHaveLength(3);
    expect(increasing(thresholds)).toBe(true);
    for (const v of labels.data) expect(v).toBeLessThanOrEqual(3);
  });

  it('uses supplied thresholds after sorting', () => {
    const { thresholds, labels } = run(gradientImage(400, 10), 3, [200, 50]);
    expect(thresholds).toEqual([50, 200]);
    expect(labels.data[399]).toBe(2);
  });

  it('normalizes thresholds', () => {
    expect(normalizeThresholds([0, 0, 0])).toEqual([1, 2, 3]);
    expect(normalizeThresholds([255, 255, 255])).toEqual([253, 254, 255]);
    expect(normalizeThresholds([100, 90])).toEqual([90, 100]);
  });

  it('keeps flat bright and dark photos off the all-black band', () => {
    const bright = run(solidImage(100, 100, [200, 200, 200, 255]), 4, null);
    expect(new Set(bright.labels.data)).toEqual(new Set([3]));
    const dark = run(solidImage(100, 100, [64, 64, 64, 255]), 4, null);
    expect(dark.labels.data.some((v) => v !== 0)).toBe(true);
  });

  it('survives a dominant background value', () => {
    const w = 500;
    const h = 100;
    const img = makeImage(w, h, (x) => {
      const v = x < 400 ? 250 : Math.round(((x - 400) / 99) * 200);
      return [v, v, v, 255];
    });
    const { labels } = run(img, 4, null);
    const dark = new Set<number>();
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const l = labels.data[y * w + x];
        if (x < 390) expect(l).toBe(3);
        else if (x >= 410) dark.add(l);
      }
    }
    for (const l of [0, 1, 2]) expect(dark.has(l)).toBe(true);
  });

  it('keeps a dominant near-white background in the lightest band', () => {
    const w = 500;
    const h = 50;
    for (const [shades, bgPct, want] of [
      [2, 60, 1],
      [2, 90, 1],
      [3, 60, 2],
      [4, 60, 3],
    ] as const) {
      const edge = (w * bgPct) / 100;
      const img = makeImage(w, h, (x) => {
        const v = x < w - edge ? Math.round((x / (w - edge - 1)) * 200) : 250;
        return [v, v, v, 255];
      });
      const { labels } = run(img, shades, null);
      for (let y = 0; y < h; y++) {
        for (let x = w - edge + 10; x < w; x++) expect(labels.data[y * w + x]).toBe(want);
      }
    }
  });

  it('gives each tone cluster its own band, whatever its size', () => {
    // 60 % bright background, 30 % mid gray subject, 10 % dark detail (small noise in each).
    const w = 500;
    const h = 40;
    const tone = (x: number) => (x < 300 ? 230 : x < 450 ? 140 : 40);
    const img = makeImage(w, h, (x, y) => {
      const v = tone(x) + ((x * 7 + y * 13) % 11) - 5;
      return [v, v, v, 255];
    });
    const { labels } = run(img, 3, null);
    const bandOf = (x0: number, x1: number) => {
      const seen = new Set<number>();
      for (let y = 0; y < h; y++) for (let x = x0; x < x1; x++) seen.add(labels.data[y * w + x]);
      return [...seen];
    };
    // Equal-count quantiles would cut the 60 % background in two.
    expect(bandOf(5, 295)).toEqual([2]);
    expect(bandOf(305, 445)).toEqual([1]);
    expect(bandOf(455, 500)).toEqual([0]);
  });

  it('keeps a dominant smooth background in one band and splits the subject', () => {
    // Portrait-like: 70 % background in a narrow light range, the rest spread over the darks.
    const w = 1000;
    const h = 20;
    const img = makeImage(w, h, (x) => {
      const v = x < 700 ? 228 + Math.round((x / 699) * 14) : 30 + Math.round(((x - 700) / 299) * 140);
      return [v, v, v, 255];
    });
    const { labels, thresholds } = run(img, 4, null);
    for (let x = 5; x < 695; x++) expect(labels.data[x]).toBe(3);
    const subject = new Set<number>();
    for (let x = 705; x < w; x++) subject.add(labels.data[x]);
    expect([...subject].sort()).toEqual([0, 1, 2]);
    expect(increasing(thresholds)).toBe(true);
  });

  it('reports how the thresholds were chosen', () => {
    expect(run(gradientImage(400, 10), 4, null).method).toBe('otsu');
    expect(run(solidImage(100, 100, [128, 128, 128, 255]), 4, null).method).toBe('even');
    expect(run(gradientImage(400, 10), 3, [200, 50]).method).toBeNull();
  });

  it('flat photos with 2 shades', () => {
    expect(new Set(run(solidImage(50, 50, [200, 200, 200, 255]), 2, null).labels.data)).toEqual(new Set([1]));
    expect(new Set(run(solidImage(50, 50, [64, 64, 64, 255]), 2, null).labels.data)).toEqual(new Set([0]));
  });
});

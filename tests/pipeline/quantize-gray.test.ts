import { beforeAll, describe, expect, it } from 'vitest';
import type { CV } from '../../src/pipeline/cv';
import { prepare } from '../../src/pipeline/prepare';
import { normalizeThresholds, quantizeGray } from '../../src/pipeline/quantize-gray';
import { getCv } from '../helpers/cv';
import { gradientImage, solidImage } from '../helpers/images';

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
});

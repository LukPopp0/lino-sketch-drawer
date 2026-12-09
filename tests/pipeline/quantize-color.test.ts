import { beforeAll, describe, expect, it } from 'vitest';
import type { Mat } from '@techstark/opencv-js';
import type { CV } from '../../src/pipeline/cv';
import { quantizeColor } from '../../src/pipeline/quantize-color';
import { deltaE, hexToRgb, rgbToLab } from '../../src/model/color';
import { getCv } from '../helpers/cv';
import { solidImage, threeAreasImage } from '../helpers/images';

let cv: CV;
beforeAll(async () => {
  cv = await getCv();
}, 60000);

function toRgbMat(img: ImageData): Mat {
  const m = new cv.Mat(img.height, img.width, cv.CV_8UC3);
  const d = m.data;
  for (let i = 0; i < img.width * img.height; i++) {
    d[i * 3] = img.data[i * 4];
    d[i * 3 + 1] = img.data[i * 4 + 1];
    d[i * 3 + 2] = img.data[i * 4 + 2];
  }
  return m;
}

function run(img: ImageData, count: number, swatches: { hex: string; locked: boolean }[] = []) {
  const m = toRgbMat(img);
  try {
    return quantizeColor(cv, m, { count, paperHex: '#ffffff', swatches });
  } finally {
    m.delete();
  }
}

const lab = (hex: string) => rgbToLab(hexToRgb(hex));

describe('quantizeColor', () => {
  const W = 90;
  const H = 30;

  it('finds both inks and labels the areas', () => {
    const { labels, palette } = run(threeAreasImage(W, H), 2);
    expect(palette).toHaveLength(2);
    expect(labels.count).toBe(3);
    for (const ink of ['#b0412e', '#2b3a55']) {
      const idx = palette.findIndex((p) => deltaE(lab(p), lab(ink)) < 3);
      expect(idx).toBeGreaterThanOrEqual(0);
      const x = ink === '#b0412e' ? 45 : 75;
      expect(labels.data[15 * W + x]).toBe(idx + 1);
    }
    expect(labels.data[15 * W + 5]).toBe(0);
  });

  it('orders automatic inks light to dark (lightest printed first)', () => {
    const { palette } = run(threeAreasImage(W, H), 2);
    expect(deltaE(lab(palette[0]), lab('#b0412e'))).toBeLessThan(3);
    expect(deltaE(lab(palette[1]), lab('#2b3a55'))).toBeLessThan(3);
    expect(lab(palette[0])[0]).toBeGreaterThan(lab(palette[1])[0]);
  });

  it('keeps locked swatches', () => {
    const { palette } = run(threeAreasImage(W, H), 2, [{ hex: '#00ff00', locked: true }]);
    expect(palette[0]).toBe('#00ff00');
    expect(palette).toHaveLength(2);
  });

  it('does not throw when K exceeds the distinct colors', () => {
    const { palette, empty } = run(solidImage(40, 40, [200, 30, 30, 255]), 4);
    expect(palette).toHaveLength(4);
    expect(empty.filter(Boolean).length).toBeGreaterThanOrEqual(2);
  });

  it('locking one ink does not erase the other', () => {
    const { labels, palette, empty } = run(threeAreasImage(W, H), 2, [{ hex: '#b0412e', locked: true }]);
    expect(palette[0]).toBe('#b0412e');
    expect(deltaE(lab(palette[1]), lab('#2b3a55'))).toBeLessThan(3);
    expect(labels.data[15 * W + 45]).toBe(1);
    expect(labels.data[15 * W + 75]).toBe(2);
    expect(empty).toEqual([false, false]);
  });

  it('a locked color far from both inks takes the nearest auto center out of the pool', () => {
    // Pure red is nearest to the red-brown ink, so the free slot gets navy.
    const { palette } = run(threeAreasImage(W, H), 2, [{ hex: '#ff0000', locked: true }]);
    expect(palette[0]).toBe('#ff0000');
    expect(deltaE(lab(palette[1]), lab('#2b3a55'))).toBeLessThan(3);
  });

  it('does not throw on tiny images with more colors than pixels', () => {
    for (const w of [1, 2]) {
      const { palette, labels } = run(solidImage(w, 1, [10, 20, 30, 255]), 3);
      expect(palette).toHaveLength(3);
      expect(labels.data).toHaveLength(w);
    }
  });

  it('is deterministic', () => {
    const a = run(threeAreasImage(W, H), 2);
    const b = run(threeAreasImage(W, H), 2);
    expect(Array.from(a.labels.data)).toEqual(Array.from(b.labels.data));
    expect(a.palette).toEqual(b.palette);
  });

  it('assigns 2400x1600 in under 4 s', () => {
    const m = toRgbMat(threeAreasImage(2400, 1600));
    try {
      const t = performance.now();
      quantizeColor(cv, m, { count: 3, paperHex: '#ffffff', swatches: [] });
      expect(performance.now() - t).toBeLessThan(4000);
    } finally {
      m.delete();
    }
  });
});

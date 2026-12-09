import { beforeAll, describe, expect, it } from 'vitest';
import type { CV } from '../../src/pipeline/cv';
import { prepare, smoothingParams } from '../../src/pipeline/prepare';
import { getCv } from '../helpers/cv';
import { makeImage, shapesImage, solidImage } from '../helpers/images';

const base = { detail: 50, brightness: 0, contrast: 0, gamma: 1, clahe: false };
let cv: CV;
beforeAll(async () => {
  cv = await getCv();
});

describe('prepare', () => {
  it('scales a large photo to 10 px/mm', () => {
    const r = prepare(cv, solidImage(6000, 4000, [100, 100, 100, 255]), { ...base, printWidthMm: 150 });
    try {
      expect(r.rgb.cols).toBe(1500);
      expect(r.rgb.rows).toBe(1000);
      expect(r.rgb.channels()).toBe(3);
      expect(r.pxPerMm).toBe(10);
      expect(r.widthMm).toBe(150);
      expect(r.heightMm).toBe(100);
    } finally {
      r.rgb.delete();
    }
  });

  it('caps the long side at 2400 px', () => {
    const r = prepare(cv, solidImage(6000, 4000, [100, 100, 100, 255]), { ...base, printWidthMm: 400 });
    try {
      expect(r.rgb.cols).toBe(2400);
      expect(r.pxPerMm).toBe(6);
    } finally {
      r.rgb.delete();
    }
  });

  it('composites transparency over white', () => {
    const r = prepare(cv, solidImage(50, 50, [0, 0, 0, 0]), { ...base, printWidthMm: 5 });
    try {
      expect(Math.min(...r.rgb.data)).toBeGreaterThanOrEqual(250);
    } finally {
      r.rgb.delete();
    }
  });

  it('runs every adjustment and low-detail path', () => {
    const r = prepare(cv, shapesImage(100, 80), {
      printWidthMm: 10,
      detail: 10,
      brightness: 20,
      contrast: 20,
      gamma: 1.5,
      clahe: true,
    });
    try {
      expect(r.rgb.cols).toBe(100);
      expect(r.rgb.rows).toBe(80);
      expect(r.rgb.type()).toBe(cv.CV_8UC3);
    } finally {
      r.rgb.delete();
    }
  });

  /** 300 x 200 px mid gray with sparse 3 x 3 px specks (one every 10 px) left, a big dark square right. */
  const specksAndSquare = () =>
    makeImage(300, 200, (x, y) => {
      if (x >= 180 && x < 280 && y >= 50 && y < 150) return [30, 30, 30, 255];
      const speck = x < 150 && x % 10 < 3 && y % 10 < 3;
      return speck ? [230, 230, 230, 255] : [120, 120, 120, 255];
    });

  const at = (r: { rgb: { data: Uint8Array; cols: number } }, x: number, y: number) =>
    r.rgb.data[(y * r.rgb.cols + x) * 3];

  it('removes texture finer than the minimum line, keeps large shapes sharp', () => {
    // 10 px/mm: specks of 0.3 mm are below the 0.8 mm minimum line and cannot be carved.
    const r = prepare(cv, specksAndSquare(), { ...base, printWidthMm: 30, minLineMm: 0.8 });
    try {
      let maxDev = 0;
      for (let y = 10; y < 190; y++) for (let x = 10; x < 140; x++) maxDev = Math.max(maxDev, Math.abs(at(r, x, y) - 120));
      expect(maxDev).toBeLessThan(25);
      // The square keeps its edge: 2 px inside stays dark, 2 px outside stays mid gray.
      expect(at(r, 182, 100)).toBeLessThan(45);
      expect(at(r, 177, 100)).toBeGreaterThan(100);
    } finally {
      r.rgb.delete();
    }
  });

  it('keeps fine texture at full detail', () => {
    const r = prepare(cv, specksAndSquare(), { ...base, printWidthMm: 30, minLineMm: 0.8, detail: 100 });
    try {
      expect(at(r, 21, 21)).toBeGreaterThan(160);
    } finally {
      r.rgb.delete();
    }
  });

  const flatValue = (v: number, over: Partial<typeof base>) => {
    const r = prepare(cv, solidImage(20, 20, [v, v, v, 255]), { ...base, printWidthMm: 2, ...over });
    try {
      return r.rgb.data[0];
    } finally {
      r.rgb.delete();
    }
  };

  it('contrast pivots on mid gray', () => {
    expect(Math.abs(flatValue(128, { contrast: 50 }) - 128)).toBeLessThanOrEqual(2);
    expect(flatValue(200, { contrast: 50 })).toBeGreaterThan(200);
  });

  it('brightness brightens', () => {
    expect(flatValue(100, { brightness: 50 })).toBeGreaterThan(100);
  });

  it('gamma moves mid gray in opposite directions', () => {
    const up = flatValue(128, { gamma: 2 }) - 128;
    const down = flatValue(128, { gamma: 0.5 }) - 128;
    expect(up * down).toBeLessThan(0);
  });
});

describe('smoothingParams', () => {
  it('keeps the 10 px/mm values', () => {
    expect(smoothingParams(50, 10)).toEqual({ diameter: 8, sigmaColor: 60, sigmaSpace: 60, passes: 1, lowDetailMedian: 1 });
    expect(smoothingParams(0, 10)).toEqual({ diameter: 13, sigmaColor: 110, sigmaSpace: 110, passes: 3, lowDetailMedian: 5 });
    expect(smoothingParams(100, 10)).toEqual({ diameter: 3, sigmaColor: 10, sigmaSpace: 10, passes: 1, lowDetailMedian: 1 });
  });

  it('sizes the spatial part in mm, not px', () => {
    const half = smoothingParams(0, 5);
    expect(half.diameter).toBe(7); // 13 px at 10 px/mm = 1.3 mm
    expect(half.sigmaSpace).toBeCloseTo(55, 6);
    expect(half.sigmaColor).toBe(110); // gray levels do not scale
    expect(half.lowDetailMedian).toBe(3); // 0.5 mm
    const fine = smoothingParams(0, 20);
    expect(fine.diameter).toBe(26);
    expect(fine.lowDetailMedian).toBe(11);
  });

  it('never goes below a 3 px filter', () => {
    expect(smoothingParams(100, 2.4).diameter).toBe(3);
    expect(smoothingParams(0, 2.4).lowDetailMedian).toBe(1);
  });
});

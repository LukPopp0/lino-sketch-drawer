import { beforeAll, describe, expect, it } from 'vitest';
import type { CV } from '../../src/pipeline/cv';
import { prepare } from '../../src/pipeline/prepare';
import { getCv } from '../helpers/cv';
import { shapesImage, solidImage } from '../helpers/images';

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

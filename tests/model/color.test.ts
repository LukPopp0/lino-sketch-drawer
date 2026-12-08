import { describe, expect, it } from 'vitest';
import { deltaE, hexToRgb, labToRgb, rgbToHex, rgbToLab } from '../../src/model/color';

describe('color', () => {
  it('rgbToLab white and black', () => {
    const w = rgbToLab([255, 255, 255]);
    expect(w[0]).toBeCloseTo(100, 0);
    expect(Math.abs(w[1])).toBeLessThan(0.5);
    expect(Math.abs(w[2])).toBeLessThan(0.5);
    const b = rgbToLab([0, 0, 0]);
    expect(Math.abs(b[0])).toBeLessThan(0.5);
    expect(Math.abs(b[1])).toBeLessThan(0.5);
    expect(Math.abs(b[2])).toBeLessThan(0.5);
  });
  it('hex conversions', () => {
    expect(hexToRgb('#b0412e')).toEqual([176, 65, 46]);
    for (const x of ['#b0412e', '#000000', '#ffffff', '#0a0b0c']) expect(rgbToHex(hexToRgb(x))).toBe(x);
  });
  it('hexToRgb rejects invalid input', () => {
    expect(() => hexToRgb('#abc')).toThrow('Invalid hex color: #abc');
    expect(() => hexToRgb('b0412e')).toThrow();
  });
  it('labToRgb round-trips rgbToLab and clamps out-of-gamut values', () => {
    for (const x of ['#b0412e', '#000000', '#ffffff', '#2b3a55', '#00ff00']) {
      expect(rgbToHex(labToRgb(rgbToLab(hexToRgb(x))))).toBe(x);
    }
    for (const v of labToRgb([50, 200, -200])) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(255);
    }
  });
  it('deltaE', () => {
    expect(deltaE([50, 0, 0], [50, 3, 4])).toBe(5);
    expect(deltaE(rgbToLab([10, 20, 30]), rgbToLab([10, 20, 30]))).toBe(0);
  });
});

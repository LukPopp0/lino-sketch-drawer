import { describe, expect, it } from 'vitest';
import type { ShadeSetting } from '../../src/model/settings';
import {
  crossDarkness,
  effectiveDarkness,
  hatchForDarkness,
  indistinguishableShades,
  parallelDarkness,
  shadeTargetDarkness,
} from '../../src/hatch/tone';

const par = (widthMm: number, spacingMm: number): ShadeSetting => ({
  style: 'parallel',
  widthMm,
  spacingMm,
  auto: true,
});
const cro = (widthMm: number, spacingMm: number): ShadeSetting => ({
  style: 'cross',
  widthMm,
  spacingMm,
  auto: true,
});

describe('darkness formulas', () => {
  it('parallelDarkness is w/s', () => {
    expect(parallelDarkness(0.8, 3.2)).toBeCloseTo(0.25, 6);
  });
  it('crossDarkness is 1-(1-w/s)^2', () => {
    expect(crossDarkness(0.8, 1.6)).toBeCloseTo(0.75, 6);
  });
  it('effectiveDarkness picks the formula by style and clamps to [0,1]', () => {
    expect(effectiveDarkness(par(0.8, 3.2))).toBeCloseTo(0.25, 6);
    expect(effectiveDarkness(cro(0.8, 1.6))).toBeCloseTo(0.75, 6);
    expect(effectiveDarkness(par(3, 2))).toBe(1);
  });
  it('clamps cross darkness to 1 when width >= spacing', () => {
    expect(effectiveDarkness(cro(1.2, 0.8))).toBeCloseTo(1, 6);
    expect(effectiveDarkness(cro(2, 0.8))).toBeCloseTo(1, 6);
  });
});

describe('shadeTargetDarkness', () => {
  it('spans 1 (index 0) down to 0 (last index)', () => {
    expect(shadeTargetDarkness(0, 4)).toBeCloseTo(1, 6);
    expect(shadeTargetDarkness(3, 4)).toBeCloseTo(0, 6);
    expect(shadeTargetDarkness(1, 4)).toBeCloseTo(2 / 3, 6);
  });
});

describe('hatchForDarkness', () => {
  it('uses parallel hatching at or below 0.5', () => {
    const h = hatchForDarkness(0.25, 0.8, 0.8);
    expect(h.style).toBe('parallel');
    expect(h.widthMm).toBeCloseTo(0.8, 6);
    expect(h.spacingMm).toBeCloseTo(3.2, 6);
  });
  it('uses cross hatching above 0.5', () => {
    const h = hatchForDarkness(0.75, 0.8, 0.8);
    expect(h.style).toBe('cross');
    expect(h.widthMm).toBeCloseTo(0.8, 6);
    expect(h.spacingMm).toBeCloseTo(1.6, 6);
  });
  it('clamps the gap to minGapMm between lines', () => {
    const h = hatchForDarkness(0.9, 0.8, 0.8);
    expect(h.style).toBe('cross');
    expect(h.spacingMm).toBeCloseTo(1.6, 6);
  });
  it('returns finite spacing for d=0 and d=1.5', () => {
    const low = hatchForDarkness(0, 0.8, 0.8);
    const high = hatchForDarkness(1.5, 0.8, 0.8);
    expect(Number.isFinite(low.spacingMm)).toBe(true);
    expect(Number.isFinite(high.spacingMm)).toBe(true);
    expect(low.spacingMm).toBeGreaterThanOrEqual(low.widthMm + 0.8);
    expect(high.spacingMm).toBeGreaterThanOrEqual(high.widthMm + 0.8);
  });
});

describe('indistinguishableShades', () => {
  it('flags an adjacent pair whose darkness differs by less than 0.08', () => {
    // effective darkness 0.50 and 0.55
    const settings = [par(1, 2), par(1.1, 2)];
    expect(indistinguishableShades(settings)).toEqual([0]);
  });
  it('does not flag a pair that differs widely', () => {
    // effective darkness 0.25 and 0.75
    const settings = [par(0.8, 3.2), cro(0.8, 1.6)];
    expect(indistinguishableShades(settings)).toEqual([]);
  });
  it('does not flag a width-over-spacing cross next to a fine parallel', () => {
    // effective darkness 1 and 0.01
    const settings = [cro(2, 0.8), par(0.8, 80)];
    expect(indistinguishableShades(settings)).toEqual([]);
  });
});

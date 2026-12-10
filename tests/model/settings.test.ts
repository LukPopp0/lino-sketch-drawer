import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, clampSettings } from '../../src/model/settings';

describe('clampSettings', () => {
  it('returns defaults for empty object, as a fresh object', () => {
    const s = clampSettings({});
    expect(s).toEqual(DEFAULT_SETTINGS);
    expect(s).not.toBe(DEFAULT_SETTINGS);
    expect(s.bw).not.toBe(DEFAULT_SETTINGS.bw);
  });
  it('never throws on garbage', () => {
    for (const g of ['garbage', null, undefined, 5, [], { bw: 3, color: 'x' }]) {
      expect(clampSettings(g)).toEqual(DEFAULT_SETTINGS);
    }
  });
  it('clamps ranges', () => {
    expect(clampSettings({ bw: { shades: 12 } }).bw.shades).toBe(8);
    expect(clampSettings({ color: { count: 1 } }).color.count).toBe(2);
    expect(clampSettings({ detail: 500 }).detail).toBe(100);
    expect(clampSettings({ gamma: 0 }).gamma).toBe(0.3);
    expect(clampSettings({ bw: { shades: 3.6 } }).bw.shades).toBe(4);
  });
  it('falls back on wrong types and enums', () => {
    const s = clampSettings({ detail: 'x', mode: 'foo', bw: { crossAngleDeg: 45 }, color: { layerExport: 'x' } });
    expect(s).toEqual(DEFAULT_SETTINGS);
    expect(clampSettings({ mode: 'color' }).mode).toBe('color');
    expect(clampSettings({ bw: { crossAngleDeg: 60 } }).bw.crossAngleDeg).toBe(60);
  });

  it('keeps colour regions on unless switched off (old saved settings have no flag)', () => {
    expect(DEFAULT_SETTINGS.bw.regions).toBe(true);
    expect(clampSettings({ bw: {} }).bw.regions).toBe(true);
    expect(clampSettings({ bw: { regions: 'no' } }).bw.regions).toBe(true);
    expect(clampSettings({ bw: { regions: false } }).bw.regions).toBe(false);
  });
  it('resizes shadeSettings, swatches and order', () => {
    const s = clampSettings({ bw: { shades: 6 }, color: { count: 5 } });
    expect(s.bw.shadeSettings.length).toBe(6);
    expect(s.color.swatches.length).toBe(5);
    expect(s.color.order).toEqual([0, 1, 2, 3, 4]);
    const t = clampSettings({
      bw: { shades: 2, shadeSettings: [{ style: 'cross', spacingMm: 3, widthMm: 1, auto: false }, {}, {}] },
    });
    expect(t.bw.shadeSettings.length).toBe(2);
    expect(t.bw.shadeSettings[0].style).toBe('cross');
  });
  it('validates hex, thresholds and order', () => {
    expect(clampSettings({ color: { paperHex: '#ABCDEF' } }).color.paperHex).toBe('#abcdef');
    expect(clampSettings({ color: { paperHex: 'red' } }).color.paperHex).toBe('#ffffff');
    expect(clampSettings({ bw: { thresholds: [10, 20, 30] } }).bw.thresholds).toEqual([10, 20, 30]);
    expect(clampSettings({ bw: { thresholds: [10, 20] } }).bw.thresholds).toBeNull();
    expect(clampSettings({ bw: { thresholds: [10, 20, 'x'] } }).bw.thresholds).toBeNull();
    expect(clampSettings({ color: { order: [2, 0, 1] } }).color.order).toEqual([2, 0, 1]);
    expect(clampSettings({ color: { order: [0, 0, 1] } }).color.order).toEqual([0, 1, 2]);
    expect(clampSettings({ color: { count: 2, order: [2, 0, 1] } }).color.order).toEqual([0, 1]);
  });
  it('sorts thresholds and rejects duplicates', () => {
    expect(clampSettings({ bw: { thresholds: [200, 10, 100] } }).bw.thresholds).toEqual([10, 100, 200]);
    expect(clampSettings({ bw: { thresholds: [200, 10, 10] } }).bw.thresholds).toBeNull();
  });
  it('caps shade width at spacing', () => {
    const s = clampSettings({ bw: { shadeSettings: [{ spacingMm: 0.5, widthMm: 5 }] } });
    expect(s.bw.shadeSettings[0].spacingMm).toBe(0.5);
    expect(s.bw.shadeSettings[0].widthMm).toBe(0.5);
  });
  it('defaults cannot be mutated', () => {
    expect(Object.isFrozen(DEFAULT_SETTINGS)).toBe(true);
    expect(Object.isFrozen(DEFAULT_SETTINGS.bw.shadeSettings[0])).toBe(true);
  });
});

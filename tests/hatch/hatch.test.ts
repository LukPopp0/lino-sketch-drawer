import { describe, expect, it } from 'vitest';
import type { Mask } from '../../src/model/mask';
import { crossHatch, hatchMask, type Segment } from '../../src/hatch/hatch';

function makeMask(w: number, h: number, inside: (x: number, y: number) => boolean): Mask {
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = inside(x, y) ? 1 : 0;
  return { width: w, height: h, data };
}

const full = (w: number, h: number) => makeMask(w, h, () => true);
const len = (s: Segment) => Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]);

function offsets(segs: Segment[], angleDeg: number, spacing: number): Set<number> {
  const a = (angleDeg * Math.PI) / 180;
  const nx = -Math.sin(a);
  const ny = Math.cos(a);
  return new Set(segs.map((s) => Math.round((s[0][0] * nx + s[0][1] * ny) / spacing)));
}

describe('hatchMask', () => {
  it('returns nothing for an empty mask', () => {
    const m = makeMask(50, 50, () => false);
    expect(hatchMask(m, { angleDeg: 45, spacingPx: 5, minLenPx: 1 })).toEqual([]);
  });

  it('draws horizontal lines on a full mask at angle 0', () => {
    const segs = hatchMask(full(100, 100), { angleDeg: 0, spacingPx: 10, minLenPx: 1 });
    expect(segs).toHaveLength(10);
    const ys = segs.map((s) => s[0][1]).sort((a, b) => a - b);
    ys.forEach((y, i) => expect(y).toBeCloseTo(i * 10, 6));
    for (const s of segs) expect(len(s)).toBeGreaterThanOrEqual(99 - 1e-6);
  });

  it('draws vertical lines at angle 90', () => {
    const segs = hatchMask(full(100, 100), { angleDeg: 90, spacingPx: 10, minLenPx: 1 });
    expect(segs.length).toBeGreaterThan(0);
    for (const s of segs) expect(s[0][0]).toBeCloseTo(s[1][0], 6);
  });

  it('aligns lines of neighboring regions on a global grid', () => {
    const left = makeMask(100, 100, (x) => x < 50);
    const right = makeMask(100, 100, (x) => x >= 50);
    const o = { angleDeg: 45, spacingPx: 7, minLenPx: 1 };
    const l = offsets(hatchMask(left, o), 45, 7);
    const r = offsets(hatchMask(right, o), 45, 7);
    const f = offsets(hatchMask(full(100, 100), o), 45, 7);
    expect(new Set([...l, ...r])).toEqual(f);
  });

  it('places every line exactly on the global grid', () => {
    const a = (45 * Math.PI) / 180;
    const segs = hatchMask(full(100, 100), { angleDeg: 45, spacingPx: 7, minLenPx: 1 });
    expect(segs.length).toBeGreaterThan(0);
    for (const s of segs) {
      const off = (s[0][0] * -Math.sin(a) + s[0][1] * Math.cos(a)) / 7;
      expect(Math.abs(off - Math.round(off))).toBeLessThan(1e-6);
    }
  });

  it('clips a line to the inside square', () => {
    const m = makeMask(100, 100, (x, y) => x >= 20 && x < 30 && y >= 20 && y < 30);
    const segs = hatchMask(m, { angleDeg: 0, spacingPx: 10, minLenPx: 1 });
    expect(segs).toHaveLength(1);
    const [p0, p1] = segs[0];
    expect(p0[1]).toBeCloseTo(20, 6);
    expect(p1[1]).toBeCloseTo(20, 6);
    // samples are rounded to pixels, so 19.5 and 29.0 are the first and last inside samples
    expect(Math.abs(p0[0] - 20)).toBeLessThanOrEqual(0.5);
    expect(p1[0]).toBeCloseTo(29, 6);
  });

  it('drops runs shorter than minLenPx', () => {
    const m = makeMask(50, 50, (x, y) => x >= 20 && x < 23 && y >= 20 && y < 23);
    expect(hatchMask(m, { angleDeg: 0, spacingPx: 1, minLenPx: 5 })).toEqual([]);
  });

  it('is fast on a large full mask', () => {
    const m = full(2400, 1600);
    const t0 = performance.now();
    hatchMask(m, { angleDeg: 45, spacingPx: 16, minLenPx: 1 });
    expect(performance.now() - t0).toBeLessThan(300);
  });
});

describe('crossHatch', () => {
  it('adds a second set at angle + crossAngle', () => {
    const segs = crossHatch(full(100, 100), {
      angleDeg: 0,
      spacingPx: 10,
      minLenPx: 1,
      crossAngleDeg: 90,
    });
    expect(segs).toHaveLength(20);
  });

  it('uses only the base and cross directions for crossAngleDeg 60', () => {
    const segs = crossHatch(full(100, 100), {
      angleDeg: 0,
      spacingPx: 10,
      minLenPx: 1,
      crossAngleDeg: 60,
    });
    expect(segs.length).toBeGreaterThan(0);
    for (const s of segs) {
      const deg = (Math.atan2(s[1][1] - s[0][1], s[1][0] - s[0][0]) * 180) / Math.PI;
      const d = Math.abs(deg - 60) < 1e-6 ? 60 : 0;
      expect(deg).toBeCloseTo(d, 6);
    }
  });
});

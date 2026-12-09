import { describe, expect, it } from 'vitest';
import { FIT_VIEW, placement, zoomAt, type Frame } from '../../src/ui/view';

const frame: Frame = { width: 800, height: 600, sheetW: 150, sheetH: 100, fitScale: 4 };

describe('placement', () => {
  it('centers the sheet when fitted', () => {
    const p = placement(FIT_VIEW, frame);
    expect(p.scale).toBe(4);
    expect(p.x).toBe((800 - 600) / 2);
    expect(p.y).toBe((600 - 400) / 2);
  });
});

describe('zoomAt', () => {
  it('keeps the point under the cursor in place', () => {
    const before = placement(FIT_VIEW, frame);
    const mx = 250;
    const my = 180;
    const world = [(mx - before.x) / before.scale, (my - before.y) / before.scale];
    const v = zoomAt(FIT_VIEW, frame, 2, mx, my);
    const after = placement(v, frame);
    expect(v.zoom).toBe(2);
    expect(world[0] * after.scale + after.x).toBeCloseTo(mx, 9);
    expect(world[1] * after.scale + after.y).toBeCloseTo(my, 9);
  });

  it('zooming at the center of a fitted view needs no pan', () => {
    const v = zoomAt(FIT_VIEW, frame, 1.25, 400, 300);
    expect(v.panX).toBeCloseTo(0, 9);
    expect(v.panY).toBeCloseTo(0, 9);
  });

  it('clamps the zoom and still keeps the cursor point fixed', () => {
    const start = { zoom: 30, panX: 10, panY: -5 };
    const b = placement(start, frame);
    const v = zoomAt(start, frame, 100, 100, 120);
    const a = placement(v, frame);
    expect(v.zoom).toBe(40);
    expect(((100 - b.x) / b.scale) * a.scale + a.x).toBeCloseTo(100, 9);
    expect(((120 - b.y) / b.scale) * a.scale + a.y).toBeCloseTo(120, 9);
    expect(zoomAt(FIT_VIEW, frame, 0.001, 0, 0).zoom).toBe(0.25);
  });
});

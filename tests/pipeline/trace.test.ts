import { describe, expect, it } from 'vitest';
import { getCv } from '../helpers/cv';
import { colorLayerMasks, segmentsToStrokes, traceFills, traceOutlines } from '../../src/pipeline/trace';
import type { Pt } from '../../src/model/vector';
import { maskArea, type LabelMap, type Mask } from '../../src/model/mask';

function squareMask(): Mask {
  const w = 100;
  const data = new Uint8Array(w * w);
  for (let y = 20; y < 80; y++) for (let x = 20; x < 80; x++) data[y * w + x] = 1;
  for (let y = 40; y < 60; y++) for (let x = 40; x < 60; x++) data[y * w + x] = 0;
  return { width: w, height: w, data };
}

// 30x10, three vertical bands: ink0 (label 1) 5 cols, ink1 (label 2) 10 cols, ink2 (label 3) 15 cols
function threeInkLabels(): LabelMap {
  const w = 30;
  const h = 10;
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) data[y * w + x] = x < 5 ? 1 : x < 15 ? 2 : 3;
  return { width: w, height: h, data, count: 4 };
}

function bbox(ring: Pt[]) {
  const xs = ring.map((p) => p[0]);
  const ys = ring.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

function fillRect(m: Mask, x0: number, y0: number, x1: number, y1: number, v: number) {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m.data[y * m.width + x] = v;
}

describe('traceFills', () => {
  it('returns one shape with outer ring and hole in mm', async () => {
    const cv = await getCv();
    const shapes = traceFills(cv, squareMask(), 10, 0.5);
    expect(shapes).toHaveLength(1);
    expect(shapes[0].rings).toHaveLength(2);
    const o = bbox(shapes[0].rings[0]);
    expect(Math.abs(o.x1 - o.x0 - 6)).toBeLessThan(0.2);
    expect(Math.abs(o.y1 - o.y0 - 6)).toBeLessThan(0.2);
  });

  it('attaches holes to the right outer ring and makes islands their own shapes', async () => {
    const cv = await getCv();
    const m: Mask = { width: 100, height: 100, data: new Uint8Array(10000) };
    fillRect(m, 10, 10, 60, 60, 1); // outer A (5 mm)
    fillRect(m, 20, 20, 40, 40, 0); // hole in A (about 2 mm)
    fillRect(m, 27, 27, 33, 33, 1); // island inside the hole
    fillRect(m, 70, 10, 90, 30, 1); // outer B, no hole
    const shapes = traceFills(cv, m, 10, 0.5);
    expect(shapes.map((s) => s.rings.length).sort()).toEqual([1, 1, 2]);
    const withHole = shapes.find((s) => s.rings.length === 2)!;
    const outer = bbox(withHole.rings[0]);
    expect(outer.x0).toBeCloseTo(1, 0);
    expect(outer.x1 - outer.x0).toBeCloseTo(4.9, 0);
    const hole = bbox(withHole.rings[1]);
    expect(Math.abs(hole.x1 - hole.x0 - 2)).toBeLessThan(0.2);
    expect(Math.abs(hole.y1 - hole.y0 - 2)).toBeLessThan(0.2);
    expect(hole.x0).toBeGreaterThan(outer.x0);
    expect(hole.x1).toBeLessThan(outer.x1);
    expect(hole.y0).toBeGreaterThan(outer.y0);
    expect(hole.y1).toBeLessThan(outer.y1);
    const singles = shapes.filter((s) => s.rings.length === 1).map((s) => bbox(s.rings[0]));
    const widths = singles.map((b) => Math.round((b.x1 - b.x0) * 10) / 10).sort((a, b) => a - b);
    expect(widths[0]).toBeCloseTo(0.5, 0); // island
    expect(widths[1]).toBeCloseTo(1.9, 0); // outer B
  });
});

describe('traceOutlines', () => {
  /** w x h label map from a function of (x, y). */
  function labelsOf(w: number, h: number, count: number, f: (x: number, y: number) => number): LabelMap {
    const data = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = f(x, y);
    return { width: w, height: h, data, count };
  }
  const only = (l: number) => (k: number) => k === l;

  it('outlines an owner region where it meets a lighter label, in mm', async () => {
    const cv = await getCv();
    // Left half label 1 (hatched), right half label 2 (white).
    const lines = traceOutlines(cv, labelsOf(20, 10, 3, (x) => (x < 10 ? 1 : 2)), only(1), 10, 0.4, 0.5);
    // Label 1 touches the top, left and bottom edges: only its right side is a real border.
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ kind: 'stroke', closed: false, widthMm: 0.4 });
    const b = bbox(lines[0].points);
    expect(b.x0).toBeCloseTo(0.9, 5);
    expect(b.x1).toBeCloseTo(0.9, 5);
  });

  it('draws nothing where the owner meets a darker label', async () => {
    const cv = await getCv();
    // Label 0 (solid black) left, label 1 right: the black fill already has a crisp edge.
    expect(traceOutlines(cv, labelsOf(20, 10, 3, (x) => (x < 10 ? 0 : 1)), only(1), 10, 0.4, 0.5)).toHaveLength(0);
  });

  it('draws each border between two owner labels once', async () => {
    const cv = await getCv();
    // Bands of labels 1 | 2 | 3 (3 = white); 1 and 2 are owners.
    const labels = labelsOf(30, 10, 4, (x) => (x < 10 ? 1 : x < 20 ? 2 : 3));
    const lines = traceOutlines(cv, labels, (k) => k === 1 || k === 2, 10, 0.4, 0.5);
    expect(lines).toHaveLength(2);
    const xs = lines.map((l) => bbox(l.points).x0).sort();
    expect(xs[0]).toBeCloseTo(0.9, 5);
    expect(xs[1]).toBeCloseTo(1.9, 5);
  });

  it('keeps a region away from the border closed', async () => {
    const cv = await getCv();
    const labels = labelsOf(20, 10, 3, (x, y) => (y >= 3 && y < 7 && x >= 5 && x < 15 ? 1 : 2));
    const lines = traceOutlines(cv, labels, only(1), 10, 0.4, 0.5);
    expect(lines).toHaveLength(1);
    expect(lines[0].closed).toBe(true);
  });

  it('leaves regions below the minimum area unoutlined', async () => {
    const cv = await getCv();
    // A 10 x 4 px region (contour area 9 x 3 = 27 px).
    const labels = labelsOf(20, 10, 3, (x, y) => (y >= 3 && y < 7 && x >= 5 && x < 15 ? 1 : 2));
    expect(traceOutlines(cv, labels, only(1), 10, 0.4, 0.5, 20)).toHaveLength(1);
    expect(traceOutlines(cv, labels, only(1), 10, 0.4, 0.5, 40)).toHaveLength(0);
  });

  it('draws no frame line where a region touches the image border', async () => {
    const cv = await getCv();
    // Label 1 fills x 0..5, y 2..7 of a 20x10 image: it touches the left edge only.
    const labels = labelsOf(20, 10, 3, (x, y) => (y >= 2 && y < 8 && x < 6 ? 1 : 2));
    const lines = traceOutlines(cv, labels, only(1), 10, 0.4, 0.5);
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.closed).toBe(false);
      for (let i = 0; i + 1 < line.points.length; i++) {
        const [a, b] = [line.points[i], line.points[i + 1]];
        expect(a[0] < 0.05 && b[0] < 0.05).toBe(false); // no pair along x = 0
      }
    }
    // The inner border (top, right, bottom) is still outlined.
    const b = bbox(lines.flatMap((l) => l.points));
    expect(b.x1).toBeCloseTo(0.5, 5);
    expect(b.y0).toBeCloseTo(0.2, 5);
    expect(b.y1).toBeCloseTo(0.7, 5);
  });
});

describe('colorLayerMasks', () => {
  it('reduction masks accumulate later inks', () => {
    const m = colorLayerMasks(threeInkLabels(), [0, 1, 2], 'reduction');
    expect(m.map(maskArea)).toEqual([300, 250, 150]);
  });
  it('separate masks hold one ink each', () => {
    const m = colorLayerMasks(threeInkLabels(), [0, 1, 2], 'separate');
    expect(m.map(maskArea)).toEqual([50, 100, 150]);
  });
  it('honours a custom order', () => {
    const m = colorLayerMasks(threeInkLabels(), [2, 0], 'reduction');
    expect(m.map(maskArea)).toEqual([200, 50]);
  });
});

describe('segmentsToStrokes', () => {
  it('converts px segments to open 2-point strokes in mm', () => {
    const s = segmentsToStrokes([[[10, 20], [30, 40]]], 10, 0.5);
    expect(s).toEqual([
      { kind: 'stroke', points: [[1, 2], [3, 4]], widthMm: 0.5, closed: false },
    ]);
  });
});

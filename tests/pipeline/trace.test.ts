import { describe, expect, it } from 'vitest';
import { getCv } from '../helpers/cv';
import { colorLayerMasks, segmentsToStrokes, traceFills, traceOutlines } from '../../src/pipeline/trace';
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

describe('traceFills', () => {
  it('returns one shape with outer ring and hole in mm', async () => {
    const cv = await getCv();
    const shapes = traceFills(cv, squareMask(), 10, 0.5);
    expect(shapes).toHaveLength(1);
    expect(shapes[0].rings).toHaveLength(2);
    const xs = shapes[0].rings[0].map((p) => p[0]);
    const ys = shapes[0].rings[0].map((p) => p[1]);
    expect(Math.abs(Math.max(...xs) - Math.min(...xs) - 6)).toBeLessThan(0.2);
    expect(Math.abs(Math.max(...ys) - Math.min(...ys) - 6)).toBeLessThan(0.2);
  });
});

describe('traceOutlines', () => {
  it('emits closed strokes for every label except the skipped one', async () => {
    const cv = await getCv();
    const lines = traceOutlines(cv, threeInkLabels(), 0, 10, 0.4, 0.5);
    expect(lines).toHaveLength(3);
    expect(lines.every((l) => l.closed && l.widthMm === 0.4)).toBe(true);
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

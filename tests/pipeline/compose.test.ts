import { describe, expect, it } from 'vitest';
import { composeDoc } from '../../src/pipeline/compose';
import type { Layer } from '../../src/model/vector';

const layer = (): Layer => ({
  id: 'a',
  name: 'A',
  colorHex: '#000000',
  empty: false,
  items: [
    { kind: 'stroke', points: [[1, 2], [3, 4]], widthMm: 0.5, closed: false },
    { kind: 'fill', rings: [[[1, 1], [2, 1], [2, 2]]] },
  ],
});

describe('composeDoc', () => {
  it('mirrors x and keeps y, without mutating inputs', () => {
    const input = [layer()];
    const doc = composeDoc({ widthMm: 10, heightMm: 5, layers: input, mirror: true, registration: false });
    const s = doc.layers[0].items[0];
    const f = doc.layers[0].items[1];
    expect(s.kind === 'stroke' && s.points[0]).toEqual([9, 2]);
    expect(f.kind === 'fill' && f.rings[0][0]).toEqual([9, 1]);
    const orig = input[0].items[0];
    expect(orig.kind === 'stroke' && orig.points[0]).toEqual([1, 2]);
    expect(doc.marks).toHaveLength(0);
  });

  it('adds 8 registration strokes centered 6 mm outside the corners', () => {
    const doc = composeDoc({ widthMm: 100, heightMm: 50, layers: [], mirror: false, registration: true });
    expect(doc.marks).toHaveLength(8);
    expect(doc.marks[0].points).toEqual([[-9, -6], [-3, -6]]);
    expect(doc.marks[0].widthMm).toBe(0.3);
    expect(doc.marks[7].points).toEqual([[106, 53], [106, 59]]);
  });

  it('mirrors marks too, keeps height and passes empty through', () => {
    const l = { ...layer(), empty: true };
    const doc = composeDoc({ widthMm: 100, heightMm: 50, layers: [l], mirror: true, registration: true });
    expect(doc.heightMm).toBe(50);
    expect(doc.layers[0].empty).toBe(true);
    expect(doc.marks).toHaveLength(8);
    expect(doc.marks[0].points).toEqual([[109, -6], [103, -6]]);
    expect(doc.marks[7].points).toEqual([[-6, 53], [-6, 59]]);
  });
});

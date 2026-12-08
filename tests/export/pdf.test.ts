import { describe, expect, it } from 'vitest';
import { toPdf } from '../../src/export/pdf';
import type { Layer, SketchDoc, StrokeLine } from '../../src/model/vector';

function layer(id: string, colorHex: string, over: Partial<Layer> = {}): Layer {
  return {
    id,
    name: id,
    colorHex,
    empty: false,
    items: [
      { kind: 'fill', rings: [[[0, 0], [10, 0], [10, 10]], [[2, 2], [4, 2], [4, 4]]] },
      { kind: 'stroke', points: [[1, 1], [20, 5]], widthMm: 0.8, closed: false },
    ],
    ...over,
  };
}

const mark: StrokeLine = { kind: 'stroke', points: [[-9, -6], [-3, -6]], widthMm: 0.3, closed: false };

function text(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('latin1');
}

function box(s: string): number[] {
  return /\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/.exec(s)!.slice(1).map(Number);
}

describe('toPdf', () => {
  it('writes a single page for a b/w doc', () => {
    const bytes = toPdf({ widthMm: 100, heightMm: 50, layers: [layer('a', '#000000')], marks: [] });
    const t = text(bytes);
    expect(t.startsWith('%PDF')).toBe(true);
    expect(t).toContain('/Count 1');
    expect(t).toContain('f*');
  });

  it('writes a combined page plus one page per non-empty color layer', () => {
    const doc: SketchDoc = {
      widthMm: 100,
      heightMm: 50,
      layers: [layer('a', '#ff0000'), layer('b', '#0000ff'), layer('c', '#00ff00', { empty: true })],
      marks: [mark],
    };
    expect(text(toPdf(doc))).toContain('/Count 3');
  });

  it('does not rotate the page for landscape or portrait docs', () => {
    const wide = box(text(toPdf({ widthMm: 100, heightMm: 50, layers: [layer('a', '#000000')], marks: [] })));
    const tall = box(text(toPdf({ widthMm: 50, heightMm: 100, layers: [layer('a', '#000000')], marks: [] })));
    expect(wide[0]).toBeCloseTo((120 / 25.4) * 72, 1);
    expect(wide[1]).toBeCloseTo((70 / 25.4) * 72, 1);
    expect(tall[0]).toBeCloseTo(wide[1], 1);
    expect(tall[1]).toBeCloseTo(wide[0], 1);
  });
});

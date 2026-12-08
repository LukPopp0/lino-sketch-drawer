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

  it('is a valid single page when there are only marks or all layers are empty', () => {
    const onlyMarks = text(toPdf({ widthMm: 100, heightMm: 50, layers: [], marks: [mark] }));
    expect(onlyMarks.startsWith('%PDF')).toBe(true);
    expect(onlyMarks).toContain('/Count 1');
    const allEmpty = text(
      toPdf({ widthMm: 100, heightMm: 50, layers: [layer('a', '#ff0000', { empty: true, items: [] })], marks: [] }),
    );
    expect(allEmpty.startsWith('%PDF')).toBe(true);
    expect(allEmpty).toContain('/Count 1');
  });
});

const PT = 72 / 25.4;

/** Content streams of all pages, in order. */
function streams(pdf: string): string[] {
  return [...pdf.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((m) => m[1]);
}

/** Path points "x y m|l" of a content stream as [x, y, op] in pt. */
function points(stream: string): [number, number, string][] {
  return [...stream.matchAll(/^([\d.-]+) ([\d.-]+) ([ml])$/gm)].map((m) => [Number(m[1]), Number(m[2]), m[3]]);
}

describe('toPdf content', () => {
  // 100 x 50 mm doc: page is 120 x 70 mm, content offset by 10 mm, y flipped (PDF origin bottom-left).
  const pageHPt = 70 * PT;
  const doc: SketchDoc = {
    widthMm: 100,
    heightMm: 50,
    layers: [layer('a', '#ff0000')],
    marks: [mark],
  };
  const page1 = streams(text(toPdf(doc)))[0];

  it('offsets coordinates by 10 mm and flips y', () => {
    const pts = points(page1);
    // stroke (1,1) -> (11,11) mm
    const strokeStart = pts.find(
      ([x, y]) => Math.abs(x - 11 * PT) < 0.01 && Math.abs(y - (pageHPt - 11 * PT)) < 0.01,
    );
    expect(strokeStart).toBeDefined();
    // stroke end (20,5) -> (30,15) mm
    expect(pts.some(([x, y]) => Math.abs(x - 30 * PT) < 0.01 && Math.abs(y - (pageHPt - 15 * PT)) < 0.01)).toBe(true);
    // fill ring start (0,0) -> (10,10) mm
    expect(pts.some(([x, y]) => Math.abs(x - 10 * PT) < 0.01 && Math.abs(y - (pageHPt - 10 * PT)) < 0.01)).toBe(true);
  });

  it('draws all rings of a fill in a single f* operation', () => {
    expect(page1.match(/^f\*$/gm)).toHaveLength(1);
    expect(page1.match(/^h$/gm)).toHaveLength(2);
    // second ring start (2,2) -> (12,12) mm
    expect(points(page1).some(([x, y]) => Math.abs(x - 12 * PT) < 0.01 && Math.abs(y - (pageHPt - 12 * PT)) < 0.01)).toBe(true);
  });

  it('uses the layer color for fill and stroke and black for marks', () => {
    expect(page1).toContain('1. 0. 0. rg');
    expect(page1).toContain('1. 0. 0. RG');
    // jsPDF writes black as the gray operator
    const markPart = page1.slice(page1.indexOf('0. G'));
    expect(Number(/^([\d.]+) w$/m.exec(markPart)![1])).toBeCloseTo(0.3 * PT, 6);
    // mark start (-9,-6) -> (1,4) mm
    const markPts = points(markPart);
    expect(Math.abs(markPts[0][0] - 1 * PT)).toBeLessThan(0.01);
    expect(Math.abs(markPts[0][1] - (pageHPt - 4 * PT))).toBeLessThan(0.01);
  });

  it('draws each layer on its own page with its own color', () => {
    const two = streams(
      text(toPdf({ ...doc, layers: [layer('a', '#ff0000'), layer('b', '#0000ff')] })),
    );
    expect(two).toHaveLength(3);
    expect(two[0]).toContain('1. 0. 0. rg');
    expect(two[0]).toContain('0. 0. 1. rg');
    expect(two[1]).toContain('1. 0. 0. rg');
    expect(two[1]).not.toContain('0. 0. 1. rg');
    expect(two[2]).toContain('0. 0. 1. rg');
    expect(two[2]).not.toContain('1. 0. 0. rg');
    expect(two[2]).toContain('0. G');
  });
});

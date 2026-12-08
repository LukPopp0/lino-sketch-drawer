import { describe, expect, it } from 'vitest';
import { exportFileName, toSvg } from '../../src/export/svg';
import type { Layer, SketchDoc, StrokeLine } from '../../src/model/vector';

function layer(over: Partial<Layer> = {}): Layer {
  return {
    id: 'layer-0',
    name: 'Black',
    colorHex: '#000000',
    empty: false,
    items: [
      { kind: 'fill', rings: [[[0, 0], [10, 0], [10, 10]], [[2, 2], [4, 2], [4, 4]]] },
      { kind: 'stroke', points: [[1, 1], [20.12345, 5]], widthMm: 0.8, closed: false },
    ],
    ...over,
  };
}

function doc(over: Partial<SketchDoc> = {}): SketchDoc {
  return { widthMm: 100, heightMm: 50, layers: [layer()], marks: [], ...over };
}

const mark: StrokeLine = { kind: 'stroke', points: [[-9, -6], [-3, -6]], widthMm: 0.3, closed: false };

describe('toSvg', () => {
  it('writes a true-scale svg with one inkscape layer', () => {
    const svg = toSvg(doc());
    expect(svg).toContain('width="100mm"');
    expect(svg).toContain('height="50mm"');
    expect(svg).toContain('viewBox="0 0 100 50"');
    expect(svg).toContain('xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"');
    expect(svg).toContain('fill-rule="evenodd"');
    expect(svg).toContain('stroke-width="0.8"');
    expect(svg).toContain('stroke-linecap="butt"');
    expect(svg.match(/inkscape:groupmode="layer"/g)).toHaveLength(1);
    expect(svg.match(/<g /g)!.length).toBe(svg.match(/<\/g>/g)!.length);
  });

  it('puts all rings of a fill in one path and trims numbers', () => {
    const svg = toSvg(doc());
    expect(svg).toContain('d="M 0 0 L 10 0 L 10 10 Z M 2 2 L 4 2 L 4 4 Z"');
    expect(svg).toContain('d="M 1 1 L 20.123 5"');
  });

  it('closes closed strokes and never writes -0', () => {
    const closed: StrokeLine = { kind: 'stroke', points: [[-0.0001, 0], [1, 1]], widthMm: 0.5, closed: true };
    const svg = toSvg(doc({ layers: [layer({ items: [closed] })] }));
    expect(svg).toContain('d="M 0 0 L 1 1 Z"');
    expect(svg).not.toMatch(/ -0[ "]/);
  });

  it('skips layers with empty: true', () => {
    const svg = toSvg(doc({ layers: [layer(), layer({ id: 'layer-1', name: 'Gone', empty: true })] }));
    expect(svg.match(/inkscape:groupmode="layer"/g)).toHaveLength(1);
    expect(svg).not.toContain('Gone');
  });

  it('escapes layer names', () => {
    const svg = toSvg(doc({ layers: [layer({ name: 'A & <B> "c"' })] }));
    expect(svg).toContain('inkscape:label="A &amp; &lt;B&gt; &quot;c&quot;"');
  });

  it('adds a 10 mm margin and a Registration group when marks exist', () => {
    const svg = toSvg(doc({ marks: [mark] }));
    expect(svg).toContain('width="120mm"');
    expect(svg).toContain('height="70mm"');
    expect(svg).toContain('viewBox="-10 -10 120 70"');
    expect(svg).toContain('inkscape:label="Registration"');
    expect(svg).toContain('stroke="#000000"');
    expect(svg.match(/inkscape:groupmode="layer"/g)).toHaveLength(2);
  });
});

describe('exportFileName', () => {
  it('uses local time components', () => {
    expect(exportFileName('svg', new Date(2026, 11, 8, 9, 5))).toBe('lino-sketch-20261208-0905.svg');
    expect(exportFileName('pdf', new Date(2026, 0, 2, 23, 59))).toBe('lino-sketch-20260102-2359.pdf');
  });
});

describe('toSvg colors', () => {
  it('uses the layer color for fills and strokes and black for marks', () => {
    const svg = toSvg(doc({ layers: [layer({ colorHex: '#ff0000' })], marks: [mark] }));
    expect(svg).toContain('fill="#ff0000" fill-rule="evenodd"');
    expect(svg).toContain('fill="none" stroke="#ff0000"');
    expect(svg).toContain('fill="none" stroke="#000000" stroke-width="0.3"');
  });
});

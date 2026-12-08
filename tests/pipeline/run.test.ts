import { beforeAll, describe, expect, it } from 'vitest';
import { getCv } from '../helpers/cv';
import { gradientImage, solidImage, threeAreasImage } from '../helpers/images';
import { DEFAULT_SETTINGS, type Settings } from '../../src/model/settings';
import { dirtyFrom, Pipeline, type Stage } from '../../src/pipeline/run';

type CV = Awaited<ReturnType<typeof getCv>>;
let cv: CV;
beforeAll(async () => {
  cv = await getCv();
});

const withS = (patch: (s: Settings) => void): Settings => {
  const s = structuredClone(DEFAULT_SETTINGS) as Settings;
  patch(s);
  return s;
};

describe('dirtyFrom', () => {
  it('maps changes to the first affected stage', () => {
    expect(dirtyFrom(null, DEFAULT_SETTINGS)).toBe('prepare');
    expect(dirtyFrom(DEFAULT_SETTINGS, withS((s) => (s.detail = 10)))).toBe('prepare');
    expect(dirtyFrom(DEFAULT_SETTINGS, withS((s) => (s.bw.shades = 3)))).toBe('quantize');
    expect(dirtyFrom(DEFAULT_SETTINGS, withS((s) => (s.minLineMm = 1)))).toBe('cleanup');
    expect(dirtyFrom(DEFAULT_SETTINGS, withS((s) => (s.bw.hatchAngleDeg = 10)))).toBe('render');
    expect(dirtyFrom(DEFAULT_SETTINGS, withS(() => {}))).toBeNull();
  });
});

describe('Pipeline', () => {
  it('renders B/W defaults on a gradient', () => {
    const p = new Pipeline(cv);
    p.setImage(gradientImage(800, 400));
    const r = p.run(DEFAULT_SETTINGS);
    p.dispose();
    expect(r.doc.widthMm).toBeCloseTo(150, 6);
    expect(r.doc.heightMm).toBeCloseTo(75, 6);
    expect(r.doc.layers).toHaveLength(1);
    const items = r.doc.layers[0].items;
    expect(items.some((i) => i.kind === 'fill')).toBe(true);
    expect(items.some((i) => i.kind === 'stroke')).toBe(true);
    expect(r.resolvedShades).toHaveLength(4);
    expect(r.palette).toBeNull();
    expect(r.doc.marks).toHaveLength(0);
  });

  it('renders color mode with two layers and registration marks', () => {
    const p = new Pipeline(cv);
    p.setImage(threeAreasImage(300, 100));
    const r = p.run(
      withS((s) => {
        s.mode = 'color';
        s.color.count = 2;
        s.color.swatches = s.color.swatches.slice(0, 2);
        s.color.order = [0, 1];
      }),
    );
    p.dispose();
    expect(r.doc.layers).toHaveLength(2);
    expect(r.doc.marks).toHaveLength(8);
    expect(r.palette).toHaveLength(2);
    expect(r.resolvedShades).toBeNull();
    expect(r.thresholds).toBeNull();
  });

  it('re-runs only from the affected stage', () => {
    const stages: Stage[] = [];
    const p = new Pipeline(cv, { onStage: (s) => stages.push(s) });
    p.setImage(gradientImage(400, 200));
    p.run(DEFAULT_SETTINGS);
    expect(stages).toEqual(['prepare', 'quantize', 'cleanup', 'render']);
    stages.length = 0;
    p.run(withS((s) => (s.bw.hatchAngleDeg = 10)));
    expect(stages).toEqual(['render']);
    stages.length = 0;
    p.run(
      withS((s) => {
        s.bw.hatchAngleDeg = 10;
        s.minLineMm = 1;
      }),
    );
    expect(stages).toEqual(['cleanup', 'render']);
    p.dispose();
  });

  it('throws without an image and after dispose', () => {
    const p = new Pipeline(cv);
    expect(() => p.run(DEFAULT_SETTINGS)).toThrow('No image');
    p.setImage(gradientImage(100, 50));
    p.dispose();
    expect(() => p.run(DEFAULT_SETTINGS)).toThrow();
  });

  it('handles a flat gray image', () => {
    const p = new Pipeline(cv);
    p.setImage(solidImage(200, 100, [128, 128, 128, 255]));
    const r = p.run(DEFAULT_SETTINGS);
    p.dispose();
    expect(r.doc.layers).toHaveLength(1);
    expect(Number.isFinite(r.doc.widthMm)).toBe(true);
  });

  it('warns about look-alike shades', () => {
    const p = new Pipeline(cv);
    p.setImage(gradientImage(200, 100));
    const r = p.run(
      withS((s) => {
        s.bw.shades = 5;
        s.bw.shadeSettings = Array.from({ length: 5 }, () => ({
          style: 'parallel' as const,
          spacingMm: 2,
          widthMm: 0.8,
          auto: false,
        }));
      }),
    );
    p.dispose();
    expect(r.warnings).toContain('Shades 2 and 3 look alike at this size');
  });
});

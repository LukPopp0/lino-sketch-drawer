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

const ALL: Stage[] = ['prepare', 'quantize', 'cleanup', 'render'];

function tracked(): { p: Pipeline; stages: Stage[] } {
  const stages: Stage[] = [];
  const p = new Pipeline(cv, { onStage: (s) => stages.push(s) });
  return { p, stages };
}

describe('Pipeline cache invalidation', () => {
  it('prepare-stage change reruns every stage', () => {
    const { p, stages } = tracked();
    p.setImage(gradientImage(400, 200));
    p.run(DEFAULT_SETTINGS);
    stages.length = 0;
    p.run(withS((s) => (s.detail = 10)));
    expect(stages).toEqual(ALL);
    p.dispose();
  });

  it('quantize-stage changes skip prepare', () => {
    const { p, stages } = tracked();
    p.setImage(threeAreasImage(300, 100));
    p.run(DEFAULT_SETTINGS);
    stages.length = 0;
    p.run(
      withS((s) => {
        s.bw.shades = 3;
        s.bw.shadeSettings = s.bw.shadeSettings.slice(0, 3);
      }),
    );
    expect(stages).toEqual(['quantize', 'cleanup', 'render']);
    stages.length = 0;
    p.run(withS((s) => (s.mode = 'color')));
    expect(stages).toEqual(['quantize', 'cleanup', 'render']);
    p.dispose();
  });

  it('identical settings run no stages and return the cached result', () => {
    const { p, stages } = tracked();
    p.setImage(gradientImage(400, 200));
    const first = p.run(DEFAULT_SETTINGS);
    stages.length = 0;
    const second = p.run(withS(() => {}));
    expect(stages).toEqual([]);
    expect(second).toBe(first);
    p.dispose();
  });

  it('setImage makes the next run start at prepare', () => {
    const { p, stages } = tracked();
    p.setImage(gradientImage(400, 200));
    p.run(DEFAULT_SETTINGS);
    stages.length = 0;
    p.setImage(gradientImage(400, 200));
    p.run(DEFAULT_SETTINGS);
    expect(stages).toEqual(ALL);
    p.dispose();
  });

  it('reruns everything after a mid-run throw', () => {
    const stages: Stage[] = [];
    let armed = true;
    const p = new Pipeline(cv, {
      onStage: (s) => {
        stages.push(s);
        if (armed && s === 'cleanup') {
          armed = false;
          throw new Error('boom');
        }
      },
    });
    p.setImage(gradientImage(400, 200));
    expect(() => p.run(DEFAULT_SETTINGS)).toThrow('boom');
    stages.length = 0;
    const r = p.run(DEFAULT_SETTINGS);
    expect(stages).toEqual(ALL);
    expect(r.doc.layers).toHaveLength(1);
    p.dispose();
  });
});

describe('Pipeline output content', () => {
  it('defaults produce no warnings', () => {
    const p = new Pipeline(cv);
    p.setImage(gradientImage(400, 200));
    expect(p.run(DEFAULT_SETTINGS).warnings).toEqual([]);
    p.dispose();
  });

  it('disposed pipeline throws a clear message', () => {
    const p = new Pipeline(cv);
    p.setImage(gradientImage(100, 50));
    p.dispose();
    expect(() => p.run(DEFAULT_SETTINGS)).toThrow('Pipeline disposed');
  });

  it('mirror flips x about the print width', () => {
    const p = new Pipeline(cv);
    p.setImage(gradientImage(400, 200));
    const plain = p.run(DEFAULT_SETTINGS);
    const mirrored = p.run(withS((s) => (s.mirror = true)));
    p.dispose();
    const fillPt = (r: typeof plain) => {
      const f = r.doc.layers[0].items.find((i) => i.kind === 'fill');
      if (!f || f.kind !== 'fill') throw new Error('no fill');
      return f.rings[0][0];
    };
    const a = fillPt(plain);
    const b = fillPt(mirrored);
    expect(b[0]).toBeCloseTo(plain.doc.widthMm - a[0], 6);
    expect(b[1]).toBeCloseTo(a[1], 6);
  });

  it('flat gray yields a well-formed doc', () => {
    const p = new Pipeline(cv);
    p.setImage(solidImage(200, 100, [128, 128, 128, 255]));
    const r = p.run(DEFAULT_SETTINGS);
    p.dispose();
    expect(Array.isArray(r.warnings)).toBe(true);
    expect(r.warnings.every((w) => typeof w === 'string')).toBe(true);
    for (const layer of r.doc.layers) {
      expect(layer.empty).toBe(false);
      for (const it of layer.items) {
        const pts = it.kind === 'fill' ? it.rings.flat() : it.points;
        for (const [x, y] of pts) {
          expect(Number.isFinite(x)).toBe(true);
          expect(Number.isFinite(y)).toBe(true);
        }
      }
    }
  });

  it('color layers carry ids, names, palette colors and fills', () => {
    const color = (order: number[]) =>
      withS((s) => {
        s.mode = 'color';
        s.color.count = 2;
        s.color.swatches = s.color.swatches.slice(0, 2);
        s.color.order = order;
      });
    const p = new Pipeline(cv);
    p.setImage(threeAreasImage(300, 100));
    const r = p.run(color([0, 1]));
    const palette = r.palette as string[];
    const empty = r.empty as boolean[];
    r.doc.layers.forEach((l, k) => {
      expect(l.id).toBe(`color-${k + 1}`);
      expect(l.name).toBe(`Color ${k + 1}`);
      expect(l.colorHex).toBe(palette[k]);
      expect(l.empty).toBe(empty[k]);
      if (!l.empty) expect(l.items.some((i) => i.kind === 'fill')).toBe(true);
    });
    const swapped = p.run(color([1, 0]));
    p.dispose();
    expect(swapped.doc.layers[0].colorHex).toBe(palette[1]);
    expect(swapped.doc.layers[1].colorHex).toBe(palette[0]);
  });
});

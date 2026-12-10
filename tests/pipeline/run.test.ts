import { beforeAll, describe, expect, it } from 'vitest';
import { getCv } from '../helpers/cv';
import { gradientImage, makeImage, solidImage, threeAreasImage } from '../helpers/images';
import { DEFAULT_SETTINGS, type Settings } from '../../src/model/settings';
import type { Layer } from '../../src/model/vector';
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
/** Settings with colour regions off: shades from per-pixel gray (gradients keep their bands). */
const perPixel = (patch: (s: Settings) => void = () => {}): Settings =>
  withS((s) => {
    s.bw.regions = false;
    patch(s);
  });

describe('dirtyFrom', () => {
  it('maps changes to the first affected stage', () => {
    expect(dirtyFrom(null, DEFAULT_SETTINGS)).toBe('prepare');
    expect(dirtyFrom(DEFAULT_SETTINGS, withS((s) => (s.detail = 10)))).toBe('prepare');
    expect(dirtyFrom(DEFAULT_SETTINGS, withS((s) => (s.bw.shades = 3)))).toBe('quantize');
    expect(dirtyFrom(DEFAULT_SETTINGS, withS((s) => (s.minLineMm = 1)))).toBe('prepare');
    expect(dirtyFrom(DEFAULT_SETTINGS, withS((s) => (s.minAreaMm2 = 5)))).toBe('cleanup');
    expect(dirtyFrom(DEFAULT_SETTINGS, withS((s) => (s.bw.hatchAngleDeg = 10)))).toBe('render');
    expect(dirtyFrom(DEFAULT_SETTINGS, withS(() => {}))).toBeNull();
  });
});

describe('Pipeline', () => {
  it('renders B/W defaults on a gradient', () => {
    const p = new Pipeline(cv);
    p.setImage(gradientImage(800, 400));
    const r = p.run(perPixel());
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
        s.minAreaMm2 = 5;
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
    const plain = p.run(perPixel());
    const mirrored = p.run(perPixel((s) => (s.mirror = true)));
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
    const check = (res: ReturnType<Pipeline['run']>, order: number[]) => {
      const palette = res.palette as string[];
      const empty = res.empty as boolean[];
      res.doc.layers.forEach((l, k) => {
        expect(l.id).toBe(`color-${k + 1}`);
        expect(l.name).toBe(`Color ${k + 1}`);
        expect(l.colorHex).toBe(palette[order[k]]);
        expect(l.empty).toBe(empty[order[k]]);
        if (!l.empty) expect(l.items.some((i) => i.kind === 'fill')).toBe(true);
      });
    };
    check(p.run(color([0, 1])), [0, 1]);
    check(p.run(color([1, 0])), [1, 0]);
    p.dispose();
  });
});

const colorS = (patch: (s: Settings) => void = () => {}): Settings =>
  withS((s) => {
    s.mode = 'color';
    s.color.count = 2;
    s.color.swatches = s.color.swatches.slice(0, 2);
    s.color.order = [0, 1];
    patch(s);
  });

function fillArea(items: Layer['items']): number {
  let total = 0;
  for (const it of items) {
    if (it.kind !== 'fill') continue;
    it.rings.forEach((ring, i) => {
      let a = 0;
      for (let j = 0; j < ring.length; j++) {
        const [x0, y0] = ring[j];
        const [x1, y1] = ring[(j + 1) % ring.length];
        a += x0 * y1 - x1 * y0;
      }
      total += (i === 0 ? 1 : -1) * Math.abs(a / 2);
    });
  }
  return total;
}

describe('dirtyFrom ignores the inactive mode', () => {
  it('bw mode ignores color fields', () => {
    expect(dirtyFrom(DEFAULT_SETTINGS, withS((s) => (s.color.count = 5)))).toBeNull();
    expect(dirtyFrom(DEFAULT_SETTINGS, withS((s) => (s.color.paperHex = '#ffeecc')))).toBeNull();
    expect(dirtyFrom(DEFAULT_SETTINGS, withS((s) => (s.color.order = [2, 1, 0])))).toBeNull();
    expect(dirtyFrom(DEFAULT_SETTINGS, withS((s) => (s.color.swatches[0].locked = true)))).toBeNull();
  });

  it('color mode ignores bw fields; mode itself still reruns quantize', () => {
    const base = colorS();
    expect(dirtyFrom(base, colorS((s) => (s.bw.shades = 6)))).toBeNull();
    expect(dirtyFrom(base, colorS((s) => (s.bw.thresholds = null)))).toBeNull();
    expect(dirtyFrom(base, colorS((s) => (s.bw.hatchAngleDeg = 10)))).toBeNull();
    expect(dirtyFrom(base, colorS((s) => (s.mode = 'bw')))).toBe('quantize');
  });

  it('a pipeline run skips every stage for an inactive-mode change', () => {
    const { p, stages } = tracked();
    p.setImage(gradientImage(300, 100));
    p.run(DEFAULT_SETTINGS);
    stages.length = 0;
    p.run(withS((s) => (s.color.count = 5)));
    expect(stages).toEqual([]);
    p.dispose();
  });
});

describe('Pipeline color empties after cleanup', () => {
  it('reports an ink removed by cleanup as empty', () => {
    const img = threeAreasImage(300, 100);
    // Isolated green specks that only exist before cleanup.
    for (const [x, y] of [[20, 20], [60, 70], [120, 30], [150, 80], [250, 10]]) {
      img.data.set([0, 200, 0, 255], (y * 300 + x) * 4);
    }
    const settings = (patch: (s: Settings) => void = () => {}) =>
      withS((s) => {
        s.mode = 'color';
        s.detail = 100;
        s.color.count = 3;
        s.color.order = [0, 1, 2];
        s.color.swatches[2] = { hex: '#00c800', locked: true };
        patch(s);
      });
    const p = new Pipeline(cv);
    p.setImage(img);
    // With cleanup effectively off the ink survives, proving the specks reach quantize.
    const kept = p.run(settings((s) => {
      s.minLineMm = 0.2;
      s.minAreaMm2 = 0;
    }));
    expect(kept.empty![2]).toBe(false);
    const r = p.run(settings());
    p.dispose();
    expect(r.empty![2]).toBe(true);
    expect(r.doc.layers[2].empty).toBe(true);
    r.doc.layers.forEach((l, k) => expect(l.empty).toBe(r.empty![settings().color.order[k]]));
  });
});

describe('Pipeline render options', () => {
  it('layerExport is render-only and reduction layer 0 covers separate layer 0', () => {
    const { p, stages } = tracked();
    p.setImage(threeAreasImage(300, 100));
    const sep = p.run(colorS());
    stages.length = 0;
    const red = p.run(colorS((s) => (s.color.layerExport = 'reduction')));
    expect(stages).toEqual(['render']);
    p.dispose();
    const a = fillArea(sep.doc.layers[0].items);
    const b = fillArea(red.doc.layers[0].items);
    expect(b).toBeGreaterThanOrEqual(a);
    expect(b).toBeGreaterThan(a);
  });

  it('a cross shade produces strokes at two angles', () => {
    const p = new Pipeline(cv);
    p.setImage(gradientImage(400, 200));
    const r = p.run(
      perPixel((s) => {
        s.bw.hatchAngleDeg = 0;
        s.bw.crossAngleDeg = 90;
        s.bw.shadeSettings[1] = { style: 'cross', spacingMm: 3, widthMm: 0.9, auto: false };
      }),
    );
    p.dispose();
    const angles = new Set<number>();
    for (const it of r.doc.layers[0].items) {
      if (it.kind !== 'stroke' || it.closed || it.widthMm !== 0.9) continue;
      const [a, b] = it.points;
      const deg = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
      angles.add(Math.round(((deg % 180) + 180) % 180));
    }
    expect(angles.has(0)).toBe(true);
    expect(angles.has(90)).toBe(true);
  });

  it('outlines off removes the outline strokes', () => {
    const p = new Pipeline(cv);
    p.setImage(gradientImage(400, 200));
    // Gradient bands touch the image border, so their outlines are open polylines; the
    // hatching is the same in both runs, so the difference is the outlines.
    const strokes = (r: ReturnType<Pipeline['run']>) =>
      r.doc.layers[0].items.filter((i) => i.kind === 'stroke');
    const on = strokes(p.run(perPixel()));
    const off = strokes(p.run(perPixel((s) => (s.outlines = false))));
    expect(on.length).toBeGreaterThan(off.length);
    expect(off.every((i) => i.kind === 'stroke' && !i.closed && i.points.length === 2)).toBe(true);
    p.dispose();
  });

  it('outlines only the borders hatched shades share with lighter ones', () => {
    // White | red (one hatched shade with 3 shades) | navy (black), split at 50 and 100 mm.
    const p = new Pipeline(cv);
    p.setImage(threeAreasImage(600, 200));
    const three = (outlines: boolean) =>
      perPixel((s) => {
        s.bw.shades = 3;
        s.bw.shadeSettings = s.bw.shadeSettings.slice(0, 3);
        s.outlines = outlines;
      });
    const strokes = (r: ReturnType<Pipeline['run']>) =>
      r.doc.layers[0].items.filter((i) => i.kind === 'stroke').map((i) => JSON.stringify(i));
    const off = new Set(strokes(p.run(three(false))));
    const added = strokes(p.run(three(true))).filter((k) => !off.has(k));
    expect(added.length).toBeGreaterThan(0);
    for (const k of added) {
      // Only the red | white border at 50 mm; the red | navy border is the black fill's edge.
      for (const [x] of JSON.parse(k).points as [number, number][]) expect(Math.abs(x - 50)).toBeLessThan(1);
    }
    // Two shades have no hatched shade, so outlines add nothing.
    const two = (outlines: boolean) =>
      perPixel((s) => {
        s.bw.shades = 2;
        s.bw.shadeSettings = s.bw.shadeSettings.slice(0, 2);
        s.outlines = outlines;
      });
    expect(strokes(p.run(two(true)))).toEqual(strokes(p.run(two(false))));
    p.dispose();
  });

  it('colour regions give a gentle gradient one shade and re-run from quantize when toggled', () => {
    expect(DEFAULT_SETTINGS.bw.regions).toBe(true);
    expect(dirtyFrom(DEFAULT_SETTINGS, perPixel())).toBe('quantize');
    const stages: Stage[] = [];
    const p = new Pipeline(cv, { onStage: (st) => stages.push(st) });
    // A gentle sky-like gradient (gray 120 to 200) next to a black strip, so per pixel it spans shades.
    p.setImage(makeImage(400, 200, (x) => (x < 60 ? [0, 0, 0, 255] : [120 + Math.round((80 * (x - 60)) / 339), 140 + Math.round((80 * (x - 60)) / 339), 230, 255])));
    const strokes = (s: Settings) => p.run(s).doc.layers[0].items.filter((i) => i.kind === 'stroke').length;
    // Outline strokes = strokes with outlines on minus off (the hatching is the same).
    const outlines = (s: Settings) => strokes(s) - strokes({ ...s, outlines: false });
    expect(outlines(DEFAULT_SETTINGS)).toBe(0);
    stages.length = 0;
    p.run(perPixel());
    expect(stages).toEqual(['quantize', 'cleanup', 'render']);
    // Per pixel, the gradient crosses shade borders, which get outlines; as one region it is
    // one shade, so there is no border inside it.
    expect(outlines(perPixel())).toBeGreaterThan(0);
    p.dispose();
  });

  it('outlines clear edges between colour regions that share a shade', () => {
    // Navy | light blue | light orange at 2 shades: blue and orange have about the same gray,
    // so both are white, but they meet at a clear colour edge (at 100 mm).
    const p = new Pipeline(cv);
    p.setImage(
      makeImage(600, 200, (x) => (x < 200 ? [43, 58, 85, 255] : x < 400 ? [170, 200, 240, 255] : [240, 190, 150, 255])),
    );
    const two = (outlines: boolean) =>
      withS((s) => {
        s.bw.shades = 2;
        s.bw.shadeSettings = s.bw.shadeSettings.slice(0, 2);
        s.outlines = outlines;
      });
    const strokes = (r: ReturnType<Pipeline['run']>) =>
      r.doc.layers[0].items.filter((i) => i.kind === 'stroke');
    expect(strokes(p.run(two(false)))).toHaveLength(0);
    const lines = strokes(p.run(two(true)));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) for (const [x] of l.points) expect(Math.abs(x - 100)).toBeLessThan(1);
    p.dispose();
  });

  it('two shades give no hatch strokes and no warnings', () => {
    const p = new Pipeline(cv);
    p.setImage(gradientImage(400, 200));
    const r = p.run(
      withS((s) => {
        s.bw.shades = 2;
        s.bw.shadeSettings = s.bw.shadeSettings.slice(0, 2);
        s.outlines = false;
      }),
    );
    p.dispose();
    expect(r.doc.layers[0].items.some((i) => i.kind === 'stroke')).toBe(false);
    expect(r.warnings).toEqual([]);
    expect(r.resolvedShades).toHaveLength(2);
  });
});

describe('Pipeline manual shades stay carvable', () => {
  const manual = (i: number, sh: { spacingMm: number; widthMm: number }) =>
    withS((s) => {
      s.bw.shadeSettings[i] = { style: 'parallel', ...sh, auto: false };
    });

  it('raises a too thin line and a too narrow gap to the minimum, with a warning', () => {
    const p = new Pipeline(cv);
    p.setImage(gradientImage(400, 200));
    const input = manual(1, { spacingMm: 0.5, widthMm: 0.3 });
    const r = p.run(input);
    p.dispose();
    const sh = r.resolvedShades![1];
    expect(sh.widthMm).toBeCloseTo(0.8, 6);
    expect(sh.spacingMm - sh.widthMm).toBeCloseTo(0.8, 6);
    expect(sh.auto).toBe(false);
    expect(r.warnings).toContain('Shade 2: raised to the 0.8 mm minimum line/gap');
    // The typed values stay in the settings.
    expect(input.bw.shadeSettings[1]).toEqual({ style: 'parallel', spacingMm: 0.5, widthMm: 0.3, auto: false });
    const widths = new Set(
      r.doc.layers[0].items.flatMap((i) => (i.kind === 'stroke' && !i.closed ? [i.widthMm] : [])),
    );
    expect(widths.has(0.3)).toBe(false);
  });

  it('widens only the gap when the line is wide enough', () => {
    const p = new Pipeline(cv);
    p.setImage(gradientImage(400, 200));
    const r = p.run(manual(2, { spacingMm: 1.5, widthMm: 1 }));
    p.dispose();
    const sh = r.resolvedShades![2];
    expect(sh.widthMm).toBeCloseTo(1, 6);
    expect(sh.spacingMm).toBeCloseTo(1.8, 6);
    expect(r.warnings).toEqual(['Shade 3: raised to the 0.8 mm minimum line/gap']);
  });

  it('leaves carvable manual shades alone', () => {
    const p = new Pipeline(cv);
    p.setImage(gradientImage(400, 200));
    const r = p.run(manual(1, { spacingMm: 3, widthMm: 1 }));
    p.dispose();
    expect(r.resolvedShades![1]).toEqual({ style: 'parallel', spacingMm: 3, widthMm: 1, auto: false });
    expect(r.warnings.some((w) => w.includes('minimum'))).toBe(false);
  });
});

describe('dirtyFrom and unlocked swatches', () => {
  it('ignores an unlocked swatch hex but not a locked one', () => {
    const base = colorS();
    expect(dirtyFrom(base, colorS((s) => (s.color.swatches[0].hex = '#123456')))).toBeNull();
    const locked = colorS((s) => (s.color.swatches[0] = { hex: '#123456', locked: true }));
    expect(dirtyFrom(base, locked)).toBe('quantize');
    const relocked = colorS((s) => (s.color.swatches[0] = { hex: '#654321', locked: true }));
    expect(dirtyFrom(locked, relocked)).toBe('quantize');
  });

  it('a pipeline run reuses the result when only unlocked hex values change', () => {
    const { p, stages } = tracked();
    p.setImage(threeAreasImage(300, 100));
    const first = p.run(colorS());
    stages.length = 0;
    const palette = first.palette as string[];
    const second = p.run(colorS((s) => (s.color.swatches = palette.map((hex) => ({ hex, locked: false })))));
    expect(stages).toEqual([]);
    expect(second).toBe(first);
    p.dispose();
  });
});

describe('Pipeline threshold method', () => {
  it('reports otsu, even spacing, or null for supplied thresholds and color mode', () => {
    const p = new Pipeline(cv);
    p.setImage(gradientImage(400, 200));
    expect(p.run(perPixel()).thresholdMethod).toBe('otsu');
    expect(p.run(perPixel((s) => (s.bw.thresholds = [60, 120, 180]))).thresholdMethod).toBeNull();
    expect(p.run(colorS()).thresholdMethod).toBeNull();
    p.setImage(solidImage(200, 100, [128, 128, 128, 255]));
    expect(p.run(perPixel()).thresholdMethod).toBe('even');
    p.dispose();
  });
});

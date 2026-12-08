import { beforeAll, describe, expect, it } from 'vitest';
import type { LabelMap } from '../../src/model/mask';
import type { CV } from '../../src/pipeline/cv';
import { cleanupLabels, openClose } from '../../src/pipeline/cleanup';
import { getCv } from '../helpers/cv';

let cv: CV;
beforeAll(async () => {
  cv = await getCv();
  // warm up so timing tests do not include first-call costs
  const tiny = map(20, 20, 1);
  cleanupLabels(cv, tiny, 3, 5);
  cleanupLabels(cv, tiny, 13, 5);
});

function map(w: number, h: number, fill: number, count = 2): LabelMap {
  return { width: w, height: h, data: new Uint8Array(w * h).fill(fill), count };
}
function paint(m: LabelMap, x0: number, y0: number, s: number, label: number) {
  for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) m.data[y * m.width + x] = label;
}

describe('cleanupLabels', () => {
  it('removes specks below the min area and keeps big regions', () => {
    const m = map(200, 200, 1);
    paint(m, 10, 10, 3, 0);
    paint(m, 100, 100, 30, 0);
    const out = cleanupLabels(cv, m, 1, 50);
    expect(out.data[11 * 200 + 11]).toBe(1);
    expect(out.data[115 * 200 + 115]).toBe(0);
  });

  it('does not mutate its input', () => {
    const m = map(50, 50, 1);
    paint(m, 5, 5, 3, 0);
    cleanupLabels(cv, m, 1, 50);
    expect(m.data[6 * 50 + 6]).toBe(0);
  });

  it('opening plus closing removes thin lines', () => {
    const m = map(100, 100, 1);
    for (let x = 0; x < 100; x++) m.data[50 * 100 + x] = 0; // 1 px line
    paint(m, 10, 10, 30, 0);
    const out = cleanupLabels(cv, m, 5, 0);
    expect(out.data[50 * 100 + 80]).toBe(1);
    expect(out.data[25 * 100 + 25]).toBe(0);
  });

  it('cleanupLabels on 2400x1600 with 8 labels finishes in < 3000 ms', () => {
    const w = 2400;
    const h = 1600;
    const m = map(w, h, 0, 8);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m.data[y * w + x] = Math.floor(x / 300);
    for (let i = 0; i < 200; i++) paint(m, (i * 97) % (w - 4), (i * 53) % (h - 4), 2, (i + 3) % 8);
    const t0 = performance.now();
    const out = cleanupLabels(cv, m, 3, 50);
    const ms = performance.now() - t0;
    expect(out.data.length).toBe(w * h);
    expect(ms).toBeLessThan(3000);
  });

  it('large kernel stays fast (2400x1600, 8 labels, minFeaturePx 51)', () => {
    const w = 2400;
    const h = 1600;
    const m = map(w, h, 0, 8);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m.data[y * w + x] = Math.floor(x / 300);
    for (let i = 0; i < 200; i++) paint(m, (i * 97) % (w - 4), (i * 53) % (h - 4), 2, (i + 3) % 8);
    const t0 = performance.now();
    cleanupLabels(cv, m, 51, 50);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(3000);
  });

  it('direct and distance paths agree away from edges', () => {
    const w = 120;
    const h = 120;
    const bits = new Uint8Array(w * h);
    const put = (x0: number, y0: number, sw: number, sh: number) => {
      for (let y = y0; y < y0 + sh; y++) for (let x = x0; x < x0 + sw; x++) bits[y * w + x] = 1;
    };
    put(10, 10, 40, 40); // square: survives
    put(70, 70, 2, 2); // speck: removed
    put(60, 20, 30, 1); // thin line: removed
    put(10, 80, 30, 30); // square with a hole
    bits[95 * w + 25] = 0;
    const a = openClose(cv, bits, w, h, 9, 'direct');
    const b = openClose(cv, bits, w, h, 9, 'distance');
    expect(a[30 * w + 30]).toBe(1);
    expect(a[70 * w + 70]).toBe(0);
    expect(a[20 * w + 75]).toBe(0);
    expect(a[95 * w + 25]).toBe(1);
    let diff = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff++;
    // at most a thin rim of disagreement along edges
    expect(diff).toBeLessThan(0.01 * a.length);
    for (const [x, y] of [[30, 30], [70, 70], [75, 20], [25, 95], [100, 100]]) {
      expect(b[y * w + x]).toBe(a[y * w + x]);
    }
  });
});

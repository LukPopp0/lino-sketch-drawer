import { beforeAll, describe, expect, it } from 'vitest';
import type { LabelMap } from '../../src/model/mask';
import type { CV } from '../../src/pipeline/cv';
import { cleanupLabels } from '../../src/pipeline/cleanup';
import { getCv } from '../helpers/cv';

let cv: CV;
beforeAll(async () => {
  cv = await getCv();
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
});

// Debug dump of every B/W pipeline stage for one photo, into OUT (PNGs plus info.json).
//   node scripts/raster.mjs decode photo.jpg /tmp/photo.rgba
//   RGBA=/tmp/photo.rgba OUT=/tmp/stages [SETTINGS='{"detail":20,"bw":{"shades":5}}'] \
//     npx vitest run --config scripts/vitest.render.config.ts scripts/stages.render.ts
import { it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadCv } from '../src/pipeline/cv';
import { prepare } from '../src/pipeline/prepare';
import { quantizeGray } from '../src/pipeline/quantize-gray';
import { cleanupLabels } from '../src/pipeline/cleanup';
import type { LabelMap } from '../src/model/mask';
import { encodePng } from './png';
import { readRgba, withPatch } from './render-common';

function labelPng(l: LabelMap): Buffer {
  const px = new Uint8Array(l.data.length);
  for (let i = 0; i < px.length; i++) px[i] = Math.round((255 * l.data[i]) / (l.count - 1));
  return encodePng(l.width, l.height, 1, px);
}

it('dumps stages', async () => {
  const cv = await loadCv();
  const out = process.env.OUT as string;
  mkdirSync(out, { recursive: true });
  const img = readRgba(process.env.RGBA as string);
  const s = withPatch(process.env.SETTINGS ? JSON.parse(process.env.SETTINGS) : undefined);

  const p = prepare(cv, img, s);
  const rgb = p.rgb;
  writeFileSync(join(out, '1-prepared.png'), encodePng(rgb.cols, rgb.rows, 3, Uint8Array.from(rgb.data)));
  const gray = new cv.Mat();
  cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);
  const g = Uint8Array.from(gray.data);
  writeFileSync(join(out, '2-gray.png'), encodePng(gray.cols, gray.rows, 1, g));
  const hist = new Uint32Array(256);
  for (const v of g) hist[v]++;
  const buckets: string[] = [];
  for (let b = 0; b < 256; b += 16) {
    let c = 0;
    for (let k = b; k < b + 16; k++) c += hist[k];
    buckets.push(`${b}-${b + 15}: ${((100 * c) / g.length).toFixed(1)}%`);
  }

  const q = quantizeGray(cv, rgb, s.bw.shades, s.bw.thresholds);
  writeFileSync(join(out, '3-labels.png'), labelPng(q.labels));
  const counts = new Array(q.labels.count).fill(0);
  for (const v of q.labels.data) counts[v]++;
  const c = cleanupLabels(cv, q.labels, s.minLineMm * p.pxPerMm, s.minAreaMm2 * p.pxPerMm ** 2);
  writeFileSync(join(out, '4-cleaned.png'), labelPng(c));
  let changed = 0;
  for (let i = 0; i < c.data.length; i++) if (c.data[i] !== q.labels.data[i]) changed++;

  const info = {
    size: [rgb.cols, rgb.rows],
    pxPerMm: p.pxPerMm,
    thresholds: q.thresholds,
    method: q.method,
    labelShare: counts.map((n) => +((100 * n) / g.length).toFixed(1)),
    cleanupChangedPct: +((100 * changed) / g.length).toFixed(1),
    hist16: buckets,
  };
  writeFileSync(join(out, 'info.json'), JSON.stringify(info, null, 2));
  console.log(JSON.stringify(info, null, 2));
  gray.delete();
  rgb.delete();
});

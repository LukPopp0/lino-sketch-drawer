// Runs the full pipeline on decoded photos and writes one SVG per (photo, case).
// RGBA=a.rgba,b.rgba OUT=<dir> CASES='[{"name":"default","settings":{}}]' \
//   npx vitest run --config scripts/vitest.render.config.ts scripts/svg.render.ts
// A case's settings are merged into the defaults (bw merged one level deep).
import { it } from 'vitest';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { loadCv } from '../src/pipeline/cv';
import { DEFAULT_SETTINGS, type Settings } from '../src/model/settings';
import { Pipeline } from '../src/pipeline/run';
import { toSvg } from '../src/export/svg';

function readRgba(path: string): ImageData {
  const b = readFileSync(path);
  const width = b.readUInt32LE(0);
  const height = b.readUInt32LE(4);
  const data = new Uint8ClampedArray(b.buffer, b.byteOffset + 8, width * height * 4);
  return { width, height, data, colorSpace: 'srgb' } as ImageData;
}

interface Case {
  name: string;
  settings: Partial<Settings> & { bw?: Partial<Settings['bw']> };
}

it('renders', async () => {
  const cv = await loadCv();
  const out = process.env.OUT as string;
  mkdirSync(out, { recursive: true });
  const cases: Case[] = JSON.parse(process.env.CASES ?? '[{"name":"default","settings":{}}]');
  for (const path of (process.env.RGBA as string).split(',')) {
    const photo = basename(path, '.rgba');
    const p = new Pipeline(cv);
    p.setImage(readRgba(path));
    for (const c of cases) {
      const d = structuredClone(DEFAULT_SETTINGS) as Settings;
      const s = { ...d, ...c.settings, bw: { ...d.bw, ...(c.settings.bw ?? {}) } } as Settings;
      const t0 = performance.now();
      const r = p.run(s);
      const ms = Math.round(performance.now() - t0);
      writeFileSync(join(out, `${photo}--${c.name}.svg`), toSvg(r.doc));
      appendFileSync(join(out, 'log.txt'), `${photo} ${c.name}: ${ms} ms thresholds=${JSON.stringify(r.thresholds)} ${r.warnings.join('; ')}\n`);
    }
    p.dispose();
  }
});

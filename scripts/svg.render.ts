// Runs the full pipeline on decoded photos and writes one SVG per (photo, case).
// RGBA=a.rgba,b.rgba OUT=<dir> CASES='[{"name":"default","settings":{}}]' \
//   npx vitest run --config scripts/vitest.render.config.ts scripts/svg.render.ts
// A case's settings are merged into the defaults (bw and color merged one level deep).
// log.txt in OUT is rewritten on every run.
import { it } from 'vitest';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { loadCv } from '../src/pipeline/cv';
import { Pipeline } from '../src/pipeline/run';
import { toSvg } from '../src/export/svg';
import { readRgba, withPatch, type SettingsPatch } from './render-common';

interface Case {
  name: string;
  settings: SettingsPatch;
}

it('renders', async () => {
  const cv = await loadCv();
  const out = process.env.OUT as string;
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'log.txt'), '');
  const cases: Case[] = JSON.parse(process.env.CASES ?? '[{"name":"default","settings":{}}]');
  for (const path of (process.env.RGBA as string).split(',')) {
    const photo = basename(path, '.rgba');
    const p = new Pipeline(cv);
    p.setImage(readRgba(path));
    for (const c of cases) {
      const s = withPatch(c.settings);
      const t0 = performance.now();
      const r = p.run(s);
      const ms = Math.round(performance.now() - t0);
      writeFileSync(join(out, `${photo}--${c.name}.svg`), toSvg(r.doc));
      appendFileSync(join(out, 'log.txt'), `${photo} ${c.name}: ${ms} ms thresholds=${JSON.stringify(r.thresholds)} ${r.warnings.join('; ')}\n`);
    }
    p.dispose();
  }
});

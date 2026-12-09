// Reference renders for checking output quality (see scripts/refs/SOURCES.md).
//
//   node scripts/refs.mjs render <outDir> [extra photo ...]
//       Renders every photo in scripts/refs plus the extra photos with the default
//       settings (override with CASES, see svg.render.ts) to <outDir>/<photo>--<case>.svg/.png.
//   node scripts/refs.mjs compare <beforeDir> <afterDir> <out.png>
//       Before/after sheet: one row per render found in both folders.
//
// Typical use for a quality PR: render on main, render on the branch, compare.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const run = (cmd, args, env = {}) =>
  execFileSync(cmd, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });

function render(outDir, extra) {
  const out = resolve(outDir);
  const work = join(out, 'rgba');
  mkdirSync(work, { recursive: true });
  const photos = [
    ...readdirSync(join(here, 'refs'))
      .filter((f) => /\.(jpe?g|png)$/i.test(f))
      .map((f) => join(here, 'refs', f)),
    ...extra.map((p) => resolve(p)),
  ];
  const rgba = photos.map((p) => {
    const dst = join(work, `${basename(p, extname(p))}.rgba`);
    if (!existsSync(dst)) run('node', [join(here, 'raster.mjs'), 'decode', p, dst]);
    return dst;
  });
  run('npx', ['vitest', 'run', '--config', 'scripts/vitest.render.config.ts', 'scripts/svg.render.ts'], {
    RGBA: rgba.join(','),
    OUT: out,
  });
  run('node', [join(here, 'raster.mjs'), 'svgdir', out, '900']);
}

function compare(before, after, outPng) {
  const names = readdirSync(resolve(after))
    .filter((f) => f.endsWith('.png') && existsSync(join(resolve(before), f)))
    .sort();
  const items = names.flatMap((f) => [
    `${f.replace(/\.png$/, '')}: before=${join(resolve(before), f)}`,
    `${f.replace(/\.png$/, '')}: after=${join(resolve(after), f)}`,
  ]);
  run('node', [join(here, 'raster.mjs'), 'sheet', resolve(outPng), '2', '600', ...items]);
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'render' && args[0]) render(args[0], args.slice(1));
else if (cmd === 'compare' && args.length === 3) compare(args[0], args[1], args[2]);
else {
  console.error('usage: refs.mjs render <outDir> [photo ...] | compare <beforeDir> <afterDir> <out.png>');
  process.exit(2);
}

// Reference renders for checking output quality (see scripts/refs/SOURCES.md).
//
//   node scripts/refs.mjs render <outDir> [extra photo ...]
//       Renders every photo in scripts/refs plus the extra photos with the default
//       settings (override with CASES, see svg.render.ts) to <outDir>/<photo>--<case>.svg/.png.
//       <outDir> must be new or made by an earlier render (its old renders are replaced).
//   node scripts/refs.mjs compare <beforeDir> <afterDir> <out.png>
//       Before/after sheet: one row per render found in both folders.
//
// Typical use for a quality PR: render on main, render on the branch, compare.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const run = (cmd, args, env = {}) =>
  execFileSync(cmd, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } });

const MARKER = '.refs-render';
const RENDER_FILE = /--.*\.(svg|png)$/;

/** A new folder, or one an earlier render made: its old renders are removed, never other files. */
function prepareOut(out) {
  if (existsSync(out) && !existsSync(join(out, MARKER)) && readdirSync(out).length > 0) {
    throw new Error(`${out} is not empty and was not made by refs.mjs render: use a new folder`);
  }
  mkdirSync(join(out, 'rgba'), { recursive: true });
  writeFileSync(join(out, MARKER), '');
  for (const f of readdirSync(out)) if (RENDER_FILE.test(f)) rmSync(join(out, f));
}

/** Decodes the photo unless the cached decode came from the same file (path, size, mtime). */
function decodeCached(photo, dst) {
  const st = statSync(photo);
  const key = `${photo}\n${st.size}\n${st.mtimeMs}`;
  const keyFile = `${dst}.src`;
  if (existsSync(dst) && existsSync(keyFile) && readFileSync(keyFile, 'utf8') === key) return;
  run('node', [join(here, 'raster.mjs'), 'decode', photo, dst]);
  writeFileSync(keyFile, key);
}

function render(outDir, extra) {
  const out = resolve(outDir);
  const photos = [
    ...readdirSync(join(here, 'refs'))
      .filter((f) => /\.(jpe?g|png)$/i.test(f))
      .map((f) => join(here, 'refs', f)),
    ...extra.map((p) => resolve(p)),
  ];
  const names = photos.map((p) => basename(p, extname(p)));
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) throw new Error(`two photos are named "${dup}" (renders are named by file name): rename one`);
  prepareOut(out);
  const rgba = photos.map((p, i) => {
    const dst = join(out, 'rgba', `${names[i]}.rgba`);
    decodeCached(p, dst);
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
try {
  if (cmd === 'render' && args[0]) render(args[0], args.slice(1));
  else if (cmd === 'compare' && args.length === 3) compare(args[0], args[1], args[2]);
  else {
    console.error('usage: refs.mjs render <outDir> [photo ...] | compare <beforeDir> <afterDir> <out.png>');
    process.exit(2);
  }
} catch (e) {
  console.error(`refs.mjs: ${e.message}`);
  process.exit(1);
}

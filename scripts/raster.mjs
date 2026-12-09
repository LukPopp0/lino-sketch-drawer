// Browser-side helpers for the reference renders, run in headless Chromium via Playwright
// (already a dev dependency), so no image library is needed in Node.
//
//   node scripts/raster.mjs decode <photo> <out.rgba>        photo -> raw RGBA (EXIF applied)
//   node scripts/raster.mjs jpeg <in> <out.jpg> <longSidePx> downscaled JPEG copy (EXIF applied)
//   node scripts/raster.mjs svg <in.svg> <out.png> <widthPx>  rasterize an SVG on white
//   node scripts/raster.mjs svgdir <dir> <widthPx>             rasterize every SVG in a folder
//   node scripts/raster.mjs sheet <out.png> <cols> <cellPx> <title>=<png> ...
//                                                              contact sheet with captions
//
// .rgba layout: uint32le width, uint32le height, then width*height*4 bytes.
import { chromium } from '@playwright/test';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';

const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

function dataUrl(path, mime) {
  return `data:${mime};base64,${readFileSync(path).toString('base64')}`;
}

async function withPage(fn) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    return await fn(page);
  } finally {
    await browser.close();
  }
}

async function decode(src, out) {
  const url = dataUrl(src, MIME[extname(src).toLowerCase()] ?? 'image/jpeg');
  const { w, h, b64 } = await withPage((page) =>
    page.evaluate(async (u) => {
      const blob = await (await fetch(u)).blob();
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = c.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
      let s = '';
      for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000));
      return { w: bmp.width, h: bmp.height, b64: btoa(s) };
    }, url),
  );
  const head = Buffer.alloc(8);
  head.writeUInt32LE(w, 0);
  head.writeUInt32LE(h, 4);
  writeFileSync(out, Buffer.concat([head, Buffer.from(b64, 'base64')]));
  console.log(`${src}: ${w}x${h}`);
}

async function pngOf(page, html, width) {
  await page.setViewportSize({ width, height: 100 });
  await page.setContent(html);
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
  const height = await page.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height));
  await page.setViewportSize({ width, height });
  return page.screenshot({ fullPage: true });
}

async function svg(src, out, widthPx) {
  const w = Number(widthPx);
  const html = `<body style="margin:0;background:#fff"><img style="display:block;width:${w}px" src="${dataUrl(src, 'image/svg+xml')}"></body>`;
  writeFileSync(out, await withPage((page) => pngOf(page, html, w)));
}

async function sheet(out, cols, cellPx, items) {
  const n = Number(cols);
  const cell = Number(cellPx);
  const cells = items
    .map((it) => {
      const k = it.indexOf('=');
      const title = it.slice(0, k);
      const path = it.slice(k + 1);
      return `<figure style="margin:0;width:${cell}px"><img style="display:block;width:${cell}px" src="${dataUrl(path, 'image/png')}"><figcaption style="font:14px sans-serif;padding:4px 0 10px">${title}</figcaption></figure>`;
    })
    .join('');
  const html = `<body style="margin:0;padding:8px;background:#fff"><div style="display:grid;grid-template-columns:repeat(${n},${cell}px);gap:8px">${cells}</div></body>`;
  writeFileSync(out, await withPage((page) => pngOf(page, html, n * (cell + 8) + 8)));
}

async function svgDir(dir, widthPx) {
  const w = Number(widthPx);
  const files = readdirSync(dir).filter((f) => f.endsWith('.svg'));
  await withPage(async (page) => {
    for (const f of files) {
      const html = `<body style="margin:0;background:#fff"><img style="display:block;width:${w}px" src="${dataUrl(join(dir, f), 'image/svg+xml')}"></body>`;
      writeFileSync(join(dir, f.replace(/\.svg$/, '.png')), await pngOf(page, html, w));
    }
  });
}

async function jpeg(src, out, longSide) {
  const url = dataUrl(src, MIME[extname(src).toLowerCase()] ?? 'image/jpeg');
  const b64 = await withPage((page) =>
    page.evaluate(
      async ([u, ls]) => {
        const bmp = await createImageBitmap(await (await fetch(u)).blob(), { imageOrientation: 'from-image' });
        const k = Math.min(1, ls / Math.max(bmp.width, bmp.height));
        const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
        const ctx = c.getContext('2d');
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(bmp, 0, 0, c.width, c.height);
        const buf = new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 })).arrayBuffer());
        let s = '';
        for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
        return btoa(s);
      },
      [url, Number(longSide)],
    ),
  );
  writeFileSync(out, Buffer.from(b64, 'base64'));
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === 'jpeg') await jpeg(args[0], args[1], args[2]);
else if (cmd === 'decode') await decode(args[0], args[1]);
else if (cmd === 'svg') await svg(args[0], args[1], args[2]);
else if (cmd === 'svgdir') await svgDir(args[0], args[1]);
else if (cmd === 'sheet') await sheet(args[0], args[1], args[2], args.slice(3));
else {
  console.error('usage: raster.mjs decode|svg|sheet ...');
  process.exit(2);
}

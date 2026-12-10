// Scratch: region segmentation experiments for #34.
// RGBA=a.rgba,... OUT=dir VARIANTS='[{"name":"w1e4","ward":true,"maxCost":10000}]'
import { it } from 'vitest';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { loadCv } from '../src/pipeline/cv';
import { prepare } from '../src/pipeline/prepare';
import { otsuThresholds } from '../src/pipeline/quantize-gray';
import { cleanupLabels } from '../src/pipeline/cleanup';
import { maskFromLabels, type LabelMap } from '../src/model/mask';
import type { Layer } from '../src/model/vector';
import { crossHatch, hatchMask } from '../src/hatch/hatch';
import { hatchForDarkness, shadeTargetDarkness } from '../src/hatch/tone';
import { segmentsToStrokes, traceFills, traceOutlines } from '../src/pipeline/trace';
import { composeDoc } from '../src/pipeline/compose';
import { toSvg } from '../src/export/svg';
import { mergeRegions, sameShadeBorders, separateShades, slic, type MergeMode } from '../src/pipeline/regions';
import { encodePng } from './png';
import { readRgba, withPatch } from './render-common';

interface Variant {
  name: string;
  mode: MergeMode;
  maxCost: number;
  segPxPerMm?: number;
  stepMm?: number;
  compactness?: number;
  regionOutlines?: boolean;
  minEdge?: number;
  separate?: number;
}

it('regions', async () => {
  const cv = await loadCv();
  const out = process.env.OUT as string;
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'log.txt'), '');
  const variants: Variant[] = JSON.parse(process.env.VARIANTS as string);
  for (const path of (process.env.RGBA as string).split(',')) {
    const photo = basename(path, '.rgba');
    const s = withPatch(undefined);
    const p = prepare(cv, readRgba(path), s);
    const { pxPerMm, widthMm, heightMm, rgb } = p;
    const W = rgb.cols;
    const H = rgb.rows;
    const g = new cv.Mat();
    cv.cvtColor(rgb, g, cv.COLOR_RGB2GRAY);
    const gray = Uint8Array.from(g.data);
    g.delete();
    for (const v of variants) {
      const t0 = performance.now();
      const seg = v.segPxPerMm ?? 4;
      const sw = Math.round((W * seg) / pxPerMm);
      const sh = Math.round((H * seg) / pxPerMm);
      const small = new cv.Mat();
      cv.resize(rgb, small, new cv.Size(sw, sh), 0, 0, cv.INTER_AREA);
      const f = new cv.Mat();
      small.convertTo(f, cv.CV_32FC3, 1 / 255);
      const labM = new cv.Mat();
      cv.cvtColor(f, labM, cv.COLOR_RGB2Lab);
      const lab = Float32Array.from(labM.data32F);
      const smallRgb = Uint8Array.from(small.data);
      [small, f, labM].forEach((x) => x.delete());
      const step = (v.stepMm ?? 2) * seg;
      const sp = slic(lab, sw, sh, step, v.compactness ?? 10);
      const minSize = Math.round(4 * seg * seg); // 4 mm2
      const reg = mergeRegions(lab, sp, sw, sh, v.maxCost, minSize, v.mode);
      const ms = Math.round(performance.now() - t0);
      let nreg = 0;
      for (const r of reg) nreg = Math.max(nreg, r + 1);
      // mean colour image (small)
      const sr = new Float64Array(nreg * 3);
      const sc = new Float64Array(nreg);
      for (let i = 0; i < reg.length; i++) {
        for (let c = 0; c < 3; c++) sr[3 * reg[i] + c] += smallRgb[3 * i + c];
        sc[reg[i]]++;
      }
      const mean = new Uint8Array(reg.length * 3);
      for (let i = 0; i < reg.length; i++) for (let c = 0; c < 3; c++) mean[3 * i + c] = sr[3 * reg[i] + c] / sc[reg[i]];
      writeFileSync(join(out, `${photo}--${v.name}--regions.png`), encodePng(sw, sh, 3, mean));
      // full-res region map and region-mean gray
      const idx = new Int32Array(W * H);
      const gs = new Float64Array(nreg);
      const gc = new Float64Array(nreg);
      for (let y = 0; y < H; y++) {
        const yy = Math.min(sh - 1, Math.floor((y * sh) / H));
        for (let x = 0; x < W; x++) {
          const xx = Math.min(sw - 1, Math.floor((x * sw) / W));
          const r = reg[yy * sw + xx];
          idx[y * W + x] = r;
          gs[r] += gray[y * W + x];
          gc[r]++;
        }
      }
      const rg = new Uint8Array(W * H);
      for (let i = 0; i < rg.length; i++) rg[i] = Math.round(gs[idx[i]] / gc[idx[i]]);
      const hist = new Uint32Array(256);
      for (const x of rg) hist[x]++;
      const shades = s.bw.shades;
      const { thresholds: t } = otsuThresholds(hist, shades);
      const meanGray = new Float64Array(nreg);
      let band: Int32Array = new Int32Array(nreg);
      for (let r = 0; r < nreg; r++) {
        meanGray[r] = gs[r] / gc[r];
        let l = 0;
        while (l < t.length && meanGray[r] >= t[l]) l++;
        band[r] = l;
      }
      if (v.separate) {
        band = separateShades(reg, sw, sh, lab, meanGray, band, shades, 10 * s.minAreaMm2 * seg * seg, v.minEdge ?? 6, v.separate);
      }
      const data = new Uint8Array(rg.length);
      for (let i = 0; i < rg.length; i++) data[i] = band[idx[i]];
      const raw: LabelMap = { width: W, height: H, data, count: shades };
      const labels = cleanupLabels(cv, raw, s.minLineMm * pxPerMm, s.minAreaMm2 * pxPerMm * pxPerMm);
      const tolPx = 0.25 * s.minLineMm * pxPerMm;
      const items: Layer['items'] = traceFills(cv, maskFromLabels(labels, (l) => l === 0), pxPerMm, tolPx);
      for (let i = 1; i < shades - 1; i++) {
        const sh2 = hatchForDarkness(shadeTargetDarkness(i, shades), s.minLineMm, s.minLineMm);
        const mask = maskFromLabels(labels, (l) => l === i);
        const opts = { angleDeg: s.bw.hatchAngleDeg, spacingPx: sh2.spacingMm * pxPerMm, minLenPx: 2 * s.minLineMm * pxPerMm };
        const segs = sh2.style === 'cross' ? crossHatch(mask, { ...opts, crossAngleDeg: 90 }) : hatchMask(mask, opts);
        items.push(...segmentsToStrokes(segs, pxPerMm, sh2.widthMm));
      }
      const minAreaPx = 10 * s.minAreaMm2 * pxPerMm * pxPerMm;
      items.push(...traceOutlines(cv, labels, (l) => l > 0 && l < shades - 1, pxPerMm, s.minLineMm, tolPx, minAreaPx));
      if (v.regionOutlines !== false) {
        const bandOf = (r: number) => band[r];
        const contours = (mask: Uint8Array) => {
          const mat = new cv.Mat(sh, sw, cv.CV_8UC1);
          mat.data.set(mask);
          const cs = new cv.MatVector();
          const hi = new cv.Mat();
          cv.findContours(mat, cs, hi, cv.RETR_LIST, cv.CHAIN_APPROX_NONE);
          const res: number[][] = [];
          for (let i = 0; i < cs.size(); i++) {
            const c = cs.get(i);
            res.push(Array.from(c.data32S as Int32Array));
            c.delete();
          }
          [mat, cs, hi].forEach((x) => x.delete());
          return res;
        };
        const borders = sameShadeBorders(reg, sw, sh, 10 * s.minAreaMm2 * seg * seg, bandOf, contours, lab, v.minEdge ?? 0);
        for (const b of borders) {
          const pts = cv.matFromArray(b.points.length / 2, 1, cv.CV_32SC2, b.points);
          const ap = new cv.Mat();
          cv.approxPolyDP(pts, ap, 0.25 * s.minLineMm * seg, b.closed);
          const flat = Array.from(ap.data32S as Int32Array);
          pts.delete();
          ap.delete();
          const points: [number, number][] = [];
          for (let i = 0; i + 1 < flat.length; i += 2) points.push([(flat[i] + 0.5) / seg, (flat[i + 1] + 0.5) / seg]);
          if (points.length >= 2) items.push({ kind: 'stroke', points, widthMm: s.minLineMm, closed: b.closed });
        }
      }
      const layer: Layer = { id: 'sketch', name: 'Sketch', colorHex: '#000000', empty: false, items };
      const doc = composeDoc({ widthMm, heightMm, mirror: false, layers: [layer], registration: false });
      writeFileSync(join(out, `${photo}--${v.name}.svg`), toSvg(doc));
      appendFileSync(join(out, 'log.txt'), `${photo} ${v.name}: superpixels+merge ${ms} ms, ${nreg} regions, t=${JSON.stringify(t)}\n`);
    }
    rgb.delete();
  }
});

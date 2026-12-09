import type { CV } from './cv';
import type { Mat } from '@techstark/opencv-js';
import { DEFAULT_SETTINGS } from '../model/settings';

export interface PrepareParams {
  printWidthMm: number;
  detail: number;
  brightness: number;
  contrast: number;
  gamma: number;
  clahe: boolean;
  /** Smallest carvable line (mm); sets the size of texture the detail smoothing removes. */
  minLineMm?: number;
}

/** Odd kernel size for `px`, or 1 (no filter) below 3 px. */
function oddKernel(px: number): number {
  const k = Math.round(px);
  return k < 3 ? 1 : k % 2 === 0 ? k + 1 : k;
}

/** Working resolution the detail smoothing was tuned at; spatial sizes scale from it. */
const TUNED_PX_PER_MM = 10;

/**
 * Bilateral and low-detail median parameters for a detail level (0-100). Spatial sizes are
 * in mm (tuned at 10 px/mm), so a detail setting smooths the same physical texture at any
 * print size; the color sigma is in gray levels and does not scale.
 */
export function smoothingParams(
  detail: number,
  pxPerMm: number,
): { diameter: number; sigmaColor: number; sigmaSpace: number; passes: number; lowDetailMedian: number } {
  const d = Math.min(100, Math.max(0, detail));
  const scale = pxPerMm / TUNED_PX_PER_MM;
  const sigma = 10 + (100 - d);
  return {
    diameter: Math.max(3, Math.round((3 + (100 - d) / 10) * scale)),
    sigmaColor: sigma,
    sigmaSpace: sigma * scale,
    passes: d < 25 ? 3 : 1,
    lowDetailMedian: d < 25 ? oddKernel(0.5 * pxPerMm) : 1,
  };
}

/**
 * Median kernel (odd px, 1 = none) that removes texture finer than the carvable scale:
 * 1.5 x the minimum line at detail 0, 0.25 x at detail 100 (about 0.9 x at the default 50).
 */
export function textureKernelPx(minLinePx: number, detail: number): number {
  return oddKernel(minLinePx * (1.5 - (1.25 * detail) / 100));
}

export interface Prepared {
  rgb: Mat;
  pxPerMm: number;
  widthMm: number;
  heightMm: number;
}

const MAX_LONG_SIDE_PX = 2400;
const TARGET_PX_PER_MM = 10;

/** Alpha-composites RGBA over white straight into an RGB Mat buffer. */
function compositeOverWhite(img: ImageData, m: Mat): void {
  const n = img.width * img.height;
  const src = img.data;
  const out = m.data; // fetched once, after allocation
  for (let i = 0; i < n; i++) {
    const a = src[i * 4 + 3] / 255;
    for (let c = 0; c < 3; c++) {
      out[i * 3 + c] = Math.round(src[i * 4 + c] * a + 255 * (1 - a));
    }
  }
}

/** Returns the output of fn(m), freeing the input Mat (and the output on failure). */
function step(cv: CV, m: Mat, fn: (src: Mat, dst: Mat) => void): Mat {
  const dst = new cv.Mat();
  try {
    fn(m, dst);
  } catch (e) {
    dst.delete();
    throw e;
  }
  m.delete();
  return dst;
}

export function prepare(cv: CV, img: ImageData, p: PrepareParams): Prepared {
  const widthMm = p.printWidthMm;
  const heightMm = (p.printWidthMm * img.height) / img.width;
  const longSideMm = Math.max(widthMm, heightMm);
  const longSidePx = Math.min(MAX_LONG_SIDE_PX, TARGET_PX_PER_MM * longSideMm);
  const pxPerMm = longSidePx / longSideMm;
  const scale = longSidePx / Math.max(img.width, img.height);
  const outW = Math.max(1, Math.round(img.width * scale));
  const outH = Math.max(1, Math.round(img.height * scale));

  let m: Mat | null = new cv.Mat(img.height, img.width, cv.CV_8UC3);
  const temps: { delete(): void }[] = [];
  try {
    compositeOverWhite(img, m);

    const interp = scale < 1 ? cv.INTER_AREA : cv.INTER_LINEAR;
    m = step(cv, m, (s, d) => cv.resize(s, d, new cv.Size(outW, outH), 0, 0, interp));

    // brightness / contrast (contrast pivots on mid gray)
    const alpha = 1 + p.contrast / 100;
    const beta = 128 * (1 - alpha) + p.brightness * 1.28;
    m = step(cv, m, (s, d) => s.convertTo(d, -1, alpha, beta));

    // gamma
    if (p.gamma !== 1) {
      const lut = new cv.Mat(1, 256, cv.CV_8UC1);
      temps.push(lut);
      const lutData = lut.data;
      for (let i = 0; i < 256; i++) {
        lutData[i] = Math.round(255 * Math.pow(i / 255, 1 / p.gamma));
      }
      m = step(cv, m, (s, d) => cv.LUT(s, lut, d));
    }

    // CLAHE on the L channel
    if (p.clahe) {
      const lab = new cv.Mat();
      const planes = new cv.MatVector();
      const clahe = new cv.CLAHE(2.0, new cv.Size(8, 8));
      const l2 = new cv.Mat();
      temps.push(lab, planes, clahe, l2);
      cv.cvtColor(m, lab, cv.COLOR_RGB2Lab);
      cv.split(lab, planes);
      const l = planes.get(0);
      temps.push(l);
      clahe.apply(l, l2);
      planes.set(0, l2);
      cv.merge(planes, lab);
      m = step(cv, m, (_s, d) => cv.cvtColor(lab, d, cv.COLOR_Lab2RGB));
    }

    // detail: smoothing
    const detail = Math.min(100, Math.max(0, p.detail));
    const sp = smoothingParams(detail, pxPerMm);
    for (let i = 0; i < sp.passes; i++) {
      m = step(cv, m, (s, d) => cv.bilateralFilter(s, d, sp.diameter, sp.sigmaColor, sp.sigmaSpace));
    }
    if (sp.lowDetailMedian > 1) m = step(cv, m, (s, d) => cv.medianBlur(s, d, sp.lowDetailMedian));
    // The bilateral filter keeps strong small contrasts (specks, grass, roofs of a town), which
    // then flip between shades and print as noise. A median at the carving scale removes
    // features smaller than about the minimum line and keeps the edges of larger shapes.
    const k = textureKernelPx((p.minLineMm ?? DEFAULT_SETTINGS.minLineMm) * pxPerMm, detail);
    if (k > 1) m = step(cv, m, (s, d) => cv.medianBlur(s, d, k));

    const rgb = m;
    m = null;
    return { rgb, pxPerMm, widthMm, heightMm };
  } finally {
    if (m) m.delete();
    for (const t of temps) t.delete();
  }
}

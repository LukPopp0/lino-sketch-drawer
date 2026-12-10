// Colour regions for black and white mode (#34). The photo is split into regions of similar
// colour (SLIC superpixels, merged across soft borders) on a small Lab copy, so each region can
// get one tone: a gradient sky becomes one shade, and objects that differ from their
// surroundings in colour but not in brightness keep their shape.
import type { CV } from './cv';
import type { Mat } from '@techstark/opencv-js';

/** Working resolution of the segmentation (px per mm), at most the photo's own. */
export const SEGMENT_PX_PER_MM = 4;
/** Superpixel size (mm). */
const SUPERPIXEL_MM = 2;
/** SLIC weight of distance against colour difference. */
const COMPACTNESS = 10;
/** Neighbours merge while the mean Lab difference across their border stays below this. */
export const SOFT_BORDER = 4;
/** Regions below this area (mm2) are always merged into a neighbour. */
const MIN_REGION_MM2 = 4;
/** A border counts as a clear edge from this mean Lab contrast on. */
export const CLEAR_EDGE = 6;
/** Regions from this area (mm2) count as shapes for shade separation and border outlines. */
export const LARGE_REGION_MM2 = 20;
/** Two large neighbours that differ by this much gray must not share a shade. */
export const SEPARATE_GRAY = 10;

export interface Segmentation {
  /** Size of the region map (px at the segmentation resolution). */
  width: number;
  height: number;
  /** Region id per pixel, 0..count-1, each region 4-connected. */
  region: Int32Array;
  count: number;
  /** Lab colour per pixel (3 floats: L 0..100, a, b). */
  lab: Float32Array;
  /** Segmentation px per mm. */
  pxPerMm: number;
}

/** SLIC superpixels. lab: 3 floats per pixel. Returns a 4-connected label per pixel. */
export function slic(lab: Float32Array, w: number, h: number, step: number, compactness: number, iters = 8): Int32Array {
  const n = w * h;
  const s = Math.max(1, Math.min(step, w, h));
  const cx: number[] = [];
  const cy: number[] = [];
  const cl: number[] = [];
  const ca: number[] = [];
  const cb: number[] = [];
  for (let y = s / 2; y < h; y += s) {
    for (let x = s / 2; x < w; x += s) {
      const i = Math.floor(y) * w + Math.floor(x);
      cx.push(x);
      cy.push(y);
      cl.push(lab[3 * i]);
      ca.push(lab[3 * i + 1]);
      cb.push(lab[3 * i + 2]);
    }
  }
  const k = cx.length;
  const label = new Int32Array(n);
  const dist = new Float32Array(n);
  const wSpace = (compactness / s) ** 2;
  for (let it = 0; it < iters; it++) {
    dist.fill(Infinity);
    for (let c = 0; c < k; c++) {
      const x0 = Math.max(0, Math.floor(cx[c] - s));
      const x1 = Math.min(w, Math.ceil(cx[c] + s));
      const y0 = Math.max(0, Math.floor(cy[c] - s));
      const y1 = Math.min(h, Math.ceil(cy[c] + s));
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = y * w + x;
          const dl = lab[3 * i] - cl[c];
          const da = lab[3 * i + 1] - ca[c];
          const db = lab[3 * i + 2] - cb[c];
          const dx = x - cx[c];
          const dy = y - cy[c];
          const d = dl * dl + da * da + db * db + wSpace * (dx * dx + dy * dy);
          if (d < dist[i]) {
            dist[i] = d;
            label[i] = c;
          }
        }
      }
    }
    const sum = new Float64Array(6 * k);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const o = 6 * label[i];
        sum[o] += x;
        sum[o + 1] += y;
        sum[o + 2] += lab[3 * i];
        sum[o + 3] += lab[3 * i + 1];
        sum[o + 4] += lab[3 * i + 2];
        sum[o + 5]++;
      }
    }
    for (let c = 0; c < k; c++) {
      const cnt = sum[6 * c + 5];
      if (!cnt) continue;
      cx[c] = sum[6 * c] / cnt;
      cy[c] = sum[6 * c + 1] / cnt;
      cl[c] = sum[6 * c + 2] / cnt;
      ca[c] = sum[6 * c + 3] / cnt;
      cb[c] = sum[6 * c + 4] / cnt;
    }
  }
  return connectedRelabel(label, w, h).region;
}

/** Splits labels into 4-connected components; returns dense ids 0..count-1. */
export function connectedRelabel(label: Int32Array, w: number, h: number): { region: Int32Array; count: number } {
  const n = w * h;
  const out = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  let next = 0;
  for (let start = 0; start < n; start++) {
    if (out[start] >= 0) continue;
    const l = label[start];
    let top = 0;
    stack[top++] = start;
    out[start] = next;
    while (top > 0) {
      const i = stack[--top];
      const x = i % w;
      if (x > 0 && out[i - 1] < 0 && label[i - 1] === l) {
        out[i - 1] = next;
        stack[top++] = i - 1;
      }
      if (x < w - 1 && out[i + 1] < 0 && label[i + 1] === l) {
        out[i + 1] = next;
        stack[top++] = i + 1;
      }
      if (i >= w && out[i - w] < 0 && label[i - w] === l) {
        out[i - w] = next;
        stack[top++] = i - w;
      }
      if (i + w < n && out[i + w] < 0 && label[i + w] === l) {
        out[i + w] = next;
        stack[top++] = i + w;
      }
    }
    next++;
  }
  return { region: out, count: next };
}

/** Sum and count of the Lab difference over the pixel pairs across each border; key a * m + b, a < b. */
function borderStats(region: Int32Array, w: number, h: number, lab: Float32Array, m: number): Map<number, [number, number]> {
  const stats = new Map<number, [number, number]>();
  const add = (i: number, j: number) => {
    const a = region[i];
    const b = region[j];
    if (a === b) return;
    const key = a < b ? a * m + b : b * m + a;
    const dl = lab[3 * i] - lab[3 * j];
    const da = lab[3 * i + 1] - lab[3 * j + 1];
    const db = lab[3 * i + 2] - lab[3 * j + 2];
    const d = Math.sqrt(dl * dl + da * da + db * db);
    const e = stats.get(key);
    if (e) {
      e[0] += d;
      e[1]++;
    } else stats.set(key, [d, 1]);
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x + 1 < w) add(i, i + 1);
      if (y + 1 < h) add(i, i + w);
    }
  }
  return stats;
}

/** Mean Lab contrast across each border between two regions; key a * m + b with a < b. */
export function borderContrast(region: Int32Array, w: number, h: number, lab: Float32Array, m: number): Map<number, number> {
  const out = new Map<number, number>();
  for (const [k, [s, c]] of borderStats(region, w, h, lab, m)) out.set(k, s / c);
  return out;
}

/**
 * Merges neighbouring regions, softest border first, while the mean Lab difference across the
 * shared border stays below maxEdge. A smooth gradient has no edge, so a gradient sky becomes
 * one region; a real object edge stops the merge. Regions smaller than minSize px always merge
 * (into the neighbour with the softest border).
 */
export function mergeRegions(
  lab: Float32Array,
  label: Int32Array,
  w: number,
  h: number,
  maxEdge: number,
  minSize: number,
): { region: Int32Array; count: number } {
  let m = 0;
  for (const l of label) m = Math.max(m, l + 1);
  const size = new Float64Array(m);
  for (const l of label) size[l]++;
  // edges[a]: neighbour -> [sum of pair differences, number of pairs] (kept symmetric)
  const edges: Map<number, [number, number]>[] = Array.from({ length: m }, () => new Map());
  for (const [key, [s, c]] of borderStats(label, w, h, lab, m)) {
    const a = Math.floor(key / m);
    const b = key % m;
    edges[a].set(b, [s, c]);
    edges[b].set(a, [s, c]);
  }
  type Entry = [cost: number, a: number, b: number, stampA: number, stampB: number];
  const stamp = new Int32Array(m);
  const heap: Entry[] = [];
  const push = (e: Entry) => {
    heap.push(e);
    let i = heap.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p][0] <= heap[i][0]) break;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = (): Entry => {
    const top = heap[0];
    const last = heap.pop() as Entry;
    if (heap.length) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let s = i;
        if (l < heap.length && heap[l][0] < heap[s][0]) s = l;
        if (r < heap.length && heap[r][0] < heap[s][0]) s = r;
        if (s === i) break;
        [heap[s], heap[i]] = [heap[i], heap[s]];
        i = s;
      }
    }
    return top;
  };
  // Small regions sort before every normal pair, so they always merge.
  const cost = (a: number, b: number) => {
    const [s, c] = edges[a].get(b) as [number, number];
    const edge = s / c;
    return Math.min(size[a], size[b]) < minSize ? edge - 1e9 : edge;
  };
  const parent = new Int32Array(m);
  for (let i = 0; i < m; i++) parent[i] = i;
  const alive = new Uint8Array(m).fill(1);
  for (let a = 0; a < m; a++) for (const b of edges[a].keys()) if (a < b) push([cost(a, b), a, b, 0, 0]);
  while (heap.length) {
    const [c, a, b, sa, sb] = pop();
    if (!alive[a] || !alive[b] || stamp[a] !== sa || stamp[b] !== sb) continue;
    if (c > maxEdge) break;
    // Merge b into a.
    size[a] += size[b];
    alive[b] = 0;
    parent[b] = a;
    for (const [x, eb] of edges[b]) {
      if (x === a) continue;
      const ea = edges[a].get(x);
      const merged: [number, number] = ea ? [ea[0] + eb[0], ea[1] + eb[1]] : [eb[0], eb[1]];
      edges[a].set(x, merged);
      edges[x].delete(b);
      edges[x].set(a, [merged[0], merged[1]]);
    }
    edges[a].delete(b);
    edges[b].clear();
    stamp[a]++;
    for (const x of edges[a].keys()) push([cost(a, x), a, x, stamp[a], stamp[x]]);
  }
  const find = (x: number) => {
    while (parent[x] !== x) x = parent[x];
    return x;
  };
  const out = new Int32Array(label.length);
  for (let i = 0; i < label.length; i++) out[i] = find(label[i]);
  return connectedRelabel(out, w, h);
}

/** Splits an RGB photo into colour regions on a small Lab copy (see the file comment). */
export function segmentRegions(cv: CV, rgb: Mat, pxPerMm: number): Segmentation {
  const seg = Math.min(SEGMENT_PX_PER_MM, pxPerMm);
  const w = Math.max(1, Math.round((rgb.cols * seg) / pxPerMm));
  const h = Math.max(1, Math.round((rgb.rows * seg) / pxPerMm));
  const small = new cv.Mat();
  const f = new cv.Mat();
  const labMat = new cv.Mat();
  let lab: Float32Array;
  try {
    cv.resize(rgb, small, new cv.Size(w, h), 0, 0, cv.INTER_AREA);
    small.convertTo(f, cv.CV_32FC3, 1 / 255);
    cv.cvtColor(f, labMat, cv.COLOR_RGB2Lab);
    lab = Float32Array.from(labMat.data32F); // copied after the cv calls (heap may have grown)
  } finally {
    small.delete();
    f.delete();
    labMat.delete();
  }
  const superpixels = slic(lab, w, h, SUPERPIXEL_MM * seg, COMPACTNESS);
  const { region, count } = mergeRegions(lab, superpixels, w, h, SOFT_BORDER, MIN_REGION_MM2 * seg * seg);
  return { width: w, height: h, region, count, lab, pxPerMm: seg };
}

/**
 * Keeps neighbouring shapes apart in tone: when two large regions meet at a clear edge but got
 * the same shade although their mean grays differ by at least minGrayDiff, the darker one moves
 * one shade darker. Nothing moves lighter (that would lose its contrast to lighter neighbours);
 * a pair that is already the darkest shade keeps it and gets a border outline instead.
 * Each region moves at most once; pairs with the largest gray difference go first.
 */
export function separateShades(
  sg: Segmentation,
  meanGray: Float64Array,
  band: Int32Array,
  minArea: number,
  minEdge: number,
  minGrayDiff: number,
): Int32Array {
  const m = sg.count;
  const area = new Int32Array(m);
  for (const r of sg.region) area[r]++;
  const pairs: [number, number, number][] = [];
  for (const [key, c] of borderContrast(sg.region, sg.width, sg.height, sg.lab, m)) {
    const a = Math.floor(key / m);
    const b = key % m;
    if (c < minEdge || area[a] < minArea || area[b] < minArea || band[a] !== band[b]) continue;
    const d = Math.abs(meanGray[a] - meanGray[b]);
    if (d >= minGrayDiff) pairs.push([d, a, b]);
  }
  pairs.sort((p, q) => q[0] - p[0]);
  const out = Int32Array.from(band);
  const moved = new Uint8Array(m);
  for (const [, a, b] of pairs) {
    if (out[a] !== out[b]) continue;
    const dark = meanGray[a] < meanGray[b] ? a : b;
    if (!moved[dark] && out[dark] > 0) {
      out[dark]--;
      moved[dark] = 1;
    }
  }
  return out;
}

/**
 * Border runs between large regions that share a shade and meet at a clear edge: neither the
 * shade outlines nor a fill edge shows those. Each border is drawn once, by the region with the
 * lower id; the image border is left out. Solid black (shade 0) gets none: a black line on a
 * black fill would not show. `contours` traces a 0/1 mask of the region map and
 * returns flat [x0, y0, ...] px point lists. Returns polylines in region-map px.
 */
export function sameShadeBorders(
  sg: Segmentation,
  band: Int32Array,
  minArea: number,
  minEdge: number,
  contours: (mask: Uint8Array) => number[][],
): { points: number[]; closed: boolean }[] {
  const { width: w, height: h, region, count: m } = sg;
  const area = new Int32Array(m);
  for (const r of region) area[r]++;
  const contrast = borderContrast(region, w, h, sg.lab, m);
  const big = (r: number) => area[r] >= minArea;
  const drawn = (a: number, b: number) =>
    b > a && band[a] > 0 && big(b) && band[a] === band[b] && (contrast.get(a * m + b) ?? 0) >= minEdge;
  const owners = new Set<number>();
  for (const key of contrast.keys()) {
    const a = Math.floor(key / m);
    if (big(a) && drawn(a, key % m)) owners.add(a);
  }
  const out: { points: number[]; closed: boolean }[] = [];
  for (const r of owners) {
    const keep = (x: number, y: number) => {
      if (x <= 0 || y <= 0 || x >= w - 1 || y >= h - 1) return false;
      const i = y * w + x;
      return drawn(r, region[i - 1]) || drawn(r, region[i + 1]) || drawn(r, region[i - w]) || drawn(r, region[i + w]);
    };
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < mask.length; i++) mask[i] = region[i] === r ? 1 : 0;
    for (const flat of contours(mask)) {
      const n = flat.length / 2;
      if (n < 3) continue;
      const kept = Array.from({ length: n }, (_, i) => keep(flat[2 * i], flat[2 * i + 1]));
      if (!kept.some(Boolean)) continue;
      if (kept.every(Boolean)) {
        out.push({ points: flat, closed: true });
        continue;
      }
      const first = kept.indexOf(false);
      let run: number[] = [];
      const flush = () => {
        if (run.length >= 6) out.push({ points: run, closed: false });
        run = [];
      };
      for (let k = 1; k <= n; k++) {
        const i = (first + k) % n;
        if (kept[i]) run.push(flat[2 * i], flat[2 * i + 1]);
        else flush();
      }
      flush();
    }
  }
  return out;
}

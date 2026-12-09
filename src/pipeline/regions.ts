// Colour-aware region segmentation (prototype for #34): SLIC superpixels in Lab, then
// size-weighted (Ward) merging of neighbouring regions. Plain TypeScript on typed arrays.

/** SLIC superpixels. lab: 3 floats per pixel. Returns a label per pixel (0..k-1, connected). */
export function slic(lab: Float32Array, w: number, h: number, step: number, compactness: number, iters = 8): Int32Array {
  const n = w * h;
  const cx: number[] = [];
  const cy: number[] = [];
  const cl: number[] = [];
  const ca: number[] = [];
  const cb: number[] = [];
  for (let y = step / 2; y < h; y += step) {
    for (let x = step / 2; x < w; x += step) {
      const i = Math.floor(y) * w + Math.floor(x);
      cx.push(x);
      cy.push(y);
      cl.push(lab[3 * i]);
      ca.push(lab[3 * i + 1]);
      cb.push(lab[3 * i + 2]);
    }
  }
  const k = cx.length;
  const label = new Int32Array(n).fill(-1);
  const dist = new Float32Array(n);
  const wSpace = (compactness / step) ** 2;
  for (let it = 0; it < iters; it++) {
    dist.fill(Infinity);
    for (let c = 0; c < k; c++) {
      const x0 = Math.max(0, Math.floor(cx[c] - step));
      const x1 = Math.min(w, Math.ceil(cx[c] + step));
      const y0 = Math.max(0, Math.floor(cy[c] - step));
      const y1 = Math.min(h, Math.ceil(cy[c] + step));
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
    const sx = new Float64Array(k);
    const sy = new Float64Array(k);
    const sl = new Float64Array(k);
    const sa = new Float64Array(k);
    const sb = new Float64Array(k);
    const cnt = new Float64Array(k);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const c = label[i];
        if (c < 0) continue;
        sx[c] += x;
        sy[c] += y;
        sl[c] += lab[3 * i];
        sa[c] += lab[3 * i + 1];
        sb[c] += lab[3 * i + 2];
        cnt[c]++;
      }
    }
    for (let c = 0; c < k; c++) {
      if (!cnt[c]) continue;
      cx[c] = sx[c] / cnt[c];
      cy[c] = sy[c] / cnt[c];
      cl[c] = sl[c] / cnt[c];
      ca[c] = sa[c] / cnt[c];
      cb[c] = sb[c] / cnt[c];
    }
  }
  return connectedRelabel(label, w, h);
}

/** Splits labels into 4-connected components; returns dense ids 0..m-1. */
export function connectedRelabel(label: Int32Array, w: number, h: number): Int32Array {
  const n = w * h;
  const out = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  let next = 0;
  for (let s = 0; s < n; s++) {
    if (out[s] >= 0) continue;
    const l = label[s];
    let top = 0;
    stack[top++] = s;
    out[s] = next;
    while (top > 0) {
      const i = stack[--top];
      const x = i % w;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w];
      for (const j of nb) {
        if (j < 0 || j >= n || out[j] >= 0 || label[j] !== l) continue;
        out[j] = next;
        stack[top++] = j;
      }
    }
    next++;
  }
  return out;
}

export type MergeMode = 'ward' | 'mean' | 'edge' | 'edgemean';

/**
 * Greedy merging of adjacent regions, cheapest pair first, while the cost stays below maxCost.
 * Regions smaller than minSize always merge first (into their cheapest neighbour).
 * - ward: n1 n2 / (n1 + n2) |mu1 - mu2|^2 (Lab)
 * - mean: |mu1 - mu2|
 * - edge: mean Lab difference of the pixel pairs across the shared border (a smooth gradient
 *   has no edge, so a gradient sky merges into one region; a real object edge stops it)
 * - edgemean: max(edge, mean / 3), so very different regions do not merge through a soft edge
 */
export function mergeRegions(
  lab: Float32Array,
  label: Int32Array,
  w: number,
  h: number,
  maxCost: number,
  minSize: number,
  mode: MergeMode = 'edge',
): Int32Array {
  let m = 0;
  for (const l of label) m = Math.max(m, l + 1);
  const n = new Float64Array(m);
  const sL = new Float64Array(m);
  const sA = new Float64Array(m);
  const sB = new Float64Array(m);
  for (let i = 0; i < label.length; i++) {
    const r = label[i];
    n[r]++;
    sL[r] += lab[3 * i];
    sA[r] += lab[3 * i + 1];
    sB[r] += lab[3 * i + 2];
  }
  // edges[a]: neighbour -> [sum of pair differences across the border, number of pairs]
  const edges: Map<number, [number, number]>[] = Array.from({ length: m }, () => new Map());
  const pair = (i: number, j: number) => {
    const a = label[i];
    const b = label[j];
    if (a === b) return;
    const dl = lab[3 * i] - lab[3 * j];
    const da = lab[3 * i + 1] - lab[3 * j + 1];
    const db = lab[3 * i + 2] - lab[3 * j + 2];
    const d = Math.sqrt(dl * dl + da * da + db * db);
    for (const [x, y] of [
      [a, b],
      [b, a],
    ]) {
      const e = edges[x].get(y);
      if (e) {
        e[0] += d;
        e[1]++;
      } else edges[x].set(y, [d, 1]);
    }
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (x + 1 < w) pair(i, i + 1);
      if (y + 1 < h) pair(i, i + w);
    }
  }
  const parent = new Int32Array(m);
  for (let i = 0; i < m; i++) parent[i] = i;
  const alive = new Uint8Array(m).fill(1);
  const cost = (a: number, b: number) => {
    const dl = sL[a] / n[a] - sL[b] / n[b];
    const da = sA[a] / n[a] - sA[b] / n[b];
    const db = sB[a] / n[a] - sB[b] / n[b];
    const d2 = dl * dl + da * da + db * db;
    if (mode === 'ward') return ((n[a] * n[b]) / (n[a] + n[b])) * d2;
    if (mode === 'mean') return Math.sqrt(d2);
    const e = edges[a].get(b) as [number, number];
    const edge = e[0] / e[1];
    return mode === 'edge' ? edge : Math.max(edge, Math.sqrt(d2) / 3);
  };
  type Entry = [number, number, number, number, number];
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
        let s2 = i;
        if (l < heap.length && heap[l][0] < heap[s2][0]) s2 = l;
        if (r < heap.length && heap[r][0] < heap[s2][0]) s2 = r;
        if (s2 === i) break;
        [heap[s2], heap[i]] = [heap[i], heap[s2]];
        i = s2;
      }
    }
    return top;
  };
  const keyed = (a: number, b: number) => {
    const c = cost(a, b);
    return Math.min(n[a], n[b]) < minSize ? c - 1e12 : c;
  };
  for (let a = 0; a < m; a++) for (const b of edges[a].keys()) if (a < b) push([keyed(a, b), a, b, 0, 0]);
  while (heap.length) {
    const [c, a, b, sa, sb] = pop();
    if (!alive[a] || !alive[b] || stamp[a] !== sa || stamp[b] !== sb) continue;
    if (c > maxCost) break;
    n[a] += n[b];
    sL[a] += sL[b];
    sA[a] += sA[b];
    sB[a] += sB[b];
    alive[b] = 0;
    parent[b] = a;
    for (const [x, eb] of edges[b]) {
      if (x === a) continue;
      const ex = edges[x];
      ex.delete(b);
      const ea = edges[a].get(x);
      if (ea) {
        ea[0] += eb[0];
        ea[1] += eb[1];
        ex.set(a, ea.slice() as [number, number]);
      } else {
        edges[a].set(x, [eb[0], eb[1]]);
        ex.set(a, [eb[0], eb[1]]);
      }
    }
    edges[a].delete(b);
    edges[b].clear();
    stamp[a]++;
    for (const x of edges[a].keys()) {
      // keep both directions in step (edge stats are symmetric)
      edges[x].set(a, (edges[a].get(x) as [number, number]).slice() as [number, number]);
      stamp[x]++;
      for (const y of edges[x].keys()) push([keyed(x, y), x, y, stamp[x], stamp[y]]);
    }
  }
  const find = (x: number) => {
    while (parent[x] !== x) x = parent[x];
    return x;
  };
  const out = new Int32Array(label.length);
  for (let i = 0; i < label.length; i++) out[i] = find(label[i]);
  return connectedRelabel(out, w, h);
}

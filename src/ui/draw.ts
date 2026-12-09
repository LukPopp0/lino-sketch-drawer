import type { Layer, Pt, SketchDoc, StrokeLine } from '../model/vector';

/** Paths in mm, built once per layer (or marks list) and reused while panning and zooming. */
interface Paths {
  fills: Path2D[];
  strokes: { widthMm: number; path: Path2D }[];
}

const cache = new WeakMap<Layer | StrokeLine[], Paths>();

function addPolyline(path: Path2D, points: Pt[], close: boolean): void {
  points.forEach(([x, y], i) => (i === 0 ? path.moveTo(x, y) : path.lineTo(x, y)));
  if (close) path.closePath();
}

function build(items: Layer['items']): Paths {
  const fills: Path2D[] = [];
  const byWidth = new Map<number, Path2D>();
  for (const item of items) {
    if (item.kind === 'fill') {
      const path = new Path2D();
      for (const ring of item.rings) addPolyline(path, ring, true);
      fills.push(path);
      continue;
    }
    if (item.points.length < 2) continue;
    let path = byWidth.get(item.widthMm);
    if (!path) byWidth.set(item.widthMm, (path = new Path2D()));
    addPolyline(path, item.points, item.closed);
  }
  return { fills, strokes: [...byWidth].map(([widthMm, path]) => ({ widthMm, path })) };
}

function paths(key: Layer | StrokeLine[], items: Layer['items']): Paths {
  let p = cache.get(key);
  if (!p) cache.set(key, (p = build(items)));
  return p;
}

function drawPaths(ctx: CanvasRenderingContext2D, p: Paths, color: string): void {
  ctx.fillStyle = color;
  for (const f of p.fills) ctx.fill(f, 'evenodd');
  ctx.strokeStyle = color;
  for (const s of p.strokes) {
    ctx.lineWidth = s.widthMm; // in mm: the context is scaled to px per mm
    ctx.stroke(s.path);
  }
}

/**
 * Draws a sketch with its origin at the current context origin, pxPerMm canvas units per mm:
 * the paper (white unless given; null leaves it out, for overlays), then each layer in print
 * order (fills even-odd, strokes at their width, so lineWidth = widthMm * pxPerMm on the
 * canvas), then registration marks.
 */
export function drawSketch(
  ctx: CanvasRenderingContext2D,
  doc: SketchDoc,
  pxPerMm: number,
  opts: { paper?: string | null } = {},
): void {
  const paper = opts.paper === undefined ? '#ffffff' : opts.paper;
  ctx.save();
  ctx.scale(pxPerMm, pxPerMm);
  if (paper !== null) {
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, doc.widthMm, doc.heightMm);
  }
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  for (const layer of doc.layers) {
    if (!layer.empty) drawPaths(ctx, paths(layer, layer.items), layer.colorHex);
  }
  drawPaths(ctx, paths(doc.marks, doc.marks), '#000000');
  ctx.restore();
}

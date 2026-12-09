import type { Pt, SketchDoc, StrokeLine } from '../model/vector';

function addPolyline(path: Path2D, points: Pt[], close: boolean, s: number): void {
  points.forEach(([x, y], i) => (i === 0 ? path.moveTo(x * s, y * s) : path.lineTo(x * s, y * s)));
  if (close) path.closePath();
}

/** Strokes lines in one pass per line width. */
function strokeLines(ctx: CanvasRenderingContext2D, lines: StrokeLine[], color: string, s: number): void {
  const byWidth = new Map<number, Path2D>();
  for (const line of lines) {
    if (line.points.length < 2) continue;
    let path = byWidth.get(line.widthMm);
    if (!path) byWidth.set(line.widthMm, (path = new Path2D()));
    addPolyline(path, line.points, line.closed, s);
  }
  ctx.strokeStyle = color;
  for (const [widthMm, path] of byWidth) {
    ctx.lineWidth = widthMm * s;
    ctx.stroke(path);
  }
}

/**
 * Draws a sketch with its origin at the context origin, pxPerMm canvas units per mm:
 * white paper, then each layer in print order (fills even-odd, strokes at their width),
 * then registration marks. With paper = false the paper is left out (for overlays).
 */
export function drawSketch(
  ctx: CanvasRenderingContext2D,
  doc: SketchDoc,
  pxPerMm: number,
  opts: { paper?: boolean } = {},
): void {
  const s = pxPerMm;
  ctx.save();
  if (opts.paper ?? true) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, doc.widthMm * s, doc.heightMm * s);
  }
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';
  for (const layer of doc.layers) {
    if (layer.empty) continue;
    ctx.fillStyle = layer.colorHex;
    const strokes: StrokeLine[] = [];
    for (const item of layer.items) {
      if (item.kind === 'stroke') {
        strokes.push(item);
        continue;
      }
      const path = new Path2D();
      for (const ring of item.rings) addPolyline(path, ring, true, s);
      ctx.fill(path, 'evenodd');
    }
    strokeLines(ctx, strokes, layer.colorHex, s);
  }
  strokeLines(ctx, doc.marks, '#000000', s);
  ctx.restore();
}

import { jsPDF } from 'jspdf';
import { hexToRgb } from '../model/color';
import type { Layer, Pt, SketchDoc, StrokeLine } from '../model/vector';

const MARGIN_MM = 10;

type PathOp = { op: 'm' | 'l'; c: [number, number] } | { op: 'h' };

function pathOps(points: Pt[], close: boolean, offset: number): PathOp[] {
  const ops: PathOp[] = points.map(([x, y], i) => ({ op: i === 0 ? 'm' : 'l', c: [x + offset, y + offset] }));
  if (close) ops.push({ op: 'h' });
  return ops;
}

function drawStroke(pdf: jsPDF, line: StrokeLine, hex: string): void {
  if (line.points.length < 2) return;
  const [r, g, b] = hexToRgb(hex);
  pdf.setDrawColor(r, g, b);
  pdf.setLineWidth(line.widthMm);
  pdf.path(pathOps(line.points, line.closed, MARGIN_MM));
  pdf.stroke();
}

function drawLayer(pdf: jsPDF, layer: Layer): void {
  const [r, g, b] = hexToRgb(layer.colorHex);
  pdf.setFillColor(r, g, b);
  for (const item of layer.items) {
    if (item.kind === 'stroke') {
      drawStroke(pdf, item, layer.colorHex);
    } else {
      const ops = item.rings.flatMap((ring) => pathOps(ring, true, MARGIN_MM));
      if (ops.length === 0) continue;
      pdf.path(ops);
      pdf.fillEvenOdd();
    }
  }
}

function drawPage(pdf: jsPDF, layers: Layer[], marks: StrokeLine[]): void {
  for (const layer of layers) drawLayer(pdf, layer);
  for (const mark of marks) drawStroke(pdf, mark, '#000000');
}

export function toPdf(doc: SketchDoc): Uint8Array {
  const pageW = doc.widthMm + 2 * MARGIN_MM;
  const pageH = doc.heightMm + 2 * MARGIN_MM;
  const format: [number, number] = [pageW, pageH];
  // jsPDF swaps the format when the orientation does not match, so pick the matching one.
  const orientation = pageW > pageH ? 'landscape' : 'portrait';
  const pdf = new jsPDF({ unit: 'mm', format, orientation });
  pdf.setLineCap('butt');
  pdf.setLineJoin('miter');

  const layers = doc.layers.filter((l) => !l.empty);
  const singlePage = doc.marks.length === 0 && layers.length <= 1;
  drawPage(pdf, layers, doc.marks);
  if (!singlePage) {
    for (const layer of layers) {
      pdf.addPage(format, orientation);
      drawPage(pdf, [layer], doc.marks);
    }
  }
  return new Uint8Array(pdf.output('arraybuffer'));
}

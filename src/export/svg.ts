import type { FillShape, Layer, Pt, SketchDoc, StrokeLine } from '../model/vector';

const MARGIN_MM = 10;

/** Up to 3 decimals, trailing zeros stripped, never "-0". */
function num(v: number): string {
  const s = v.toFixed(3).replace(/\.?0+$/, '');
  return s === '-0' || s === '' ? '0' : s;
}

function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function pointList(points: Pt[]): string {
  return points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${num(x)} ${num(y)}`).join(' ');
}

function fillPath(shape: FillShape, color: string): string {
  const d = shape.rings.map((ring) => `${pointList(ring)} Z`).join(' ');
  return `<path fill="${color}" fill-rule="evenodd" d="${d}"/>`;
}

function strokePath(line: StrokeLine, color: string): string {
  const d = pointList(line.points) + (line.closed ? ' Z' : '');
  return `<path fill="none" stroke="${color}" stroke-width="${num(line.widthMm)}" stroke-linecap="butt" d="${d}"/>`;
}

function group(id: string, label: string, body: string[]): string {
  return [
    `<g id="${xmlEscape(id)}" inkscape:groupmode="layer" inkscape:label="${xmlEscape(label)}">`,
    ...body,
    '</g>',
  ].join('\n');
}

function layerGroup(layer: Layer): string {
  const body = layer.items.map((it) => (it.kind === 'fill' ? fillPath(it, layer.colorHex) : strokePath(it, layer.colorHex)));
  return group(layer.id, layer.name, body);
}

export function toSvg(doc: SketchDoc): string {
  const margin = doc.marks.length > 0 ? MARGIN_MM : 0;
  const w = doc.widthMm + 2 * margin;
  const h = doc.heightMm + 2 * margin;
  const groups = doc.layers.filter((l) => !l.empty).map(layerGroup);
  if (doc.marks.length > 0) {
    groups.push(group('registration', 'Registration', doc.marks.map((m) => strokePath(m, '#000000'))));
  }
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${num(w)}mm" height="${num(h)}mm" viewBox="${num(-margin)} ${num(-margin)} ${num(w)} ${num(h)}">`,
    ...groups,
    '</svg>',
    '',
  ].join('\n');
}

export function exportFileName(ext: 'svg' | 'pdf', date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const day = `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}`;
  return `lino-sketch-${day}-${p(date.getHours())}${p(date.getMinutes())}.${ext}`;
}

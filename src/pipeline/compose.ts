import type { FillShape, Layer, Pt, SketchDoc, StrokeLine } from '../model/vector';

const MARK_OFFSET_MM = 6;
const MARK_HALF_ARM_MM = 3;
const MARK_WIDTH_MM = 0.3;

function registrationMarks(widthMm: number, heightMm: number): StrokeLine[] {
  const centers: Pt[] = [
    [-MARK_OFFSET_MM, -MARK_OFFSET_MM],
    [widthMm + MARK_OFFSET_MM, -MARK_OFFSET_MM],
    [-MARK_OFFSET_MM, heightMm + MARK_OFFSET_MM],
    [widthMm + MARK_OFFSET_MM, heightMm + MARK_OFFSET_MM],
  ];
  const line = (a: Pt, b: Pt): StrokeLine => ({
    kind: 'stroke',
    points: [a, b],
    widthMm: MARK_WIDTH_MM,
    closed: false,
  });
  const marks: StrokeLine[] = [];
  for (const [cx, cy] of centers) {
    marks.push(line([cx - MARK_HALF_ARM_MM, cy], [cx + MARK_HALF_ARM_MM, cy]));
    marks.push(line([cx, cy - MARK_HALF_ARM_MM], [cx, cy + MARK_HALF_ARM_MM]));
  }
  return marks;
}

function mirrorItem<T extends FillShape | StrokeLine>(item: T, widthMm: number): T {
  const flip = (p: Pt): Pt => [widthMm - p[0], p[1]];
  if (item.kind === 'fill') {
    return { ...item, rings: item.rings.map((r) => r.map(flip)) };
  }
  return { ...item, points: item.points.map(flip) };
}

/** Builds a SketchDoc from layers, optionally mirrored and with registration marks. */
export function composeDoc(p: {
  widthMm: number;
  heightMm: number;
  layers: Layer[];
  mirror: boolean;
  registration: boolean;
}): SketchDoc {
  const { widthMm, heightMm } = p;
  let layers = p.layers.map((l) => ({ ...l, items: [...l.items] }));
  let marks = p.registration ? registrationMarks(widthMm, heightMm) : [];
  if (p.mirror) {
    layers = layers.map((l) => ({ ...l, items: l.items.map((it) => mirrorItem(it, widthMm)) }));
    marks = marks.map((m) => mirrorItem(m, widthMm));
  }
  return { widthMm, heightMm, layers, marks };
}

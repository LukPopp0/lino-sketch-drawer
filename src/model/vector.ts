export type Pt = [number, number]; // mm, origin top-left
export interface FillShape {
  kind: 'fill';
  rings: Pt[][]; // even-odd
}
export interface StrokeLine {
  kind: 'stroke';
  points: Pt[];
  widthMm: number;
  closed: boolean;
}
export interface Layer {
  id: string;
  name: string;
  colorHex: string;
  items: (FillShape | StrokeLine)[];
  empty: boolean;
}
export interface SketchDoc {
  widthMm: number;
  heightMm: number;
  layers: Layer[];
  marks: StrokeLine[];
}

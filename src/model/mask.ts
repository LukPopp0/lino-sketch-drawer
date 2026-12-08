export interface Mask {
  width: number;
  height: number;
  data: Uint8Array; // 1 = inside
}
export interface LabelMap {
  width: number;
  height: number;
  data: Uint8Array;
  count: number;
}

export function maskFromLabels(map: LabelMap, pred: (label: number) => boolean): Mask {
  const data = new Uint8Array(map.data.length);
  for (let i = 0; i < data.length; i++) data[i] = pred(map.data[i]) ? 1 : 0;
  return { width: map.width, height: map.height, data };
}

export function maskArea(m: Mask): number {
  let n = 0;
  for (let i = 0; i < m.data.length; i++) if (m.data[i]) n++;
  return n;
}

// Shared by the *.render.ts scripts.
import { readFileSync } from 'node:fs';
import { DEFAULT_SETTINGS, type Settings } from '../src/model/settings';

/** Settings override as JSON: top-level fields replace, `bw` and `color` merge one level deep. */
export type SettingsPatch = Partial<Omit<Settings, 'bw' | 'color'>> & {
  bw?: Partial<Settings['bw']>;
  color?: Partial<Settings['color']>;
};

export function withPatch(patch: SettingsPatch | undefined): Settings {
  const d = structuredClone(DEFAULT_SETTINGS) as Settings;
  const p = patch ?? {};
  return { ...d, ...p, bw: { ...d.bw, ...(p.bw ?? {}) }, color: { ...d.color, ...(p.color ?? {}) } };
}

/** Reads a file written by `raster.mjs decode`: uint32le width, uint32le height, RGBA bytes. */
export function readRgba(path: string): ImageData {
  const b = readFileSync(path);
  const width = b.readUInt32LE(0);
  const height = b.readUInt32LE(4);
  const data = new Uint8ClampedArray(b.buffer, b.byteOffset + 8, width * height * 4);
  return { width, height, data, colorSpace: 'srgb' } as ImageData;
}

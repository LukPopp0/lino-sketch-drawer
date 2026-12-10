export type Mode = 'bw' | 'color';
export type HatchStyle = 'parallel' | 'cross';
export interface ShadeSetting {
  style: HatchStyle;
  spacingMm: number;
  widthMm: number;
  auto: boolean;
}
export interface Swatch {
  hex: string;
  locked: boolean;
}
export interface Settings {
  mode: Mode;
  printWidthMm: number;
  detail: number;
  brightness: number; // -100..100
  contrast: number; // -100..100
  gamma: number; // 0.3..3
  clahe: boolean;
  minLineMm: number;
  minAreaMm2: number;
  outlines: boolean;
  mirror: boolean;
  bw: {
    shades: number;
    thresholds: number[] | null;
    shadeSettings: ShadeSetting[];
    hatchAngleDeg: number;
    crossAngleDeg: 90 | 60;
    /** Colour regions: one tone per region of similar colour (see pipeline/regions.ts). */
    regions: boolean;
  };
  color: {
    count: number;
    paperHex: string;
    swatches: Swatch[];
    layerExport: 'separate' | 'reduction';
    order: number[];
  };
}

const DEFAULT_SHADE: ShadeSetting = { style: 'parallel', spacingMm: 2, widthMm: 0.8, auto: true };
const DEFAULT_SWATCH: Swatch = { hex: '#000000', locked: false };

function defaultOrder(n: number): number[] {
  return Array.from({ length: n }, (_, i) => i);
}

function buildDefaults(): Settings {
  return {
    mode: 'bw',
    printWidthMm: 150,
    detail: 50,
    brightness: 0,
    contrast: 0,
    gamma: 1,
    clahe: false,
    minLineMm: 0.8,
    minAreaMm2: 2,
    outlines: true,
    mirror: false,
    bw: {
      shades: 4,
      thresholds: null,
      shadeSettings: Array.from({ length: 4 }, () => ({ ...DEFAULT_SHADE })),
      hatchAngleDeg: 45,
      crossAngleDeg: 90,
      regions: true,
    },
    color: {
      count: 3,
      paperHex: '#ffffff',
      swatches: Array.from({ length: 3 }, () => ({ ...DEFAULT_SWATCH })),
      layerExport: 'separate',
      order: defaultOrder(3),
    },
  };
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    for (const v of Object.values(o)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
}

export const DEFAULT_SETTINGS: Settings = deepFreeze(buildDefaults());

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function num(v: unknown, min: number, max: number, def: number, int = false): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return def;
  const n = int ? Math.round(v) : v;
  return Math.min(max, Math.max(min, n));
}

function bool(v: unknown, def: boolean): boolean {
  return typeof v === 'boolean' ? v : def;
}

function hex(v: unknown, def: string): string {
  return typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : def;
}

function shade(v: unknown): ShadeSetting {
  const o = isObj(v) ? v : {};
  const d = DEFAULT_SHADE;
  const spacingMm = num(o.spacingMm, 0.1, 50, d.spacingMm);
  return {
    style: o.style === 'parallel' || o.style === 'cross' ? o.style : d.style,
    spacingMm,
    widthMm: Math.min(spacingMm, num(o.widthMm, 0.1, 20, d.widthMm)),
    auto: bool(o.auto, d.auto),
  };
}

function swatch(v: unknown): Swatch {
  const o = isObj(v) ? v : {};
  return { hex: hex(o.hex, DEFAULT_SWATCH.hex), locked: bool(o.locked, DEFAULT_SWATCH.locked) };
}

function resize<T>(v: unknown, n: number, conv: (x: unknown) => T): T[] {
  const arr = Array.isArray(v) ? v : [];
  return Array.from({ length: n }, (_, i) => conv(arr[i]));
}

function thresholds(v: unknown, shades: number): number[] | null {
  if (!Array.isArray(v) || v.length !== shades - 1) return null;
  if (!v.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  const sorted = v.map((x: number) => Math.min(255, Math.max(1, Math.round(x)))).sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) if (sorted[i] <= sorted[i - 1]) return null;
  return sorted;
}

function order(v: unknown, count: number): number[] {
  if (Array.isArray(v) && v.length === count) {
    const seen = new Set<number>();
    for (const x of v) {
      if (typeof x !== 'number' || !Number.isInteger(x) || x < 0 || x >= count) return defaultOrder(count);
      seen.add(x);
    }
    if (seen.size === count) return [...v];
  }
  return defaultOrder(count);
}

/**
 * Settings with the hex of every unlocked swatch blanked. Unlocked swatches only display the
 * automatic palette (the pipeline never reads their hex), so comparisons must ignore them.
 */
export function withoutUnlockedHex(s: Settings): Settings {
  const swatches = s.color.swatches.map((w) => (w.locked ? w : { hex: '', locked: false }));
  return { ...s, color: { ...s.color, swatches } };
}

/** Validate untrusted input into a complete Settings object. Never throws. */
export function clampSettings(input: unknown): Settings {
  const d = DEFAULT_SETTINGS;
  const s = isObj(input) ? input : {};
  const bw = isObj(s.bw) ? s.bw : {};
  const col = isObj(s.color) ? s.color : {};
  const shades = num(bw.shades, 2, 8, d.bw.shades, true);
  const count = num(col.count, 2, 6, d.color.count, true);
  return {
    mode: s.mode === 'bw' || s.mode === 'color' ? s.mode : d.mode,
    printWidthMm: num(s.printWidthMm, 20, 1000, d.printWidthMm),
    detail: num(s.detail, 0, 100, d.detail),
    brightness: num(s.brightness, -100, 100, d.brightness),
    contrast: num(s.contrast, -100, 100, d.contrast),
    gamma: num(s.gamma, 0.3, 3, d.gamma),
    clahe: bool(s.clahe, d.clahe),
    minLineMm: num(s.minLineMm, 0.2, 5, d.minLineMm),
    minAreaMm2: num(s.minAreaMm2, 0, 100, d.minAreaMm2),
    outlines: bool(s.outlines, d.outlines),
    mirror: bool(s.mirror, d.mirror),
    bw: {
      shades,
      thresholds: thresholds(bw.thresholds, shades),
      shadeSettings: resize(bw.shadeSettings, shades, shade),
      hatchAngleDeg: num(bw.hatchAngleDeg, 0, 180, d.bw.hatchAngleDeg),
      crossAngleDeg: bw.crossAngleDeg === 60 || bw.crossAngleDeg === 90 ? bw.crossAngleDeg : d.bw.crossAngleDeg,
      regions: bool(bw.regions, d.bw.regions),
    },
    color: {
      count,
      paperHex: hex(col.paperHex, d.color.paperHex),
      swatches: resize(col.swatches, count, swatch),
      layerExport: col.layerExport === 'separate' || col.layerExport === 'reduction' ? col.layerExport : d.color.layerExport,
      order: order(col.order, count),
    },
  };
}

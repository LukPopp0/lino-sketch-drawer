import type { HatchStyle, ShadeSetting } from '../model/settings';

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, v));
}

export function parallelDarkness(widthMm: number, spacingMm: number): number {
  return clamp01(widthMm / spacingMm);
}

export function crossDarkness(widthMm: number, spacingMm: number): number {
  const r = clamp01(widthMm / spacingMm);
  return 1 - (1 - r) * (1 - r);
}

export function shadeTargetDarkness(index: number, shades: number): number {
  return 1 - index / (shades - 1);
}

export function hatchForDarkness(
  d: number,
  minLineMm: number,
  minGapMm: number,
): { style: HatchStyle; spacingMm: number; widthMm: number } {
  const dc = Math.min(0.99, Math.max(0.01, d));
  const widthMm = minLineMm;
  const style: HatchStyle = dc <= 0.5 ? 'parallel' : 'cross';
  const r = style === 'parallel' ? dc : 1 - Math.sqrt(1 - dc);
  let spacingMm = widthMm / r;
  if (spacingMm - widthMm < minGapMm) spacingMm = widthMm + minGapMm;
  return { style, spacingMm, widthMm };
}

export function effectiveDarkness(h: ShadeSetting): number {
  return h.style === 'parallel'
    ? parallelDarkness(h.widthMm, h.spacingMm)
    : crossDarkness(h.widthMm, h.spacingMm);
}

/** Two shades whose effective darkness differs by less than this look alike. */
export const LOOK_ALIKE_THRESHOLD = 0.08;

/**
 * Returns indices i where the middle shades i and i+1 look alike
 * (|eff(i) - eff(i+1)| < threshold). Expects resolved settings for the
 * middle shades only: callers handle the solid black and white ends and
 * resolve `auto` entries before calling.
 */
export function indistinguishableShades(settings: ShadeSetting[], threshold = LOOK_ALIKE_THRESHOLD): number[] {
  const flagged: number[] = [];
  for (let i = 0; i + 1 < settings.length; i++) {
    if (Math.abs(effectiveDarkness(settings[i]) - effectiveDarkness(settings[i + 1])) < threshold) {
      flagged.push(i);
    }
  }
  return flagged;
}

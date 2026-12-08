import type { HatchStyle, ShadeSetting } from '../model/settings';

export function parallelDarkness(widthMm: number, spacingMm: number): number {
  return widthMm / spacingMm;
}

export function crossDarkness(widthMm: number, spacingMm: number): number {
  const r = widthMm / spacingMm;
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
  const widthMm = minLineMm;
  const style: HatchStyle = d <= 0.5 ? 'parallel' : 'cross';
  const r = style === 'parallel' ? d : 1 - Math.sqrt(1 - d);
  let spacingMm = widthMm / r;
  if (spacingMm - widthMm < minGapMm) spacingMm = widthMm + minGapMm;
  return { style, spacingMm, widthMm };
}

export function effectiveDarkness(h: ShadeSetting): number {
  const d =
    h.style === 'parallel'
      ? parallelDarkness(h.widthMm, h.spacingMm)
      : crossDarkness(h.widthMm, h.spacingMm);
  return Math.min(1, Math.max(0, d));
}

export function indistinguishableShades(settings: ShadeSetting[], threshold = 0.08): number[] {
  const flagged: number[] = [];
  for (let i = 0; i + 1 < settings.length; i++) {
    if (Math.abs(effectiveDarkness(settings[i]) - effectiveDarkness(settings[i + 1])) < threshold) {
      flagged.push(i);
    }
  }
  return flagged;
}

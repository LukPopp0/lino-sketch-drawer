import type { CV } from './cv';
import {
  clampSettings,
  DEFAULT_SETTINGS,
  withoutUnlockedHex,
  type Settings,
  type ShadeSetting,
} from '../model/settings';
import { maskArea, maskFromLabels, type LabelMap } from '../model/mask';
import type { Layer, SketchDoc } from '../model/vector';
import { crossHatch, hatchMask } from '../hatch/hatch';
import {
  effectiveDarkness,
  hatchForDarkness,
  LOOK_ALIKE_THRESHOLD,
  shadeTargetDarkness,
} from '../hatch/tone';
import { prepare, type Prepared } from './prepare';
import { quantizeGray, quantizeRegions, type ThresholdMethod } from './quantize-gray';
import { regionShades, segmentRegions, type Segmentation } from './regions';
import { quantizeColor } from './quantize-color';
import { cleanupLabels } from './cleanup';
import { colorLayerMasks, segmentsToStrokes, traceFills, traceOutlines, traceRegionBorders } from './trace';
import { composeDoc } from './compose';

export type Stage = 'prepare' | 'quantize' | 'cleanup' | 'render';

const STAGES: Stage[] = ['prepare', 'quantize', 'cleanup', 'render'];

/** Regions smaller than this many times the minimum area get no outline. */
export const OUTLINE_MIN_AREA_FACTOR = 10;

export interface PipelineResult {
  doc: SketchDoc;
  thresholds: number[] | null;
  /** How automatic thresholds were chosen; null for hand-set thresholds and color mode. */
  thresholdMethod: ThresholdMethod | null;
  palette: string[] | null;
  empty: boolean[] | null;
  resolvedShades: ShadeSetting[] | null;
  warnings: string[];
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Replaces the inactive mode's fields by defaults and blanks unlocked swatch hex values,
 * so changes to either are ignored.
 */
function activeOnly(s: Settings): Settings {
  return s.mode === 'bw'
    ? { ...s, color: DEFAULT_SETTINGS.color }
    : { ...withoutUnlockedHex(s), bw: DEFAULT_SETTINGS.bw };
}

/** Earliest stage affected by the change from prev to next; null when nothing changed. */
export function dirtyFrom(prev: Settings | null, next: Settings): Stage | null {
  if (!prev) return 'prepare';
  const p = activeOnly(prev);
  const n = activeOnly(next);
  if (
    p.printWidthMm !== n.printWidthMm ||
    p.detail !== n.detail ||
    p.brightness !== n.brightness ||
    p.contrast !== n.contrast ||
    p.gamma !== n.gamma ||
    p.clahe !== n.clahe ||
    p.minLineMm !== n.minLineMm
  ) {
    return 'prepare';
  }
  if (
    p.mode !== n.mode ||
    p.bw.shades !== n.bw.shades ||
    p.bw.regions !== n.bw.regions ||
    !same(p.bw.thresholds, n.bw.thresholds) ||
    p.color.count !== n.color.count ||
    p.color.paperHex !== n.color.paperHex ||
    !same(p.color.swatches, n.color.swatches)
  ) {
    return 'quantize';
  }
  if (p.minAreaMm2 !== n.minAreaMm2) return 'cleanup';
  return same(p, n) ? null : 'render';
}

interface QuantOut {
  labels: LabelMap;
  thresholds: number[] | null;
  thresholdMethod: ThresholdMethod | null;
  palette: string[] | null;
  /** B/W colour regions, for the region outlines; null when off. */
  regions: { sg: Segmentation } | null;
}

/**
 * The hatching actually drawn per shade. Auto shades follow the shade's target darkness;
 * manual shades keep their values, but a line or gap below minLineMm is raised to it
 * (and reported), so every shade stays carvable.
 */
function resolveShades(s: Settings): { resolved: ShadeSetting[]; raised: number[] } {
  const { shades, shadeSettings } = s.bw;
  const min = s.minLineMm;
  const raised: number[] = [];
  const resolved = shadeSettings.slice(0, shades).map((sh, i) => {
    if (i === 0 || i === shades - 1) return sh;
    if (sh.auto) return { ...hatchForDarkness(shadeTargetDarkness(i, shades), min, min), auto: true };
    const widthMm = Math.max(sh.widthMm, min);
    const spacingMm = Math.max(sh.spacingMm, widthMm + min);
    if (widthMm === sh.widthMm && spacingMm === sh.spacingMm) return sh;
    raised.push(i);
    return { ...sh, widthMm, spacingMm };
  });
  return { resolved, raised };
}

function shadeWarnings(resolved: ShadeSetting[]): string[] {
  const darkness = [1, ...resolved.slice(1, -1).map(effectiveDarkness), 0];
  const out: string[] = [];
  for (let i = 0; i + 1 < darkness.length; i++) {
    if (Math.abs(darkness[i] - darkness[i + 1]) < LOOK_ALIKE_THRESHOLD) {
      out.push(`Shades ${i + 1} and ${i + 2} look alike at this size`);
    }
  }
  return out;
}

export class Pipeline {
  private image: ImageData | null = null;
  private disposed = false;
  private prev: Settings | null = null;
  private prepared: Prepared | null = null;
  /** Colour regions of the prepared photo; computed on first use, dropped with it. */
  private segmentation: Segmentation | null = null;
  private quant: QuantOut | null = null;
  private cleaned: LabelMap | null = null;
  private result: PipelineResult | null = null;

  constructor(
    private cv: CV,
    private hooks?: { onStage?: (stage: Stage) => void },
  ) {}

  setImage(img: ImageData): void {
    this.invalidate();
    this.image = img;
  }

  dispose(): void {
    this.invalidate();
    this.image = null;
    this.disposed = true;
  }

  private invalidate(): void {
    this.prepared?.rgb.delete();
    this.prepared = null;
    this.segmentation = null;
    this.quant = null;
    this.cleaned = null;
    this.result = null;
    this.prev = null;
  }

  run(input: Settings): PipelineResult {
    if (this.disposed) throw new Error('Pipeline disposed');
    if (!this.image) throw new Error('No image');
    const s = clampSettings(input);
    const dirty = dirtyFrom(this.prev, s);
    if (dirty === null && this.result) return this.result;
    const from = STAGES.indexOf(dirty ?? 'render');
    this.prev = null; // a throw below leaves the caches stale: force a full rerun
    try {
      if (from <= 0) this.runPrepare(s);
      if (from <= 1) this.runQuantize(s);
      if (from <= 2) this.runCleanup(s);
      this.result = this.runRender(s);
    } catch (e) {
      this.invalidate();
      throw e;
    }
    this.prev = s;
    return this.result;
  }

  private runPrepare(s: Settings): void {
    this.hooks?.onStage?.('prepare');
    this.prepared?.rgb.delete();
    this.prepared = null;
    this.segmentation = null;
    this.prepared = prepare(this.cv, this.image as ImageData, s);
  }

  private runQuantize(s: Settings): void {
    this.hooks?.onStage?.('quantize');
    const { rgb, pxPerMm } = this.prepared as Prepared;
    if (s.mode === 'bw' && s.bw.regions) {
      this.segmentation ??= segmentRegions(this.cv, rgb, pxPerMm);
      const sg = this.segmentation;
      const r = quantizeRegions(this.cv, rgb, sg, s.bw.shades, s.bw.thresholds);
      this.quant = {
        labels: r.labels,
        thresholds: r.thresholds,
        thresholdMethod: r.method,
        palette: null,
        regions: { sg },
      };
    } else if (s.mode === 'bw') {
      const r = quantizeGray(this.cv, rgb, s.bw.shades, s.bw.thresholds);
      this.quant = { labels: r.labels, thresholds: r.thresholds, thresholdMethod: r.method, palette: null, regions: null };
    } else {
      const r = quantizeColor(this.cv, rgb, s.color);
      this.quant = { labels: r.labels, thresholds: null, thresholdMethod: null, palette: r.palette, regions: null };
    }
  }

  private runCleanup(s: Settings): void {
    this.hooks?.onStage?.('cleanup');
    const { pxPerMm } = this.prepared as Prepared;
    this.cleaned = cleanupLabels(
      this.cv,
      (this.quant as QuantOut).labels,
      s.minLineMm * pxPerMm,
      s.minAreaMm2 * pxPerMm * pxPerMm,
    );
  }

  private runRender(s: Settings): PipelineResult {
    this.hooks?.onStage?.('render');
    const { pxPerMm, widthMm, heightMm } = this.prepared as Prepared;
    const labels = this.cleaned as LabelMap;
    const quant = this.quant as QuantOut;
    const tolPx = 0.25 * s.minLineMm * pxPerMm;
    const base = { widthMm, heightMm, mirror: s.mirror };

    if (s.mode === 'color') {
      const palette = quant.palette as string[];
      const masks = colorLayerMasks(labels, s.color.order, s.color.layerExport);
      // Derived from the cleaned labels: cleanup may remove an ink quantize found.
      const present = new Set<number>(labels.data);
      const empty = palette.map((_, i) => !present.has(i + 1));
      const layers: Layer[] = s.color.order.map((ink, k) => ({
        id: `color-${k + 1}`,
        name: `Color ${k + 1}`,
        colorHex: palette[ink],
        empty: maskArea(masks[k]) === 0,
        items: traceFills(this.cv, masks[k], pxPerMm, tolPx),
      }));
      return {
        doc: composeDoc({ ...base, layers, registration: true }),
        thresholds: null,
        thresholdMethod: null,
        palette,
        empty,
        resolvedShades: null,
        warnings: [],
      };
    }

    const shades = s.bw.shades;
    const { resolved, raised } = resolveShades(s);
    const items: Layer['items'] = traceFills(
      this.cv,
      maskFromLabels(labels, (l) => l === 0),
      pxPerMm,
      tolPx,
    );
    for (let i = 1; i < shades - 1; i++) {
      const sh = resolved[i];
      const mask = maskFromLabels(labels, (l) => l === i);
      const opts = {
        angleDeg: s.bw.hatchAngleDeg,
        spacingPx: sh.spacingMm * pxPerMm,
        minLenPx: 2 * s.minLineMm * pxPerMm,
      };
      const segs =
        sh.style === 'cross'
          ? crossHatch(mask, { ...opts, crossAngleDeg: s.bw.crossAngleDeg })
          : hatchMask(mask, opts);
      items.push(...segmentsToStrokes(segs, pxPerMm, sh.widthMm));
    }
    if (s.outlines) {
      // Hatched shades own their borders; contours enclosing less than OUTLINE_MIN_AREA_FACTOR x
      // the minimum area keep their fill or hatch but get no outline.
      const minAreaPx = OUTLINE_MIN_AREA_FACTOR * s.minAreaMm2 * pxPerMm * pxPerMm;
      const hatched = (l: number) => l > 0 && l < shades - 1;
      items.push(...traceOutlines(this.cv, labels, hatched, pxPerMm, s.minLineMm, tolPx, minAreaPx));
      // Clear edges between large colour regions that share a shade.
      if (quant.regions) {
        const { sg } = quant.regions;
        const bands = regionShades(sg, labels); // after cleanup, like the fills and hatching
        items.push(...traceRegionBorders(this.cv, sg, bands, sg.width / widthMm, s.minLineMm));
      }
    }
    const layer: Layer = { id: 'sketch', name: 'Sketch', colorHex: '#000000', empty: false, items };
    return {
      doc: composeDoc({ ...base, layers: [layer], registration: false }),
      thresholds: quant.thresholds,
      thresholdMethod: quant.thresholdMethod,
      palette: null,
      empty: null,
      resolvedShades: resolved,
      warnings: [
        ...raised.map((i) => `Shade ${i + 1}: raised to the ${s.minLineMm} mm minimum line/gap`),
        ...shadeWarnings(resolved),
      ],
    };
  }
}

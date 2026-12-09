/** Preview zoom relative to "fit", and pan in CSS px from the centered position. */
export interface View {
  zoom: number;
  panX: number;
  panY: number;
}

/** Canvas size (CSS px), sheet size (mm) and the px-per-mm scale that fits the sheet. */
export interface Frame {
  width: number;
  height: number;
  sheetW: number;
  sheetH: number;
  fitScale: number;
}

export const FIT_VIEW: View = Object.freeze({ zoom: 1, panX: 0, panY: 0 });
export const MIN_ZOOM = 0.25;
export const MAX_ZOOM = 40;

/** Where the sheet's top-left corner lands (CSS px) and its px per mm. */
export function placement(v: View, f: Frame): { x: number; y: number; scale: number } {
  const scale = f.fitScale * v.zoom;
  return {
    scale,
    x: (f.width - f.sheetW * scale) / 2 + v.panX,
    y: (f.height - f.sheetH * scale) / 2 + v.panY,
  };
}

/** Zooms by factor (clamped to MIN_ZOOM..MAX_ZOOM) keeping the canvas point (mx, my) in place. */
export function zoomAt(v: View, f: Frame, factor: number, mx: number, my: number): View {
  const before = placement(v, f);
  const wx = (mx - before.x) / before.scale;
  const wy = (my - before.y) / before.scale;
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * factor));
  const scale = f.fitScale * zoom;
  return {
    zoom,
    panX: mx - wx * scale - (f.width - f.sheetW * scale) / 2,
    panY: my - wy * scale - (f.height - f.sheetH * scale) / 2,
  };
}

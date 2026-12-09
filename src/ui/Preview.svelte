<script lang="ts">
  import type { PipelineResult } from '../pipeline/run';
  import type { Photo } from './PhotoInput.svelte';
  import { drawSketch } from './draw';

  let {
    result,
    photo,
    printWidthMm,
    mirror,
    status,
    busy,
    picking,
    onpick,
  }: {
    result: PipelineResult | null;
    photo: Photo | null;
    printWidthMm: number;
    mirror: boolean;
    status: string;
    busy: boolean;
    /** Label of the swatch waiting for an eyedropper click, or null. */
    picking: string | null;
    /** Eyedropper click at (u, v) in 0..1 of the (unmirrored) photo. */
    onpick: (u: number, v: number) => void;
  } = $props();

  type View = 'sketch' | 'original' | 'overlay';
  const views: { value: View; label: string }[] = [
    { value: 'sketch', label: 'Sketch' },
    { value: 'original', label: 'Original' },
    { value: 'overlay', label: 'Overlay' },
  ];
  const PAD_PX = 28;
  const MIN_ZOOM = 0.25;
  const MAX_ZOOM = 40;

  let view = $state<View>('sketch');
  /** Zoom relative to "fit"; pan in CSS px from the centered position. */
  let zoom = $state(1);
  let panX = $state(0);
  let panY = $state(0);
  let cw = $state(0);
  let ch = $state(0);
  let canvas: HTMLCanvasElement;
  let wrap: HTMLDivElement;

  const doc = $derived(result?.doc ?? null);
  /** The sheet being shown, in mm; margin makes room for registration marks. */
  const sheet = $derived.by(() => {
    if (doc) return { w: doc.widthMm, h: doc.heightMm, margin: doc.marks.length > 0 ? 10 : 0 };
    if (photo) return { w: printWidthMm, h: (printWidthMm * photo.image.height) / photo.image.width, margin: 0 };
    return null;
  });
  const fitScale = $derived(
    sheet
      ? Math.max(
          0.01,
          Math.min((cw - 2 * PAD_PX) / (sheet.w + 2 * sheet.margin), (ch - 2 * PAD_PX) / (sheet.h + 2 * sheet.margin)),
        )
      : 1,
  );
  const scale = $derived(fitScale * zoom);
  const originX = $derived(sheet ? (cw - sheet.w * scale) / 2 + panX : 0);
  const originY = $derived(sheet ? (ch - sheet.h * scale) / 2 + panY : 0);
  const showSketch = $derived(doc !== null && view !== 'original');

  const label = $derived.by(() => {
    if (!sheet) return 'Empty preview';
    const size = `${Math.round(sheet.w)} x ${Math.round(sheet.h)} mm`;
    if (!showSketch || !result) return `Photo, ${size}`;
    const what = result.palette ? `${result.palette.length} colors` : `${result.resolvedShades?.length ?? 0} shades`;
    return `${view === 'overlay' ? 'Sketch over photo' : 'Sketch'}, ${what}, ${size}`;
  });

  export function fit(): void {
    zoom = 1;
    panX = 0;
    panY = 0;
  }

  /** Zooms by factor keeping the canvas point (mx, my) in place. */
  function zoomAt(factor: number, mx: number, my: number): void {
    if (!sheet) return;
    const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom * factor));
    const wx = (mx - originX) / scale;
    const wy = (my - originY) / scale;
    const s2 = fitScale * next;
    zoom = next;
    panX = mx - wx * s2 - (cw - sheet.w * s2) / 2;
    panY = my - wy * s2 - (ch - sheet.h * s2) / 2;
  }

  $effect(() => {
    const ro = new ResizeObserver(([entry]) => {
      cw = entry.contentRect.width;
      ch = entry.contentRect.height;
    });
    ro.observe(wrap);
    const onWheel = (e: WheelEvent) => {
      if (!sheet) return;
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      ro.disconnect();
      canvas.removeEventListener('wheel', onWheel);
    };
  });

  // Each new photo starts fitted.
  $effect(() => {
    if (photo) fit();
  });

  $effect(() => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(1, Math.round(cw * dpr));
    const H = Math.max(1, Math.round(ch * dpr));
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!sheet) return;
    ctx.setTransform(dpr, 0, 0, dpr, originX * dpr, originY * dpr);
    const m = sheet.margin * scale;
    const w = sheet.w * scale;
    const h = sheet.h * scale;

    ctx.save();
    ctx.shadowColor = 'rgba(60, 45, 25, 0.22)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-m, -m, w + 2 * m, h + 2 * m);
    ctx.restore();

    const drawPhoto = (alpha: number, flip: boolean) => {
      if (!photo) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.imageSmoothingQuality = 'high';
      if (flip) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(photo.source, 0, 0, w, h);
      ctx.restore();
    };

    if (!doc || view === 'original') {
      drawPhoto(1, false);
    } else if (view === 'overlay') {
      drawPhoto(0.5, mirror);
      drawSketch(ctx, doc, scale, { paper: false });
    } else {
      drawSketch(ctx, doc, scale);
    }
  });

  // Dragging pans; a click without movement picks a color while the eyedropper is on.
  let drag: { id: number; x: number; y: number; moved: boolean } | null = null;

  function onpointerdown(e: PointerEvent): void {
    if (e.button !== 0 || !sheet) return;
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
  }

  function onpointermove(e: PointerEvent): void {
    if (!drag || drag.id !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    panX += dx;
    panY += dy;
    drag.x = e.clientX;
    drag.y = e.clientY;
  }

  function onpointerup(e: PointerEvent): void {
    if (!drag || drag.id !== e.pointerId) return;
    const click = !drag.moved;
    drag = null;
    if (!click || picking === null || !sheet) return;
    const r = canvas.getBoundingClientRect();
    let u = (e.clientX - r.left - originX) / (sheet.w * scale);
    const v = (e.clientY - r.top - originY) / (sheet.h * scale);
    if (u < 0 || u > 1 || v < 0 || v > 1) return;
    if (mirror && showSketch) u = 1 - u;
    onpick(u, v);
  }
</script>

<main class="preview">
  <div class="toolbar">
    <fieldset class="segmented" aria-label="View">
      {#each views as o (o.value)}
        <label class:checked={view === o.value}>
          <input type="radio" name="view" value={o.value} bind:group={view} />
          {o.label}
        </label>
      {/each}
    </fieldset>
    <div class="zoom">
      <button
        type="button"
        class="btn icon"
        aria-label="Zoom out"
        disabled={!sheet}
        onclick={() => zoomAt(1 / 1.25, cw / 2, ch / 2)}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9" /></svg>
      </button>
      <output class="pct" aria-label="Zoom">{Math.round(zoom * 100)}%</output>
      <button
        type="button"
        class="btn icon"
        aria-label="Zoom in"
        disabled={!sheet}
        onclick={() => zoomAt(1.25, cw / 2, ch / 2)}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h9M8 3.5v9" /></svg>
      </button>
      <button type="button" class="btn" disabled={!sheet} onclick={fit}>Fit</button>
    </div>
    <div class="state">
      <span class="busy" class:on={busy} role="status">{busy ? 'Drawing...' : ''}</span>
      <p class="engine">{status}</p>
    </div>
  </div>

  <div class="stage" bind:this={wrap} class:picking={picking !== null} class:grab={sheet !== null}>
    <div class="frame" role="img" aria-label={label}>
      <canvas
        bind:this={canvas}
        style="width: {cw}px; height: {ch}px"
        {onpointerdown}
        {onpointermove}
        {onpointerup}
        onpointercancel={() => (drag = null)}
      ></canvas>
    </div>
    {#if !photo}
      <div class="empty">
        <p class="lead">Open a photo to begin.</p>
        <p>
          Faces, buildings and plants with clear light and shadow work best. Everything happens in this
          browser; nothing is uploaded.
        </p>
      </div>
    {/if}
    {#if picking !== null}
      <p class="pick-hint" role="status">Click the photo to take {picking}. Esc cancels.</p>
    {/if}
  </div>
</main>

<style>
  .preview {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--bench);
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
    padding: 0.6rem 1rem;
    border-bottom: 1px solid var(--rule);
    background: var(--paper);
  }
  .toolbar .segmented {
    border: 0;
    padding: 0;
    margin: 0;
  }
  .zoom {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }
  .pct {
    min-width: 3.2rem;
    text-align: center;
    font-variant-numeric: tabular-nums;
    color: var(--ink-soft);
  }
  .state {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    color: var(--ink-soft);
    font-size: 0.8125rem;
  }
  .engine {
    margin: 0;
  }
  .busy.on::before {
    content: '';
    display: inline-block;
    width: 0.5rem;
    height: 0.5rem;
    margin-right: 0.4rem;
    border-radius: 50%;
    background: var(--accent);
    animation: pulse 1s ease-in-out infinite alternate;
  }
  @keyframes pulse {
    from {
      opacity: 1;
    }
    to {
      opacity: 0.25;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .busy.on::before {
      animation: none;
    }
  }
  .stage {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
  .stage.grab canvas {
    cursor: grab;
  }
  .stage.grab canvas:active {
    cursor: grabbing;
  }
  .stage.picking canvas {
    cursor: crosshair;
  }
  .frame,
  canvas {
    position: absolute;
    inset: 0;
    display: block;
    touch-action: none;
  }
  .empty {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: 2rem;
    text-align: center;
    color: var(--ink-soft);
    pointer-events: none;
  }
  .empty p {
    max-width: 30rem;
    margin: 0.25rem 0;
  }
  .empty .lead {
    font-size: 1.25rem;
    font-weight: 600;
    color: var(--ink);
  }
  .pick-hint {
    position: absolute;
    left: 50%;
    top: 0.75rem;
    transform: translateX(-50%);
    margin: 0;
    padding: 0.35rem 0.75rem;
    background: var(--ink);
    color: var(--paper);
    border-radius: 3px;
    font-size: 0.8125rem;
    pointer-events: none;
  }
</style>

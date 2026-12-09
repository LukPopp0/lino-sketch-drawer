<script lang="ts">
  import { untrack } from 'svelte';
  import type { PipelineResult } from '../pipeline/run';
  import type { Photo } from './PhotoInput.svelte';
  import { drawSketch } from './draw';
  import { FIT_VIEW, placement, zoomAt as zoomView, type Frame, type View } from './view';

  let {
    result,
    photo,
    printWidthMm,
    mirror,
    paper,
    status,
    loadError,
    busy,
    picking,
    onpick,
    onfile,
  }: {
    result: PipelineResult | null;
    photo: Photo | null;
    printWidthMm: number;
    /** Whether the shown result is mirrored (not the current setting, which may be rendering). */
    mirror: boolean;
    /** Paper color of the shown result (white in B/W mode). */
    paper: string;
    status: string;
    /** Why the image engine could not load, or null. */
    loadError: string | null;
    busy: boolean;
    /** Label of the swatch waiting for an eyedropper click, or null. */
    picking: string | null;
    /** Eyedropper click at (u, v) in 0..1 of the (unmirrored) photo. */
    onpick: (u: number, v: number) => void;
    /** A file was dropped on the preview. */
    onfile: (file: File) => void;
  } = $props();

  type ViewMode = 'sketch' | 'original' | 'overlay';
  const views: { value: ViewMode; label: string }[] = [
    { value: 'sketch', label: 'Sketch' },
    { value: 'original', label: 'Original' },
    { value: 'overlay', label: 'Overlay' },
  ];
  const PAD_PX = 28;
  /** Opacity of the sketch drawn over the photo in the Overlay view. */
  const OVERLAY_ALPHA = 0.6;

  let view = $state<ViewMode>('sketch');
  let viewport = $state<View>(FIT_VIEW);
  let cw = $state(0);
  let ch = $state(0);
  let canvas: HTMLCanvasElement;
  let wrap: HTMLDivElement;
  /** Scratch canvas for the overlay, so overlapping layers keep one even opacity. */
  let scratch: HTMLCanvasElement | null = null;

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
  const frame = $derived<Frame>({ width: cw, height: ch, sheetW: sheet?.w ?? 0, sheetH: sheet?.h ?? 0, fitScale });
  const place = $derived(placement(viewport, frame));
  const scale = $derived(place.scale);
  const originX = $derived(place.x);
  const originY = $derived(place.y);
  const showSketch = $derived(doc !== null && view !== 'original');

  const label = $derived.by(() => {
    if (!sheet) return 'Empty preview';
    const size = `${Math.round(sheet.w)} x ${Math.round(sheet.h)} mm`;
    if (!showSketch || !result) return `Photo, ${size}`;
    const what = result.palette ? `${result.palette.length} colors` : `${result.resolvedShades?.length ?? 0} shades`;
    return `${view === 'overlay' ? 'Sketch over photo' : 'Sketch'}, ${what}, ${size}`;
  });

  function fit(): void {
    viewport = FIT_VIEW;
  }

  function zoomAt(factor: number, mx: number, my: number): void {
    if (sheet) viewport = zoomView(viewport, frame, factor, mx, my);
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
      drawPhoto(1, mirror);
      scratch ??= document.createElement('canvas');
      scratch.width = W;
      scratch.height = H;
      const sctx = scratch.getContext('2d');
      if (!sctx) return;
      sctx.setTransform(dpr, 0, 0, dpr, originX * dpr, originY * dpr);
      drawSketch(sctx, doc, scale, { paper: null });
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = OVERLAY_ALPHA;
      ctx.drawImage(scratch, 0, 0);
      ctx.restore();
    } else {
      drawSketch(ctx, doc, scale, { paper });
    }
  });

  // The eyedropper works on the photo: show the Original view while it is on, then go back.
  let viewBeforePick: ViewMode | null = null;
  $effect(() => {
    const on = picking !== null;
    untrack(() => {
      if (on && viewBeforePick === null) {
        viewBeforePick = view;
        view = 'original';
      } else if (!on && viewBeforePick !== null) {
        // Keep a view the person chose meanwhile.
        if (view === 'original') view = viewBeforePick;
        viewBeforePick = null;
      }
    });
  });

  // Dropping an image file on the preview opens it.
  let dropping = $state(false);

  function hasFiles(e: DragEvent): boolean {
    return e.dataTransfer?.types.includes('Files') ?? false;
  }

  function ondragover(e: DragEvent): void {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    dropping = true;
  }

  function ondrop(e: DragEvent): void {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dropping = false;
    const file = e.dataTransfer?.files[0];
    if (file) onfile(file);
  }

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
    viewport = { ...viewport, panX: viewport.panX + dx, panY: viewport.panY + dy };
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
      <output class="pct" aria-label="Zoom">{Math.round(viewport.zoom * 100)}%</output>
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
      <p class="engine" role="status">{status}</p>
    </div>
  </div>

  <div
    class="stage"
    bind:this={wrap}
    class:picking={picking !== null}
    class:grab={sheet !== null}
    class:dropping
    role="presentation"
    {ondragover}
    ondragleave={(e) => {
      if (!wrap.contains(e.relatedTarget as Node | null)) dropping = false;
    }}
    {ondrop}
  >
    <div class="frame" role="img" aria-label={label}>
      <canvas
        bind:this={canvas}
        style="width: {cw}px; height: {ch}px"
        data-sheet={sheet ? [originX, originY, sheet.w * scale, sheet.h * scale].join(' ') : ''}
        {onpointerdown}
        {onpointermove}
        {onpointerup}
        onpointercancel={() => (drag = null)}
      ></canvas>
    </div>
    {#if !photo && !loadError}
      <div class="empty">
        <p class="lead">Open or drop a photo to begin.</p>
        <p>
          Faces, buildings and plants with clear light and shadow work best. Everything happens in this
          browser; nothing is uploaded.
        </p>
      </div>
    {/if}
    {#if loadError}
      <div class="failed" role="alert">
        <p class="lead">The image engine could not load.</p>
        <p>{loadError}</p>
        <p>Reload the page to try again.</p>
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
  .stage.dropping {
    outline: 3px dashed var(--accent);
    outline-offset: -8px;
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
  .failed {
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: min(30rem, calc(100% - 2rem));
    padding: 1rem 1.25rem;
    background: var(--paper);
    border: 1px solid var(--accent);
    border-radius: 3px;
    text-align: center;
  }
  .empty p,
  .failed p {
    max-width: 30rem;
    margin: 0.25rem 0;
    overflow-wrap: anywhere;
  }
  .empty .lead,
  .failed .lead {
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

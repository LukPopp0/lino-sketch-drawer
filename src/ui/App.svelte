<script lang="ts">
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { createEngine, createPipelineWorker, type Engine } from '../engine/engine';
  import type { PipelineResult } from '../pipeline/run';
  import type { Mode } from '../model/settings';
  import { createSettingsStore, renderKey, type SettingsUpdate } from './settings-store';
  import { pendingAfterResult } from './pending';
  import { averageColor } from './eyedropper';
  import PhotoInput, { type Photo } from './PhotoInput.svelte';
  import ModeSwitch from './ModeSwitch.svelte';
  import BwPanel from './BwPanel.svelte';
  import ColorPanel from './ColorPanel.svelte';
  import SharedPanel from './SharedPanel.svelte';
  import Preview from './Preview.svelte';
  import Downloads from './Downloads.svelte';

  function browserStorage(): Pick<Storage, 'getItem' | 'setItem'> {
    try {
      return window.localStorage;
    } catch {
      return { getItem: () => null, setItem: () => {} };
    }
  }

  const settings = createSettingsStore(browserStorage());
  const update: SettingsUpdate = (fn) => settings.update(fn);

  let status = $state('Loading image engine...');
  let busy = $state(false);
  /** A render was requested and its result has not arrived yet (includes the debounce). */
  let pending = $state(false);
  const working = $derived(busy || pending);
  /** Message of the last failed render; downloads stay locked until the next result. */
  let renderError = $state<string | null>(null);
  /** Mirror flag and paper color of the settings that produced the shown result. */
  let resultMirror = $state(false);
  let resultPaper = $state('#ffffff');
  let engine = $state.raw<Engine | null>(null);
  /** Set when OpenCV could not be loaded: nothing can be drawn until the page is reloaded. */
  let loadError = $state<string | null>(null);
  let photo = $state.raw<Photo | null>(null);
  let result = $state.raw<PipelineResult | null>(null);
  let photoInput: PhotoInput;
  /** Swatch index waiting for an eyedropper click. */
  let picking = $state<number | null>(null);
  /** renderKey of the settings last sent to the engine for the current photo. */
  let sentKey = '';

  /** Shows the inks actually used in unlocked swatches; writes only when something differs. */
  function syncPalette(palette: string[]): void {
    const sw = get(settings).color.swatches;
    if (palette.length !== sw.length) return; // result for an older color count
    if (!sw.some((w, i) => !w.locked && w.hex !== palette[i])) return;
    update((s) => ({
      ...s,
      color: { ...s.color, swatches: s.color.swatches.map((w, i) => (w.locked ? w : { ...w, hex: palette[i] })) },
    }));
  }

  onMount(() => {
    const worker = createPipelineWorker();
    const e = createEngine(worker);
    let ready = false;
    e.onReady(() => {
      ready = true;
      status = 'Engine ready';
    });
    e.onError((m) => {
      // The engine reports busy = false only after a render started; the debounce may still be pending.
      pending = false;
      if (ready) {
        renderError = m;
        status = `Engine failed: ${m}`;
      } else {
        loadError = m;
        status = 'Image engine failed to load';
      }
    });
    e.onBusy((b) => {
      busy = b;
    });
    e.onResult((r, s) => {
      result = r;
      renderError = null;
      pending = pendingAfterResult(pending, renderKey(s), sentKey);
      resultMirror = s.mirror;
      resultPaper = s.mode === 'color' ? s.color.paperHex : '#ffffff';
      status = 'Engine ready';
      if (r.palette) syncPalette(r.palette);
    });
    engine = e;
    return () => {
      e.dispose();
      worker.terminate();
    };
  });

  // Render on every change that affects the output (the engine debounces).
  $effect(() => {
    const s = $settings;
    if (!engine || !photo || loadError) return;
    const key = renderKey(s);
    if (key === sentKey) return;
    sentKey = key;
    pending = true;
    renderError = null;
    engine.render(s);
  });

  // The eyedropper target disappears with fewer colors or in B/W mode.
  $effect(() => {
    if (picking !== null && ($settings.mode !== 'color' || picking >= $settings.color.count)) picking = null;
  });

  function onPhoto(p: Photo): void {
    if (!engine) return;
    // The engine takes ownership of the buffer; keep the original for the preview and eyedropper.
    // It re-renders the last settings itself, so sentKey stays (only the first photo renders here).
    engine.setImage(new ImageData(new Uint8ClampedArray(p.image.data), p.image.width, p.image.height));
    result = null;
    picking = null;
    photo = p;
  }

  function onMode(mode: Mode): void {
    picking = null;
    update((s) => ({ ...s, mode }));
  }

  function onPick(u: number, v: number): void {
    if (picking === null || !photo) return;
    const { image } = photo;
    // About a 1/200 of the long side, so the sample is "a small area" at any photo size.
    const radius = Math.max(2, Math.round(Math.max(image.width, image.height) / 400));
    const hex = averageColor(image, u * image.width, v * image.height, radius);
    const i = picking;
    picking = null;
    update((s) => ({
      ...s,
      color: { ...s.color, swatches: s.color.swatches.map((w, j) => (j === i ? { hex, locked: true } : w)) },
    }));
  }

  const pickingLabel = $derived(
    picking === null ? null : `color ${$settings.color.order.indexOf(picking) + 1}`,
  );
</script>

<svelte:window
  onkeydown={(e) => {
    if (e.key === 'Escape' && picking !== null) picking = null;
  }}
  ondragover={(e) => {
    // A file dropped next to the preview must not make the browser open it instead.
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
  }}
  ondrop={(e) => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
  }}
/>

<div class="app">
  <aside class="panel">
    <header class="masthead">
      <svg class="mark" viewBox="0 0 32 32" aria-hidden="true">
        <rect x="2" y="2" width="28" height="28" rx="2" />
        <path d="M2 18L18 2M2 26L26 2M8 30L30 8M16 30L30 16" />
      </svg>
      <div>
        <h1>Lino Sketch Drawer</h1>
        <p>Turn a photo into a sketch you can carve.</p>
      </div>
    </header>

    <PhotoInput bind:this={photoInput} {photo} onphoto={onPhoto} />
    <ModeSwitch mode={$settings.mode} onchange={onMode} />
    {#if $settings.mode === 'bw'}
      <BwPanel settings={$settings} {result} {update} />
    {:else}
      <ColorPanel
        settings={$settings}
        {result}
        {update}
        hasPhoto={photo !== null}
        {picking}
        onpicking={(i) => (picking = i)}
      />
    {/if}
    <SharedPanel settings={$settings} {update} onreset={() => settings.reset()} />
    <Downloads {result} busy={working} {renderError} primary={photo !== null} />
  </aside>

  <Preview
    {result}
    {photo}
    printWidthMm={$settings.printWidthMm}
    mirror={resultMirror}
    paper={resultPaper}
    {status}
    {loadError}
    busy={working}
    picking={pickingLabel}
    onpick={onPick}
    onfile={(f) => photoInput.open(f)}
  />
</div>

<style>
  :global(:root) {
    --paper: #f6f3ec;
    --bench: #e6e0d3;
    --ink: #1c1a17;
    --ink-soft: #5f584d;
    --rule: #d6cebe;
    --rule-faint: #e7e1d5;
    --field: #fffdf8;
    --field-border: #b9b0a0;
    --accent: #c8402a;
    --accent-dark: #a63320;
    --accent-text: #a63320;
    --warn-bg: #f4e4d9;
    color-scheme: light;
  }
  :global(*, *::before, *::after) {
    box-sizing: border-box;
  }
  :global(html, body) {
    margin: 0;
    height: 100%;
  }
  :global(body) {
    background: var(--paper);
    color: var(--ink);
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
    font-size: 0.875rem;
    line-height: 1.4;
  }
  :global(#app) {
    height: 100%;
  }

  .app {
    display: grid;
    grid-template-columns: 330px minmax(0, 1fr);
    height: 100%;
  }
  .panel {
    overflow-y: auto;
    border-right: 1px solid var(--rule);
    background: var(--paper);
    padding-bottom: 1.5rem;
  }
  @media (max-width: 760px) {
    .app {
      grid-template-columns: 1fr;
      grid-template-rows: auto 70vh;
      height: auto;
    }
    .panel {
      overflow: visible;
      border-right: 0;
      border-bottom: 1px solid var(--rule);
    }
  }

  .masthead {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 1.1rem 1.1rem 0.9rem;
  }
  .masthead h1 {
    margin: 0;
    font-size: 1.2rem;
    font-weight: 800;
    letter-spacing: -0.01em;
    line-height: 1.15;
  }
  .masthead p {
    margin: 0.1rem 0 0;
    color: var(--ink-soft);
  }
  .mark {
    flex: none;
    width: 2.25rem;
    height: 2.25rem;
  }
  .mark rect {
    fill: var(--ink);
  }
  .mark path {
    stroke: var(--paper);
    stroke-width: 2.2;
    fill: none;
  }

  /* Shared building blocks for the panel sections. */
  :global(.section) {
    padding: 0.85rem 1.1rem;
    border-top: 1px solid var(--rule);
  }
  :global(.section h2) {
    margin: 0 0 0.55rem;
    font-size: 0.95rem;
    font-weight: 700;
  }
  :global(.section h3) {
    margin: 0.9rem 0 0.35rem;
    font-size: 0.8125rem;
    font-weight: 700;
  }
  :global(.field) {
    display: grid;
    grid-template-columns: 6.6rem minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.5rem;
    min-height: 2rem;
  }
  :global(.field output),
  :global(.field .unit) {
    color: var(--ink-soft);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  :global(.field output) {
    min-width: 3.2rem;
    text-align: right;
  }
  :global(.field input[type='number']) {
    width: 5rem;
  }
  :global(.hint) {
    margin: 0.35rem 0 0;
    color: var(--ink-soft);
    font-size: 0.8125rem;
  }
  :global(.error) {
    color: var(--accent-text);
  }
  :global(.actions) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.6rem;
  }

  :global(input[type='number']),
  :global(input[type='text']),
  :global(select) {
    font: inherit;
    color: inherit;
    background: var(--field);
    border: 1px solid var(--field-border);
    border-radius: 3px;
    padding: 0.2rem 0.35rem;
    min-height: 1.85rem;
  }
  :global(input:disabled),
  :global(select:disabled) {
    color: var(--ink-soft);
    background: transparent;
    border-style: dashed;
  }
  :global(input[type='range']) {
    width: 100%;
    accent-color: var(--ink);
  }
  :global(input[type='checkbox']),
  :global(input[type='radio']) {
    accent-color: var(--ink);
    margin: 0 0.3rem 0 0;
    vertical-align: -2px;
  }
  :global(input[type='color']) {
    width: 2.2rem;
    height: 1.85rem;
    padding: 1px 2px;
    border: 1px solid var(--field-border);
    border-radius: 3px;
    background: var(--field);
    cursor: pointer;
  }
  :global(:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }

  :global(.btn) {
    font: inherit;
    font-weight: 600;
    color: var(--ink);
    background: transparent;
    border: 1px solid var(--ink);
    border-radius: 3px;
    padding: 0.35rem 0.75rem;
    min-height: 2rem;
    white-space: nowrap;
    cursor: pointer;
  }
  :global(.btn:hover:not(:disabled)) {
    background: var(--rule-faint);
  }
  :global(.btn:disabled) {
    opacity: 0.4;
    cursor: not-allowed;
  }
  :global(.btn.primary) {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  :global(.btn.primary:hover:not(:disabled)) {
    background: var(--accent-dark);
    border-color: var(--accent-dark);
  }
  :global(.btn.icon) {
    display: inline-grid;
    place-items: center;
    width: 2rem;
    padding: 0;
    border-color: var(--field-border);
  }
  :global(.btn.icon svg) {
    width: 1rem;
    height: 1rem;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  :global(.btn.toggle[aria-pressed='true']) {
    background: var(--ink);
    border-color: var(--ink);
    color: var(--paper);
  }

  /* Radio buttons shown as a joined row of buttons. */
  :global(.segmented) {
    display: inline-flex;
    border: 1px solid var(--ink);
    border-radius: 3px;
    overflow: hidden;
  }
  :global(.segmented label) {
    position: relative;
    padding: 0.3rem 0.8rem;
    cursor: pointer;
    font-weight: 600;
  }
  :global(.segmented label + label) {
    border-left: 1px solid var(--ink);
  }
  :global(.segmented label.checked) {
    background: var(--ink);
    color: var(--paper);
  }
  :global(.segmented input) {
    position: absolute;
    opacity: 0;
    width: 1px;
    height: 1px;
  }
  :global(.segmented label:has(input:focus-visible)) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    z-index: 1;
  }

  :global(.visually-hidden) {
    position: absolute !important;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
    border: 0;
  }
</style>

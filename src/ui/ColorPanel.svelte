<script lang="ts">
  import { tick } from 'svelte';
  import type { Settings, Swatch } from '../model/settings';
  import type { PipelineResult } from '../pipeline/run';
  import type { SettingsUpdate } from './settings-store';
  import { commitNumber } from './inputs';

  let {
    settings,
    result,
    update,
    hasPhoto,
    picking,
    onpicking,
  }: {
    settings: Settings;
    result: PipelineResult | null;
    update: SettingsUpdate;
    hasPhoto: boolean;
    /** Swatch index waiting for an eyedropper click, or null. */
    picking: number | null;
    onpicking: (swatch: number | null) => void;
  } = $props();

  const color = $derived(settings.color);
  const empty = $derived(result?.empty?.length === color.count ? result.empty : null);

  function setColor(patch: Partial<Settings['color']>): void {
    update((s) => ({ ...s, color: { ...s.color, ...patch } }));
  }

  function setSwatch(i: number, patch: Partial<Swatch>): void {
    update((s) => ({
      ...s,
      color: { ...s.color, swatches: s.color.swatches.map((w, j) => (j === i ? { ...w, ...patch } : w)) },
    }));
  }

  let list: HTMLOListElement;

  /**
   * Swaps print positions k and k + dir. Focus stays on the moved swatch's button, or goes to
   * its sibling when the swatch reached the end of the list and the button became disabled.
   */
  async function move(k: number, dir: -1 | 1): Promise<void> {
    const ink = color.order[k];
    update((s) => {
      const order = [...s.color.order];
      [order[k], order[k + dir]] = [order[k + dir], order[k]];
      return { ...s, color: { ...s.color, order } };
    });
    await tick();
    const btn = (d: number) => list.querySelector<HTMLButtonElement>(`[data-ink="${ink}"][data-dir="${d}"]`);
    const same = btn(dir);
    (same && !same.disabled ? same : btn(-dir))?.focus();
  }

  function onHex(i: number, e: Event): void {
    const el = e.currentTarget as HTMLInputElement;
    const v = el.value.trim().toLowerCase();
    const hex = v.startsWith('#') ? v : `#${v}`;
    if (/^#[0-9a-f]{6}$/.test(hex)) {
      setSwatch(i, { hex, locked: true });
    } else {
      el.value = color.swatches[i].hex;
    }
  }
</script>

<section class="section" aria-labelledby="color-heading">
  <h2 id="color-heading">Color</h2>

  <div class="field">
    <label for="color-count">Colors</label>
    <input
      id="color-count"
      type="number"
      min="2"
      max="6"
      step="1"
      value={color.count}
      onchange={(e) => commitNumber(e, (v) => setColor({ count: v }), () => settings.color.count)}
    />
    <span class="unit">2 to 6 inks</span>
  </div>
  <div class="field">
    <label for="color-paper">Paper</label>
    <input
      id="color-paper"
      type="color"
      value={color.paperHex}
      onchange={(e) => setColor({ paperHex: (e.currentTarget as HTMLInputElement).value })}
    />
    <span class="unit">{color.paperHex}, carved away</span>
  </div>

  <div class="actions">
    <button
      type="button"
      class="btn"
      disabled={!color.swatches.some((w) => w.locked)}
      onclick={() => setColor({ swatches: color.swatches.map((w) => ({ ...w, locked: false })) })}
    >
      Pick automatically
    </button>
    <span class="hint">Unlocks every color</span>
  </div>

  <ol class="swatches" aria-label="Inks in print order" bind:this={list}>
    {#each color.order as ink, k (ink)}
      {@const sw = color.swatches[ink]}
      {@const n = k + 1}
      <li class:picking={picking === ink}>
        <span class="num" aria-hidden="true">{n}</span>
        <input
          type="color"
          aria-label="Color {n}"
          value={sw.hex}
          oninput={(e) => setSwatch(ink, { hex: (e.currentTarget as HTMLInputElement).value, locked: true })}
        />
        <input
          class="hex"
          type="text"
          aria-label="Color {n} hex"
          spellcheck="false"
          autocomplete="off"
          maxlength="7"
          value={sw.hex}
          onchange={(e) => onHex(ink, e)}
        />
        <button
          type="button"
          class="btn icon toggle"
          aria-pressed={sw.locked}
          aria-label="Lock color {n}"
          title={sw.locked ? 'Locked: kept when colors are picked again' : 'Automatic'}
          onclick={() => setSwatch(ink, { locked: !sw.locked })}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <rect x="3" y="7" width="10" height="7" rx="1" />
            <path d={sw.locked ? 'M5 7V5a3 3 0 0 1 6 0v2' : 'M5 7V5a3 3 0 0 1 6 0'} />
          </svg>
        </button>
        <button
          type="button"
          class="btn icon toggle"
          aria-pressed={picking === ink}
          aria-label="Take color {n} from photo"
          title="Take this color from the photo"
          disabled={!hasPhoto}
          onclick={() => onpicking(picking === ink ? null : ink)}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M10 2.5l3.5 3.5M11.5 4.5L4 12l-1.5 1.5M8.5 4l3.5 3.5" />
          </svg>
        </button>
        <span class="move">
          <button
            type="button"
            class="btn icon"
            aria-label="Print color {n} earlier"
            data-ink={ink}
            data-dir="-1"
            disabled={k === 0}
            onclick={() => move(k, -1)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10l4-4 4 4" /></svg>
          </button>
          <button
            type="button"
            class="btn icon"
            aria-label="Print color {n} later"
            data-ink={ink}
            data-dir="1"
            disabled={k === color.count - 1}
            onclick={() => move(k, 1)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
          </button>
        </span>
        {#if empty?.[ink]}
          <span class="note">not in photo</span>
        {/if}
      </li>
    {/each}
  </ol>
  <p class="hint">Print in this order, lightest ink first. Editing a color by hand or from the photo locks it.</p>

  <fieldset class="export">
    <legend>Export layers</legend>
    <label>
      <input
        type="radio"
        name="layer-export"
        checked={color.layerExport === 'separate'}
        onchange={() => setColor({ layerExport: 'separate' })}
      />
      Separate blocks
    </label>
    <label>
      <input
        type="radio"
        name="layer-export"
        checked={color.layerExport === 'reduction'}
        onchange={() => setColor({ layerExport: 'reduction' })}
      />
      Reduction print
    </label>
  </fieldset>
</section>

<style>
  .swatches {
    list-style: none;
    margin: 0.5rem 0 0.25rem;
    padding: 0;
  }
  .swatches li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem;
    padding: 0.3rem 0;
    border-top: 1px solid var(--rule-faint);
  }
  .swatches li.picking {
    background: var(--warn-bg);
  }
  .num {
    width: 1rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .hex {
    width: 4.7rem;
    font-family: inherit;
    font-variant-numeric: tabular-nums;
  }
  .move {
    display: inline-flex;
    margin-left: auto;
  }
  .move .btn {
    width: 1.6rem;
  }
  .move .btn + .btn {
    border-left: 0;
  }
  .note {
    flex-basis: 100%;
    padding-left: 1.3rem;
    font-size: 0.75rem;
    color: var(--accent-text);
  }
  .export {
    border: 0;
    margin: 0.75rem 0 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1rem;
  }
  .export legend {
    padding: 0;
    margin-bottom: 0.25rem;
    font-weight: 600;
    width: 100%;
  }
</style>

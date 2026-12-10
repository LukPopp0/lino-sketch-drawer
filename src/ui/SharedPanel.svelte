<script lang="ts">
  import type { Settings } from '../model/settings';
  import type { SettingsUpdate } from './settings-store';
  import { commitNumber } from './inputs';

  let { settings, update, onreset }: { settings: Settings; update: SettingsUpdate; onreset: () => void } = $props();

  type NumKey = 'printWidthMm' | 'detail' | 'brightness' | 'contrast' | 'gamma' | 'minLineMm' | 'minAreaMm2';
  type BoolKey = 'clahe' | 'outlines' | 'mirror';

  /** Why the outline toggle has no effect, or undefined when it does. */
  const outlineHint = $derived(
    settings.mode === 'color'
      ? 'Outlines are drawn in black and white mode only'
      : settings.bw.shades < 3 && !settings.bw.regions
        ? 'Outlines border hatched shades; with 2 shades and colour regions off there are none'
        : undefined,
  );

  function setNum(key: NumKey, e: Event): void {
    void commitNumber(
      e,
      (v) => update((s) => ({ ...s, [key]: v })),
      () => settings[key],
    );
  }

  function setBool(key: BoolKey, e: Event): void {
    const v = (e.currentTarget as HTMLInputElement).checked;
    update((s) => ({ ...s, [key]: v }));
  }

  const signed = (v: number) => (v > 0 ? `+${v}` : `${v}`);
</script>

<section class="section" aria-labelledby="shared-heading">
  <h2 id="shared-heading">Shared</h2>

  <div class="field">
    <label for="s-width">Print width</label>
    <input
      id="s-width"
      type="number"
      min="20"
      max="1000"
      step="1"
      value={settings.printWidthMm}
      onchange={(e) => setNum('printWidthMm', e)}
    />
    <span class="unit">mm</span>
  </div>
  <div class="field">
    <label for="s-detail">Detail</label>
    <input
      id="s-detail"
      type="range"
      min="0"
      max="100"
      step="1"
      value={settings.detail}
      oninput={(e) => setNum('detail', e)}
    />
    <output for="s-detail">{settings.detail}</output>
  </div>
  <div class="field">
    <label for="s-line">Min line/gap</label>
    <input
      id="s-line"
      type="number"
      min="0.2"
      max="5"
      step="0.1"
      value={settings.minLineMm}
      onchange={(e) => setNum('minLineMm', e)}
    />
    <span class="unit">mm</span>
  </div>
  <div class="field">
    <label for="s-area">Min area</label>
    <input
      id="s-area"
      type="number"
      min="0"
      max="100"
      step="0.5"
      value={settings.minAreaMm2}
      onchange={(e) => setNum('minAreaMm2', e)}
    />
    <span class="unit">mm<sup>2</sup></span>
  </div>
  <div class="checks">
    <label title={outlineHint}>
      <input
        type="checkbox"
        checked={settings.outlines}
        disabled={outlineHint !== undefined}
        onchange={(e) => setBool('outlines', e)}
      />
      Outlines
    </label>
    <label>
      <input type="checkbox" checked={settings.mirror} onchange={(e) => setBool('mirror', e)} />
      Mirror
    </label>
  </div>

  <details class="adjust">
    <summary>Photo adjustments</summary>
    <div class="field">
      <label for="s-bright">Brightness</label>
      <input
        id="s-bright"
        type="range"
        min="-100"
        max="100"
        step="1"
        value={settings.brightness}
        oninput={(e) => setNum('brightness', e)}
      />
      <output for="s-bright">{signed(settings.brightness)}</output>
    </div>
    <div class="field">
      <label for="s-contrast">Contrast</label>
      <input
        id="s-contrast"
        type="range"
        min="-100"
        max="100"
        step="1"
        value={settings.contrast}
        oninput={(e) => setNum('contrast', e)}
      />
      <output for="s-contrast">{signed(settings.contrast)}</output>
    </div>
    <div class="field">
      <label for="s-gamma">Gamma</label>
      <input
        id="s-gamma"
        type="range"
        min="0.3"
        max="3"
        step="0.05"
        value={settings.gamma}
        oninput={(e) => setNum('gamma', e)}
      />
      <output for="s-gamma">{settings.gamma.toFixed(2)}</output>
    </div>
    <div class="checks">
      <label>
        <input type="checkbox" checked={settings.clahe} onchange={(e) => setBool('clahe', e)} />
        Local contrast (CLAHE)
      </label>
    </div>
  </details>

  <div class="actions">
    <button type="button" class="btn" onclick={onreset}>Reset to defaults</button>
  </div>
</section>

<style>
  .checks {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem 1.25rem;
    margin: 0.4rem 0;
  }
  .adjust {
    margin: 0.5rem 0;
  }
  .adjust summary {
    cursor: pointer;
    font-weight: 600;
    padding: 0.2rem 0;
  }
  .adjust[open] summary {
    margin-bottom: 0.25rem;
  }
</style>

<script lang="ts">
  import type { HatchStyle, Settings, ShadeSetting } from '../model/settings';
  import type { PipelineResult } from '../pipeline/run';
  import type { SettingsUpdate } from './settings-store';
  import { commitNumber } from './inputs';

  let {
    settings,
    result,
    update,
  }: { settings: Settings; result: PipelineResult | null; update: SettingsUpdate } = $props();

  const bw = $derived(settings.bw);
  /** Values the pipeline actually used; ignored while they belong to another shade count. */
  const resolved = $derived(
    result?.resolvedShades?.length === bw.shades ? result.resolvedShades : null,
  );
  const autoThresholds = $derived(
    result?.thresholds?.length === bw.shades - 1 ? result.thresholds : null,
  );
  const thresholds = $derived(bw.thresholds ?? autoThresholds);
  const thresholdHint = $derived.by(() => {
    if (bw.thresholds !== null) return 'Set by hand';
    if (autoThresholds && result?.thresholdMethod === 'even') return 'Automatic (evenly spaced)';
    return 'Automatic (tone groups)';
  });

  const styles: { value: HatchStyle; label: string }[] = [
    { value: 'parallel', label: 'Lines' },
    { value: 'cross', label: 'Cross-hatch' },
  ];

  function setBw(patch: Partial<Settings['bw']>): void {
    update((s) => ({ ...s, bw: { ...s.bw, ...patch } }));
  }

  function setShade(i: number, patch: Partial<ShadeSetting>): void {
    update((s) => ({
      ...s,
      bw: {
        ...s.bw,
        shadeSettings: s.bw.shadeSettings.map((sh, j) => (j === i ? { ...sh, ...patch } : sh)),
      },
    }));
  }

  /** Turning auto off starts from the values the pipeline picked. */
  function setAuto(i: number, auto: boolean): void {
    const start = !auto && resolved ? { ...resolved[i] } : {};
    setShade(i, { ...start, auto });
  }

  /** Keeps thresholds strictly increasing by stopping each slider at its neighbors. */
  function setThreshold(i: number, value: number): void {
    if (!thresholds) return;
    const t = [...thresholds];
    const lo = i > 0 ? t[i - 1] + 1 : 1;
    const hi = i < t.length - 1 ? t[i + 1] - 1 : 255;
    t[i] = Math.min(hi, Math.max(lo, Math.round(value)));
    setBw({ thresholds: t });
  }

  function numberFrom(e: Event): number | null {
    const v = (e.currentTarget as HTMLInputElement).valueAsNumber;
    return Number.isFinite(v) ? v : null;
  }

  /** CSS for a small sample of a shade's hatching (about 3 px per mm). */
  function chip(sh: ShadeSetting, angle: number, cross: number): string {
    const k = 3;
    const sp = Math.max(2, sh.spacingMm * k);
    const lw = Math.max(1, Math.min(sp - 1, sh.widthMm * k));
    const stripes = (deg: number, gap: string) =>
      `repeating-linear-gradient(${-deg}deg, var(--ink) 0 ${lw}px, ${gap} ${lw}px ${sp}px)`;
    if (sh.style === 'cross') return `background: ${stripes(angle + cross, 'transparent')}, ${stripes(angle, '#fff')}`;
    return `background: ${stripes(angle, '#fff')}`;
  }
</script>

<section class="section" aria-labelledby="bw-heading">
  <h2 id="bw-heading">Black and white</h2>

  <div class="field">
    <label for="bw-shades">Shades</label>
    <input
      id="bw-shades"
      type="number"
      min="2"
      max="8"
      step="1"
      value={bw.shades}
      onchange={(e) => commitNumber(e, (v) => setBw({ shades: v }), () => settings.bw.shades)}
    />
    <span class="unit">2 to 8</span>
  </div>

  <label class="check" title="One shade per area of similar colour: a gradient sky stays one shade, and shapes that differ from their surroundings only in colour keep their outline. Off: shades follow the gray of every pixel.">
    <input type="checkbox" checked={bw.regions} onchange={(e) => setBw({ regions: (e.currentTarget as HTMLInputElement).checked })} />
    Colour regions
  </label>

  <table class="shades">
    <caption class="visually-hidden">Shades from black to white</caption>
    <thead>
      <tr>
        <th scope="col"><span class="visually-hidden">Shade</span></th>
        <th scope="col">Style</th>
        <th scope="col">Spacing</th>
        <th scope="col">Width</th>
        <th scope="col">Auto</th>
      </tr>
    </thead>
    <tbody>
      {#each bw.shadeSettings as sh, i (i)}
        {@const n = i + 1}
        {@const shown = sh.auto && resolved ? resolved[i] : sh}
        <!-- The chip shows what is drawn: manual lines and gaps below the minimum are raised. -->
        {@const drawn = resolved ? resolved[i] : sh}
        <tr>
          <th scope="row">
            <span class="num">{n}</span>
            {#if i === 0}
              <span class="chip" style="background: var(--ink)" aria-hidden="true"></span>
            {:else if i === bw.shades - 1}
              <span class="chip" style="background: #fff" aria-hidden="true"></span>
            {:else}
              <span class="chip" style={chip(drawn, bw.hatchAngleDeg, bw.crossAngleDeg)} aria-hidden="true"></span>
            {/if}
          </th>
          {#if i === 0}
            <td colspan="4" class="fixed">Black, solid</td>
          {:else if i === bw.shades - 1}
            <td colspan="4" class="fixed">White, carved away</td>
          {:else}
            <td>
              <select
                aria-label="Shade {n} style"
                value={shown.style}
                disabled={sh.auto}
                onchange={(e) => setShade(i, { style: (e.currentTarget as HTMLSelectElement).value as HatchStyle })}
              >
                {#each styles as st (st.value)}
                  <option value={st.value}>{st.label}</option>
                {/each}
              </select>
            </td>
            <td>
              <input
                type="number"
                aria-label="Shade {n} spacing in mm"
                min="0.1"
                max="50"
                step="0.1"
                value={+shown.spacingMm.toFixed(2)}
                disabled={sh.auto}
                onchange={(e) =>
                  commitNumber(
                    e,
                    (v) => setShade(i, { spacingMm: v }),
                    () => +settings.bw.shadeSettings[i].spacingMm.toFixed(2),
                  )}
              />
            </td>
            <td>
              <input
                type="number"
                aria-label="Shade {n} line width in mm"
                min="0.1"
                max="20"
                step="0.1"
                value={+shown.widthMm.toFixed(2)}
                disabled={sh.auto}
                onchange={(e) =>
                  commitNumber(
                    e,
                    (v) => setShade(i, { widthMm: v }),
                    () => +settings.bw.shadeSettings[i].widthMm.toFixed(2),
                  )}
              />
            </td>
            <td>
              <input
                type="checkbox"
                aria-label="Shade {n} automatic"
                checked={sh.auto}
                onchange={(e) => setAuto(i, (e.currentTarget as HTMLInputElement).checked)}
              />
            </td>
          {/if}
        </tr>
      {/each}
    </tbody>
  </table>
  <p class="hint">
    Spacing and width in mm. Auto steps the shades evenly from black to white. Lines and gaps
    under the min line/gap are widened.
  </p>

  {#if result && result.warnings.length > 0}
    <ul class="warnings" aria-label="Warnings">
      {#each result.warnings as w (w)}
        <li>{w}</li>
      {/each}
    </ul>
  {/if}

  <h3>Thresholds</h3>
  {#if thresholds}
    {#each thresholds as t, i (i)}
      <div class="field">
        <label for="bw-threshold-{i}"><span class="visually-hidden">Threshold </span>{i + 1} to {i + 2}</label>
        <input
          id="bw-threshold-{i}"
          type="range"
          min="1"
          max="255"
          step="1"
          value={t}
          oninput={(e) => commitNumber(e, (v) => setThreshold(i, v), () => thresholds?.[i] ?? t)}
        />
        <output for="bw-threshold-{i}">{t}</output>
      </div>
    {/each}
  {:else}
    <p class="hint">Set automatically once the preview is drawn.</p>
  {/if}
  <div class="actions">
    <button type="button" class="btn" disabled={bw.thresholds === null} onclick={() => setBw({ thresholds: null })}>
      Auto thresholds
    </button>
    <span class="hint">{thresholdHint}</span>
  </div>

  <h3>Hatching</h3>
  <div class="field">
    <label for="bw-angle">Hatch angle</label>
    <input
      id="bw-angle"
      type="range"
      min="0"
      max="180"
      step="1"
      value={bw.hatchAngleDeg}
      oninput={(e) => {
        const v = numberFrom(e);
        if (v !== null) setBw({ hatchAngleDeg: v });
      }}
    />
    <output for="bw-angle">{bw.hatchAngleDeg} deg</output>
  </div>
  <div class="field">
    <label for="bw-cross">Cross angle</label>
    <select
      id="bw-cross"
      value={bw.crossAngleDeg}
      onchange={(e) => setBw({ crossAngleDeg: Number((e.currentTarget as HTMLSelectElement).value) === 60 ? 60 : 90 })}
    >
      <option value={90}>90 deg (squares)</option>
      <option value={60}>60 deg (diamonds)</option>
    </select>
    <span></span>
  </div>
</section>

<style>
  .check {
    display: block;
    margin: 0.4rem 0;
  }
  .shades {
    width: 100%;
    border-collapse: collapse;
    margin: 0.5rem 0 0.25rem;
  }
  .shades thead th {
    font-weight: 500;
    font-size: 0.75rem;
    color: var(--ink-soft);
    text-align: left;
    padding: 0 0.25rem 0.25rem;
  }
  .shades td,
  .shades tbody th {
    padding: 0.2rem 0.25rem;
    vertical-align: middle;
  }
  .shades tbody th {
    font-weight: 600;
    text-align: left;
    white-space: nowrap;
  }
  .shades tbody tr + tr {
    border-top: 1px solid var(--rule-faint);
  }
  .num {
    display: inline-block;
    width: 1rem;
    font-variant-numeric: tabular-nums;
  }
  .chip {
    display: inline-block;
    width: 1.5rem;
    height: 1.5rem;
    vertical-align: middle;
    border: 1px solid var(--ink);
    border-radius: 2px;
  }
  .fixed {
    color: var(--ink-soft);
  }
  .shades select {
    width: 100%;
  }
  .shades input[type='number'] {
    width: 3.6rem;
  }
  .warnings {
    margin: 0.5rem 0;
    padding: 0.5rem 0.75rem 0.5rem 1.75rem;
    background: var(--warn-bg);
    border-left: 3px solid var(--accent);
    font-size: 0.8125rem;
  }
</style>

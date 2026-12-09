<script lang="ts">
  import type { Mode } from '../model/settings';

  let { mode, onchange }: { mode: Mode; onchange: (m: Mode) => void } = $props();

  const options: { value: Mode; label: string }[] = [
    { value: 'bw', label: 'Black and white' },
    { value: 'color', label: 'Color' },
  ];
</script>

<fieldset class="section mode">
  <legend><h2>Mode</h2></legend>
  <div class="segmented">
    {#each options as o (o.value)}
      <label class:checked={mode === o.value}>
        <input
          type="radio"
          name="mode"
          value={o.value}
          checked={mode === o.value}
          onchange={() => onchange(o.value)}
        />
        {o.label}
      </label>
    {/each}
  </div>
</fieldset>

<style>
  .mode {
    border: 0;
    margin: 0;
    min-width: 0;
  }
  legend {
    padding: 0;
    float: left;
    width: 100%;
  }
</style>

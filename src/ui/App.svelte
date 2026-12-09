<script lang="ts">
  import { onMount } from 'svelte';
  import { createEngine, createPipelineWorker } from '../engine/engine';

  let status = $state('Loading image engine...');

  onMount(() => {
    const worker = createPipelineWorker();
    const engine = createEngine(worker);
    engine.onReady(() => (status = 'Engine ready'));
    engine.onError((m) => (status = `Engine failed: ${m}`));
    return () => {
      engine.dispose();
      worker.terminate();
    };
  });
</script>

<main>
  <h1>Lino Sketch Drawer</h1>
  <button type="button" disabled>Open photo</button>
  <p>{status}</p>
</main>

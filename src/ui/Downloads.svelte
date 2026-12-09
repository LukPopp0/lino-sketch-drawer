<script lang="ts">
  import type { PipelineResult } from '../pipeline/run';
  import { exportFileName, toSvg } from '../export/svg';

  let {
    result,
    busy,
    primary,
    renderError = null,
  }: { result: PipelineResult | null; busy: boolean; primary: boolean; renderError?: string | null } = $props();
  const locked = $derived(!result || busy || renderError !== null);

  let error = $state('');
  /** jsPDF is large: it is loaded on the first PDF download. */
  let loadingPdf = $state(false);

  function save(data: string | Uint8Array<ArrayBuffer>, type: string, ext: 'svg' | 'pdf'): void {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = exportFileName(ext, new Date());
    document.body.append(a);
    a.click();
    a.remove();
    // Give the browser a moment to start the download before the URL goes away.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function download(ext: 'svg' | 'pdf'): Promise<void> {
    if (!result) return;
    const doc = result.doc;
    error = '';
    try {
      if (ext === 'svg') {
        save(toSvg(doc), 'image/svg+xml', 'svg');
      } else {
        loadingPdf = true;
        const { toPdf } = await import('../export/pdf');
        save(toPdf(doc) as Uint8Array<ArrayBuffer>, 'application/pdf', 'pdf');
      }
    } catch (e) {
      error = `Could not create the ${ext.toUpperCase()} file: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      loadingPdf = false;
    }
  }
</script>

<section class="section" aria-labelledby="dl-heading">
  <h2 id="dl-heading">Download</h2>
  <div class="actions">
    <button type="button" class="btn" class:primary disabled={locked} onclick={() => download('svg')}>
      Download SVG
    </button>
    <button type="button" class="btn" class:primary disabled={locked || loadingPdf} onclick={() => download('pdf')}>
      Download PDF
    </button>
  </div>
  <p class="hint" aria-live="polite">
    {#if renderError}
      <span class="error">The drawing failed: {renderError}</span>
    {:else if error}
      <span class="error">{error}</span>
    {:else if !result}
      Available once the preview is drawn.
    {:else if busy}
      Available once the preview is up to date.
    {:else if result.palette}
      Sized in mm. The PDF has all colors on page 1, then one page per block, with registration marks.
    {:else}
      Sized in mm, ready to transfer to the block.
    {/if}
  </p>
</section>

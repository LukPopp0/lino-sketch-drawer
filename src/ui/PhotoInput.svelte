<script module lang="ts">
  export interface Photo {
    /** Pixels for the eyedropper (and the copy sent to the engine). */
    image: ImageData;
    /** Drawable copy of the same pixels for the preview. */
    source: OffscreenCanvas;
    name: string;
  }

  /**
   * Photos are scaled down once to this long side (the pipeline's working size cap), so the
   * engine, the preview and the eyedropper all use the same, smaller copy.
   */
  const MAX_SIDE_PX = 2400;

  export async function decodePhoto(file: File): Promise<Photo> {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    try {
      const k = Math.min(1, MAX_SIDE_PX / Math.max(bmp.width, bmp.height));
      const w = Math.max(1, Math.round(bmp.width * k));
      const h = Math.max(1, Math.round(bmp.height * k));
      const source = new OffscreenCanvas(w, h);
      const ctx = source.getContext('2d');
      if (!ctx) throw new Error('No 2D canvas available');
      ctx.drawImage(bmp, 0, 0, w, h);
      return { image: ctx.getImageData(0, 0, w, h), source, name: file.name };
    } finally {
      bmp.close();
    }
  }
</script>

<script lang="ts">
  let { photo, onphoto }: { photo: Photo | null; onphoto: (p: Photo) => void } = $props();

  let input: HTMLInputElement;
  let error = $state('');
  let loading = $state(false);

  async function onchange(): Promise<void> {
    const file = input.files?.[0];
    input.value = ''; // so picking the same file again still fires
    if (file) await open(file);
  }

  /** Opens a photo file (from the file picker or dropped on the preview). */
  export async function open(file: File): Promise<void> {
    if (loading) return;
    error = '';
    loading = true;
    try {
      onphoto(await decodePhoto(file));
    } catch {
      error = `Could not open "${file.name}" as an image. Try a JPEG or PNG.`;
    } finally {
      loading = false;
    }
  }
</script>

<section class="section photo" aria-labelledby="photo-heading">
  <h2 id="photo-heading" class="visually-hidden">Photo</h2>
  <input
    bind:this={input}
    class="visually-hidden"
    type="file"
    accept="image/*"
    tabindex="-1"
    aria-hidden="true"
    {onchange}
  />
  <button type="button" class="btn" class:primary={!photo} onclick={() => input.click()} disabled={loading}>
    Open photo
  </button>
  <p class="hint" aria-live="polite">
    {#if loading}
      Reading photo...
    {:else if error}
      <span class="error">{error}</span>
    {:else if photo}
      {photo.name}, {photo.image.width} x {photo.image.height} px
    {:else}
      The photo stays on this device.
    {/if}
  </p>
</section>

<style>
  .photo {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }
  .photo .hint {
    margin: 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>

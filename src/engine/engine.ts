import type { Settings } from '../model/settings';
import type { PipelineResult } from '../pipeline/run';
import type { Req, Res } from '../worker/protocol';

export interface Engine {
  /** Takes ownership: the ImageData buffer is transferred to the worker and must not be used afterwards. */
  setImage(img: ImageData): void;
  /** Debounced. Queued until the worker is ready and an image is set; only the latest settings are kept. */
  render(s: Settings): void;
  onResult(cb: (r: PipelineResult) => void): void;
  onError(cb: (m: string) => void): void;
  onBusy(cb: (busy: boolean) => void): void;
  /** Fires once the worker has loaded OpenCV. */
  onReady(cb: () => void): void;
  /** Cancels the pending debounce and stops all callbacks. */
  dispose(): void;
}

/** Creates the real pipeline worker (kept separate so tests can inject a fake). */
export function createPipelineWorker(): Worker {
  return new Worker(new URL('../worker/pipeline.worker.ts', import.meta.url), { type: 'module' });
}

export function createEngine(
  worker: Pick<Worker, 'postMessage' | 'addEventListener'>,
  opts: { debounceMs?: number } = {},
): Engine {
  const debounceMs = opts.debounceMs ?? 150;
  const resultCbs: ((r: PipelineResult) => void)[] = [];
  const errorCbs: ((m: string) => void)[] = [];
  const busyCbs: ((b: boolean) => void)[] = [];
  const readyCbs: (() => void)[] = [];

  let ready = false;
  let hasImage = false;
  let nextId = 1;
  let newestRenderId = 0;
  let busy = false;
  let queued: Settings | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const setBusy = (b: boolean): void => {
    if (busy === b) return;
    busy = b;
    busyCbs.forEach((cb) => cb(b));
  };
  const fail = (m: string): void => {
    setBusy(false);
    errorCbs.forEach((cb) => cb(m));
  };

  const send = (s: Settings): void => {
    if (!ready || !hasImage) {
      queued = s;
      return;
    }
    queued = null;
    newestRenderId = nextId++;
    setBusy(true);
    const msg: Req = { type: 'render', id: newestRenderId, settings: s };
    worker.postMessage(msg);
  };
  const flush = (): void => {
    if (queued && ready && hasImage) send(queued);
  };

  worker.addEventListener('message', (ev: Event) => {
    if (disposed) return;
    const res = (ev as MessageEvent<Res>).data;
    if (res.type === 'ready') {
      ready = true;
      readyCbs.forEach((cb) => cb());
      flush();
    } else if (res.type === 'result') {
      if (res.id < newestRenderId) return;
      setBusy(false);
      resultCbs.forEach((cb) => cb(res.result));
    } else if (res.type === 'error') {
      // Errors for superseded renders are stale; id 0 (load failure) always counts.
      if (res.id !== 0 && res.id < newestRenderId) return;
      fail(res.message);
    }
  });
  worker.addEventListener('error', (ev: Event) => {
    if (disposed) return;
    fail((ev as ErrorEvent).message || 'Worker error');
  });

  return {
    setImage(img) {
      if (disposed) return;
      hasImage = true;
      // A result still in flight belongs to the previous image.
      newestRenderId = nextId;
      setBusy(false);
      const msg: Req = { type: 'image', id: nextId++, image: img };
      worker.postMessage(msg, [img.data.buffer]);
      flush();
    },
    render(s) {
      if (disposed) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        send(s);
      }, debounceMs);
    },
    onResult: (cb) => void resultCbs.push(cb),
    onError: (cb) => void errorCbs.push(cb),
    onBusy: (cb) => void busyCbs.push(cb),
    onReady: (cb) => void readyCbs.push(cb),
    dispose() {
      disposed = true;
      if (timer) clearTimeout(timer);
      timer = null;
      queued = null;
    },
  };
}

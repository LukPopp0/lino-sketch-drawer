import { DEFAULT_SETTINGS, type Settings } from '../model/settings';
import type { PipelineResult } from '../pipeline/run';
import type { Req, Res } from '../worker/protocol';

export interface Engine {
  /**
   * Takes ownership: the ImageData buffer is transferred to the worker and must not be used afterwards.
   * If render() was ever called, the last settings are re-sent automatically for the new image.
   */
  setImage(img: ImageData): void;
  /**
   * Debounced. At most one render is in flight; while one runs, or before the worker is ready
   * and an image is set, only the latest settings are kept and sent when possible.
   */
  render(s: Settings): void;
  /** cb also gets the settings the result was rendered with. */
  onResult(cb: (r: PipelineResult, s: Settings) => void): void;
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
  const resultCbs: ((r: PipelineResult, s: Settings) => void)[] = [];
  const errorCbs: ((m: string) => void)[] = [];
  const busyCbs: ((b: boolean) => void)[] = [];
  const readyCbs: (() => void)[] = [];

  let ready = false;
  let hasImage = false;
  let nextId = 1;
  let newestRenderId = 0;
  let busy = false;
  let queued: Settings | null = null;
  let lastSettings: Settings | null = null;
  let inFlight: number | null = null;
  let inFlightSettings: Settings = DEFAULT_SETTINGS;
  let loadFailed = false;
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
    if (!ready || !hasImage || inFlight !== null) {
      queued = s;
      return;
    }
    queued = null;
    newestRenderId = nextId++;
    inFlight = newestRenderId;
    inFlightSettings = s;
    setBusy(true);
    const msg: Req = { type: 'render', id: newestRenderId, settings: s };
    worker.postMessage(msg);
  };
  const flush = (): void => {
    if (queued) send(queued);
  };

  worker.addEventListener('message', (ev: Event) => {
    if (disposed) return;
    const res = (ev as MessageEvent<Res>).data;
    if (res.type === 'ready') {
      ready = true;
      readyCbs.forEach((cb) => cb());
      flush();
    } else if (res.type === 'result') {
      // Safety net: results for superseded ids or an earlier image are dropped.
      if (res.id < newestRenderId) return;
      inFlight = null;
      resultCbs.forEach((cb) => cb(res.result, inFlightSettings));
      if (queued) flush();
      else setBusy(false);
    } else if (res.type === 'error') {
      if (res.id === 0) {
        // Load failure: report once, then stay quiet.
        if (loadFailed) return;
        loadFailed = true;
        inFlight = null;
        queued = null;
        fail(res.message);
        return;
      }
      if (loadFailed || res.id < newestRenderId) return;
      inFlight = null;
      fail(res.message);
      flush();
    }
  });
  const failInFlight = (m: string): void => {
    if (disposed) return;
    inFlight = null;
    queued = null;
    fail(m);
  };
  worker.addEventListener('error', (ev: Event) => {
    failInFlight((ev as ErrorEvent).message || 'Worker error');
  });
  worker.addEventListener('messageerror', () => {
    failInFlight('Worker message could not be deserialized');
  });

  return {
    setImage(img) {
      if (disposed) return;
      hasImage = true;
      // A result still in flight belongs to the previous image.
      newestRenderId = nextId;
      inFlight = null;
      setBusy(false);
      const msg: Req = { type: 'image', id: nextId++, image: img };
      worker.postMessage(msg, [img.data.buffer]);
      // A pending debounce will send the newest settings itself.
      if (!timer && lastSettings && !queued) queued = lastSettings;
      flush();
    },
    render(s) {
      if (disposed) return;
      lastSettings = s;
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

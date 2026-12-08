export type CV = typeof import('@techstark/opencv-js');

const INIT_TIMEOUT_MS = 30000;

let cached: Promise<CV> | null = null;

function isThenable(x: unknown): x is PromiseLike<CV> {
  return typeof (x as { then?: unknown } | null)?.then === 'function';
}

function isNode(): boolean {
  return (
    typeof process !== 'undefined' &&
    !!process.versions?.node &&
    typeof window === 'undefined'
  );
}

async function loadModule(): Promise<unknown> {
  if (isNode()) {
    // In Node the package exports a Promise. Vitest's ESM interop cannot
    // import that (it calls Promise.prototype.then on the module namespace),
    // so use plain CommonJS require here.
    const nodeModule = 'node:module';
    const { createRequire } = await import(/* @vite-ignore */ nodeModule);
    return createRequire(import.meta.url)('@techstark/opencv-js');
  }
  const mod: unknown = await import('@techstark/opencv-js');
  return (mod as { default?: unknown }).default ?? mod;
}

async function init(): Promise<CV> {
  const raw = await loadModule();
  // Promise export (Node) or the cv object itself (browser).
  const cv = (isThenable(raw) ? await raw : raw) as CV & { onRuntimeInitialized?: () => void };
  if (cv && typeof cv.Mat === 'function') return cv;
  // Runtime not ready yet: wait for it (chaining any existing handler).
  return new Promise<CV>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('OpenCV failed to initialize')), INIT_TIMEOUT_MS);
    const previous = cv.onRuntimeInitialized;
    cv.onRuntimeInitialized = () => {
      clearTimeout(timer);
      previous?.();
      resolve(cv);
    };
  });
}

/** Loads OpenCV.js once and caches the instance. */
export function loadCv(): Promise<CV> {
  if (!cached) {
    cached = init().catch((e) => {
      cached = null;
      throw e;
    });
  }
  return cached;
}

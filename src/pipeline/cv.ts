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

// Wrapped in an object: returning the thenable directly from an async function
// would make the runtime try to resolve it.
async function loadModule(): Promise<{ raw: unknown }> {
  if (isNode()) {
    // In Node the package exports a Promise. Vitest's ESM interop cannot
    // import that (it calls Promise.prototype.then on the module namespace),
    // so use plain CommonJS require here.
    const nodeModule = 'node:module';
    const { createRequire } = await import(/* @vite-ignore */ nodeModule);
    return { raw: createRequire(import.meta.url)('@techstark/opencv-js') };
  }
  return { raw: await loadBrowserModule() };
}

// The package is a UMD file whose export is a Promise. Bundling it with a
// normal `import('@techstark/opencv-js')` makes Vite/Rolldown wrap that Promise
// in a fake Promise object, which no longer resolves ("incompatible receiver").
// So load the file as an asset, wrap it in a tiny ES module and import that
// natively: the default export is then the genuine Promise.
async function loadBrowserModule(): Promise<unknown> {
  const { default: url } = await import('@techstark/opencv-js/dist/opencv.js?url');
  const res = await fetch(url);
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || type.includes('text/html')) {
    throw new Error(`Could not load OpenCV (${res.status} ${type || 'no content-type'}) from ${url}`);
  }
  const source = await res.text();
  const wrapped = `const module = { exports: {} };\n${source}\nexport default module.exports;`;
  const blobUrl = URL.createObjectURL(new Blob([wrapped], { type: 'text/javascript' }));
  try {
    const mod = (await import(/* @vite-ignore */ blobUrl)) as { default: unknown };
    return mod.default;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

async function init(): Promise<CV> {
  const { raw } = await loadModule();
  // Both paths hand us the package's genuine Promise export (Node via
  // require, browser via the native import above); await it. If it is already
  // the ready cv object, use it directly.
  const cv = (isThenable(raw) ? await raw : raw) as CV & {
    onRuntimeInitialized?: () => void;
  };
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

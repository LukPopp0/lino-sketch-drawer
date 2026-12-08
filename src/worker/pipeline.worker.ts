/// <reference lib="webworker" />
import { loadCv } from '../pipeline/cv';
import { Pipeline } from '../pipeline/run';
import { handleMessage } from './handler';
import type { Req, Res } from './protocol';

const post = (res: Res): void => self.postMessage(res);
const describe = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const pipelinePromise = loadCv().then((cv) => {
  const pipeline = new Pipeline(cv);
  post({ type: 'ready' });
  return pipeline;
});

// Load failure is reported once with id 0; later requests also get an error.
pipelinePromise.catch((e) => post({ type: 'error', id: 0, message: `OpenCV failed to load: ${describe(e)}` }));

// Messages that arrive while OpenCV loads wait here; the chain keeps them in order.
let queue: Promise<unknown> = Promise.resolve();

self.addEventListener('message', (ev: MessageEvent<Req>) => {
  const msg = ev.data;
  // Each step must never reject, or the chain would stop answering later messages.
  queue = queue.then(async () => {
    try {
      let pipeline: Pipeline;
      try {
        pipeline = await pipelinePromise;
      } catch (e) {
        post({ type: 'error', id: msg.id, message: `OpenCV failed to load: ${describe(e)}` });
        return;
      }
      const res = handleMessage(pipeline, msg);
      if (res) post(res);
    } catch (e) {
      // e.g. DataCloneError while posting a result
      try {
        post({ type: 'error', id: msg.id, message: `Worker failed: ${describe(e)}` });
      } catch {
        // nothing more we can do
      }
    }
  });
});

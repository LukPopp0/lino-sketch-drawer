import type { Pipeline } from '../pipeline/run';
import type { Req, Res } from './protocol';

/**
 * Applies one request to the pipeline. Never throws: failures become an
 * `error` response. A successful image request has no response (null).
 */
export function handleMessage(pipeline: Pick<Pipeline, 'setImage' | 'run'>, msg: Req): Res | null {
  try {
    if (msg.type === 'image') {
      pipeline.setImage(msg.image);
      return null;
    }
    return { type: 'result', id: msg.id, result: pipeline.run(msg.settings) };
  } catch (e) {
    return { type: 'error', id: msg.id, message: e instanceof Error ? e.message : String(e) };
  }
}

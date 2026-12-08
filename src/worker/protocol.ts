import type { Settings } from '../model/settings';
import type { PipelineResult } from '../pipeline/run';

export type Req =
  | { type: 'image'; id: number; image: ImageData }
  | { type: 'render'; id: number; settings: Settings };

export type Res =
  | { type: 'ready' }
  | { type: 'result'; id: number; result: PipelineResult }
  | { type: 'error'; id: number; message: string };

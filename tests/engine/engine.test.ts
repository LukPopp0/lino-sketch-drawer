import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEngine } from '../../src/engine/engine';
import { DEFAULT_SETTINGS } from '../../src/model/settings';
import type { PipelineResult } from '../../src/pipeline/run';
import type { Req, Res } from '../../src/worker/protocol';

class FakeWorker {
  posted: Req[] = [];
  private listeners: Record<string, ((ev: Event) => void)[]> = {};
  transfers: Transferable[][] = [];
  postMessage(msg: Req, transfer?: Transferable[]): void {
    this.posted.push(msg);
    if (transfer) this.transfers.push(transfer);
  }
  addEventListener(type: string, cb: (ev: Event) => void): void {
    (this.listeners[type] ??= []).push(cb);
  }
  emit(res: Res): void {
    this.listeners.message?.forEach((cb) => cb({ data: res } as unknown as Event));
  }
  emitError(message: string): void {
    this.listeners.error?.forEach((cb) => cb({ message } as unknown as Event));
  }
  renders(): Extract<Req, { type: 'render' }>[] {
    return this.posted.filter((m): m is Extract<Req, { type: 'render' }> => m.type === 'render');
  }
}

const img = (): ImageData =>
  ({ width: 1, height: 1, data: new Uint8ClampedArray(4) }) as unknown as ImageData;
const fakeResult = (tag: string): PipelineResult => ({ tag }) as unknown as PipelineResult;

function setup(debounceMs = 100) {
  const w = new FakeWorker();
  const engine = createEngine(w as never, { debounceMs });
  const results: PipelineResult[] = [];
  const errors: string[] = [];
  const busy: boolean[] = [];
  engine.onResult((r) => results.push(r));
  engine.onError((m) => errors.push(m));
  engine.onBusy((b) => busy.push(b));
  return { w, engine, results, errors, busy };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('engine', () => {
  it('debounces rapid renders into one message', () => {
    const { w, engine } = setup();
    w.emit({ type: 'ready' });
    engine.setImage(img());
    engine.render(DEFAULT_SETTINGS);
    vi.advanceTimersByTime(20);
    engine.render(DEFAULT_SETTINGS);
    vi.advanceTimersByTime(20);
    engine.render(DEFAULT_SETTINGS);
    vi.advanceTimersByTime(200);
    expect(w.renders()).toHaveLength(1);
  });

  it('drops stale results', () => {
    const { w, engine, results } = setup();
    w.emit({ type: 'ready' });
    engine.setImage(img());
    engine.render(DEFAULT_SETTINGS);
    vi.advanceTimersByTime(100);
    engine.render(DEFAULT_SETTINGS);
    vi.advanceTimersByTime(100);
    const [a, b] = w.renders().map((m) => m.id);
    w.emit({ type: 'result', id: b, result: fakeResult('new') });
    w.emit({ type: 'result', id: a, result: fakeResult('old') });
    expect(results).toEqual([fakeResult('new')]);
  });

  it('reports errors and clears busy', () => {
    const { w, engine, errors, busy } = setup();
    w.emit({ type: 'ready' });
    engine.setImage(img());
    engine.render(DEFAULT_SETTINGS);
    vi.advanceTimersByTime(100);
    w.emit({ type: 'error', id: w.renders()[0].id, message: 'boom' });
    expect(errors).toEqual(['boom']);
    expect(busy).toEqual([true, false]);
  });

  it('queues renders until ready and an image is set, keeping the latest', () => {
    const { w, engine } = setup(0);
    engine.render({ ...DEFAULT_SETTINGS, detail: 10 });
    vi.advanceTimersByTime(1);
    engine.render({ ...DEFAULT_SETTINGS, detail: 20 });
    vi.advanceTimersByTime(1);
    expect(w.renders()).toHaveLength(0);
    w.emit({ type: 'ready' });
    expect(w.renders()).toHaveLength(0);
    engine.setImage(img());
    expect(w.renders()).toHaveLength(1);
    expect(w.renders()[0].settings.detail).toBe(20);
  });

  it('transfers the image buffer to the worker', () => {
    const { w, engine } = setup();
    const image = img();
    engine.setImage(image);
    expect(w.transfers).toEqual([[image.data.buffer]]);
  });

  it('treats worker error events as errors', () => {
    const { w, errors } = setup();
    w.emitError('crashed');
    expect(errors).toEqual(['crashed']);
  });

  it('debounce posts the last settings', () => {
    const { w, engine } = setup();
    w.emit({ type: 'ready' });
    engine.setImage(img());
    engine.render({ ...DEFAULT_SETTINGS, detail: 1 });
    engine.render({ ...DEFAULT_SETTINGS, detail: 2 });
    engine.render({ ...DEFAULT_SETTINGS, detail: 3 });
    vi.advanceTimersByTime(100);
    expect(w.renders().map((m) => m.settings.detail)).toEqual([3]);
  });

  it('drops a stale error and stays busy while superseded', () => {
    const { w, engine, errors, results, busy } = setup();
    w.emit({ type: 'ready' });
    engine.setImage(img());
    engine.render(DEFAULT_SETTINGS);
    vi.advanceTimersByTime(100);
    engine.render(DEFAULT_SETTINGS);
    vi.advanceTimersByTime(100);
    const [a, b] = w.renders().map((m) => m.id);
    w.emit({ type: 'error', id: a, message: 'old' });
    w.emit({ type: 'result', id: a, result: fakeResult('old') });
    expect(errors).toEqual([]);
    expect(results).toEqual([]);
    expect(busy).toEqual([true]);
    w.emit({ type: 'result', id: b, result: fakeResult('new') });
    expect(busy).toEqual([true, false]);
  });

  it('delivers an id-0 load error even after renders were sent', () => {
    const { w, engine, errors } = setup();
    w.emit({ type: 'ready' });
    engine.setImage(img());
    engine.render(DEFAULT_SETTINGS);
    vi.advanceTimersByTime(100);
    w.emit({ type: 'error', id: 0, message: 'load failed' });
    expect(errors).toEqual(['load failed']);
  });

  it('fires onReady', () => {
    const { w, engine } = setup();
    let n = 0;
    engine.onReady(() => n++);
    w.emit({ type: 'ready' });
    expect(n).toBe(1);
  });

  it('setImage drops a result still in flight for the old image', () => {
    const { w, engine, results } = setup();
    w.emit({ type: 'ready' });
    engine.setImage(img());
    engine.render(DEFAULT_SETTINGS);
    vi.advanceTimersByTime(100);
    const id = w.renders()[0].id;
    engine.setImage(img());
    w.emit({ type: 'result', id, result: fakeResult('old image') });
    expect(results).toEqual([]);
  });

  it('dispose cancels the debounce and silences callbacks', () => {
    const { w, engine, results } = setup();
    w.emit({ type: 'ready' });
    engine.setImage(img());
    engine.render(DEFAULT_SETTINGS);
    engine.dispose();
    vi.advanceTimersByTime(200);
    expect(w.renders()).toHaveLength(0);
    w.emit({ type: 'result', id: 99, result: fakeResult('x') });
    expect(results).toEqual([]);
  });
});

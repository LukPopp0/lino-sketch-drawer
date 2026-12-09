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
  emitMessageError(): void {
    this.listeners.messageerror?.forEach((cb) => cb({} as Event));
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

  it('keeps one render in flight and sends the latest queued settings after the answer', () => {
    const { w, engine, results, busy } = setup();
    w.emit({ type: 'ready' });
    engine.setImage(img());
    engine.render({ ...DEFAULT_SETTINGS, detail: 1 });
    vi.advanceTimersByTime(100);
    engine.render({ ...DEFAULT_SETTINGS, detail: 2 });
    vi.advanceTimersByTime(100);
    engine.render({ ...DEFAULT_SETTINGS, detail: 3 });
    vi.advanceTimersByTime(100);
    expect(w.renders()).toHaveLength(1);
    w.emit({ type: 'result', id: w.renders()[0].id, result: fakeResult('first') });
    expect(w.renders()).toHaveLength(2);
    expect(w.renders()[1].settings.detail).toBe(3);
    expect(busy).toEqual([true]);
    w.emit({ type: 'result', id: w.renders()[1].id, result: fakeResult('last') });
    expect(results).toEqual([fakeResult('first'), fakeResult('last')]);
    expect(busy).toEqual([true, false]);
  });

  it('passes the settings that produced each result', () => {
    const { w, engine } = setup();
    const seen: number[] = [];
    engine.onResult((_r, s) => seen.push(s.detail));
    w.emit({ type: 'ready' });
    engine.setImage(img());
    engine.render({ ...DEFAULT_SETTINGS, detail: 1 });
    vi.advanceTimersByTime(100);
    engine.render({ ...DEFAULT_SETTINGS, detail: 2 });
    vi.advanceTimersByTime(100);
    w.emit({ type: 'result', id: w.renders()[0].id, result: fakeResult('first') });
    w.emit({ type: 'result', id: w.renders()[1].id, result: fakeResult('second') });
    expect(seen).toEqual([1, 2]);
  });

  it('drops results for ids older than the newest render', () => {
    const { w, engine, results } = setup();
    w.emit({ type: 'ready' });
    engine.setImage(img());
    engine.render(DEFAULT_SETTINGS);
    vi.advanceTimersByTime(100);
    engine.setImage(img());
    w.emit({ type: 'result', id: w.renders()[0].id, result: fakeResult('old') });
    expect(results).toEqual([]);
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

  it('drops a stale error from an earlier image', () => {
    const { w, engine, errors } = setup();
    w.emit({ type: 'ready' });
    engine.setImage(img());
    engine.render(DEFAULT_SETTINGS);
    vi.advanceTimersByTime(100);
    const id = w.renders()[0].id;
    engine.setImage(img());
    w.emit({ type: 'error', id, message: 'old' });
    expect(errors).toEqual([]);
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

  it('setImage re-sends the last settings for the new image', () => {
    const { w, engine } = setup();
    w.emit({ type: 'ready' });
    engine.setImage(img());
    engine.render({ ...DEFAULT_SETTINGS, detail: 42 });
    vi.advanceTimersByTime(100);
    w.emit({ type: 'result', id: w.renders()[0].id, result: fakeResult('a') });
    engine.setImage(img());
    expect(w.renders()).toHaveLength(2);
    expect(w.renders()[1].settings.detail).toBe(42);
  });

  it('setImage without a prior render sends no render', () => {
    const { w, engine } = setup();
    w.emit({ type: 'ready' });
    engine.setImage(img());
    expect(w.renders()).toHaveLength(0);
  });

  it('reports a load failure only once', () => {
    const { w, errors } = setup();
    w.emit({ type: 'error', id: 0, message: 'load failed' });
    w.emit({ type: 'error', id: 5, message: 'later' });
    w.emit({ type: 'error', id: 0, message: 'again' });
    expect(errors).toEqual(['load failed']);
  });

  it('messageerror fails the in-flight render and clears busy', () => {
    const { w, engine, errors, busy } = setup();
    w.emit({ type: 'ready' });
    engine.setImage(img());
    engine.render(DEFAULT_SETTINGS);
    vi.advanceTimersByTime(100);
    w.emitMessageError();
    expect(errors).toHaveLength(1);
    expect(busy).toEqual([true, false]);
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

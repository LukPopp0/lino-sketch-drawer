import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { createSettingsStore, renderKey } from '../../src/ui/settings-store';
import { DEFAULT_SETTINGS, type Settings } from '../../src/model/settings';

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('createSettingsStore', () => {
  it('falls back to defaults on bad JSON', () => {
    const store = createSettingsStore(fakeStorage({ 'lino-sketch-settings': '{bad json' }));
    expect(get(store)).toEqual(DEFAULT_SETTINGS);
  });

  it('falls back to defaults when storage is empty', () => {
    expect(get(createSettingsStore(fakeStorage()))).toEqual(DEFAULT_SETTINGS);
  });

  it('loads and clamps stored settings', () => {
    const raw = JSON.stringify({ ...DEFAULT_SETTINGS, detail: 500, mode: 'color' });
    const s = get(createSettingsStore(fakeStorage({ 'lino-sketch-settings': raw })));
    expect(s.detail).toBe(100);
    expect(s.mode).toBe('color');
  });

  it('saves changes to storage', () => {
    const storage = fakeStorage({ 'lino-sketch-settings': '{bad json' });
    const store = createSettingsStore(storage);
    store.update((s) => ({ ...s, detail: 10 }));
    expect(storage.data.get('lino-sketch-settings')).toContain('"detail":10');
  });

  it('clamps updates, resizing per-shade arrays', () => {
    const store = createSettingsStore(fakeStorage());
    store.update((s) => ({ ...s, bw: { ...s.bw, shades: 6 } }));
    expect(get(store).bw.shadeSettings).toHaveLength(6);
  });

  it('reset() restores defaults', () => {
    const storage = fakeStorage();
    const store = createSettingsStore(storage, 'k');
    store.update((s) => ({ ...s, detail: 10, mirror: true }));
    store.reset();
    expect(get(store)).toEqual(DEFAULT_SETTINGS);
    expect(JSON.parse(storage.data.get('k') as string)).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps working when storage throws', () => {
    const store = createSettingsStore({
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    });
    expect(get(store)).toEqual(DEFAULT_SETTINGS);
    store.update((s) => ({ ...s, detail: 10 }));
    expect(get(store).detail).toBe(10);
  });
});

describe('renderKey', () => {
  const color = (swatches: Settings['color']['swatches']): Settings => ({
    ...DEFAULT_SETTINGS,
    mode: 'color',
    color: { ...DEFAULT_SETTINGS.color, swatches },
  });

  it('ignores the hex of unlocked swatches', () => {
    const a = color([
      { hex: '#000000', locked: false },
      { hex: '#111111', locked: false },
      { hex: '#222222', locked: false },
    ]);
    const b = color([
      { hex: '#abcdef', locked: false },
      { hex: '#123456', locked: false },
      { hex: '#222222', locked: false },
    ]);
    expect(renderKey(a)).toBe(renderKey(b));
  });

  it('changes with a locked swatch hex or any other setting', () => {
    const a = color([
      { hex: '#000000', locked: true },
      { hex: '#111111', locked: false },
      { hex: '#222222', locked: false },
    ]);
    const b = color([
      { hex: '#ff0000', locked: true },
      { hex: '#111111', locked: false },
      { hex: '#222222', locked: false },
    ]);
    expect(renderKey(a)).not.toBe(renderKey(b));
    expect(renderKey(a)).not.toBe(renderKey({ ...a, detail: 51 }));
  });
});

import { writable, type Writable } from 'svelte/store';
import { clampSettings, type Settings } from '../model/settings';

/** How panels change settings: a pure function from the current settings to the next. */
export type SettingsUpdate = (fn: (s: Settings) => Settings) => void;

export interface SettingsStore extends Writable<Settings> {
  /** Restores the defaults (and saves them). */
  reset(): void;
}

function load(storage: Pick<Storage, 'getItem'>, key: string): Settings {
  try {
    const raw = storage.getItem(key);
    if (raw !== null) return clampSettings(JSON.parse(raw));
  } catch {
    // Unreadable or corrupt: start from the defaults.
  }
  return clampSettings(undefined);
}

/**
 * Settings kept in storage (never the photo). Every value written is passed through
 * clampSettings, so per-shade and per-swatch arrays always match their counts.
 */
export function createSettingsStore(
  storage: Pick<Storage, 'getItem' | 'setItem'>,
  key = 'lino-sketch-settings',
): SettingsStore {
  const store = writable(load(storage, key));
  const set = (s: Settings): void => store.set(clampSettings(s));
  store.subscribe((s) => {
    try {
      storage.setItem(key, JSON.stringify(s));
    } catch {
      // Storage full or blocked: settings still work for this visit.
    }
  });
  return {
    subscribe: store.subscribe,
    set,
    update: (fn) => store.update((s) => clampSettings(fn(s))),
    reset: () => set(clampSettings(undefined)),
  };
}

/**
 * Identity of a render request. Unlocked swatches only display the automatic palette,
 * so their hex is left out: copying the palette into them must not trigger a re-render.
 */
export function renderKey(s: Settings): string {
  const swatches = s.color.swatches.map((w) => (w.locked ? w : { hex: '', locked: false }));
  return JSON.stringify({ ...s, color: { ...s.color, swatches } });
}

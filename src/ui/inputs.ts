import { tick } from 'svelte';

/**
 * Applies the number in an input's change or input event, then shows the value the settings
 * really hold. Svelte does not touch the element when the stored value did not change (a value
 * clamped back to the old one, or an invalid entry), so it is written back here.
 */
export async function commitNumber(e: Event, apply: (v: number) => void, shown: () => number): Promise<void> {
  const el = e.currentTarget as HTMLInputElement;
  const v = el.valueAsNumber;
  if (Number.isFinite(v)) apply(v);
  await tick();
  el.value = String(shown());
}

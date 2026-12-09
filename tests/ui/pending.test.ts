import { describe, expect, it } from 'vitest';
import { pendingAfterResult } from '../../src/ui/pending';

describe('pendingAfterResult', () => {
  it('stays pending when the result is for older settings (render A done, B still debounced)', () => {
    expect(pendingAfterResult(true, 'A', 'B')).toBe(true);
  });

  it('clears when the result is for the latest settings', () => {
    expect(pendingAfterResult(true, 'B', 'B')).toBe(false);
  });

  it('follows a drag: only the last result unlocks', () => {
    let pending = true;
    for (const [res, sent] of [['A', 'B'], ['B', 'C'], ['C', 'D']] as const) {
      pending = pendingAfterResult(pending, res, sent);
      expect(pending).toBe(true);
    }
    expect(pendingAfterResult(pending, 'D', 'D')).toBe(false);
  });

  it('stays clear when nothing was pending', () => {
    expect(pendingAfterResult(false, 'A', 'B')).toBe(false);
  });
});

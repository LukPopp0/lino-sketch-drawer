import { describe, expect, it } from 'vitest';
import { maskArea, maskFromLabels } from '../../src/model/mask';

describe('mask', () => {
  const map = { width: 2, height: 2, data: new Uint8Array([0, 1, 1, 2]), count: 3 };
  it('maskFromLabels', () => {
    const m = maskFromLabels(map, (l) => l === 1);
    expect(m.width).toBe(2);
    expect(m.height).toBe(2);
    expect(Array.from(m.data)).toEqual([0, 1, 1, 0]);
  });
  it('maskArea counts set pixels', () => {
    expect(maskArea(maskFromLabels(map, (l) => l === 1))).toBe(2);
  });
});

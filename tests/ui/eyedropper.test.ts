import { describe, expect, it } from 'vitest';
import { averageColor } from '../../src/ui/eyedropper';
import { makeImage } from '../helpers/images';

/** 10x10, left half black, right half white. */
const halves = () => makeImage(10, 10, (x) => (x < 5 ? [0, 0, 0, 255] : [255, 255, 255, 255]));

describe('averageColor', () => {
  it('returns black inside the black half', () => {
    expect(averageColor(halves(), 1, 5)).toBe('#000000');
  });

  it('averages across the edge to a mid gray', () => {
    // radius 2 around x=5 covers x 3..7: two black columns, three white ones.
    expect(averageColor(halves(), 5, 5, 2)).toBe('#999999');
  });

  it('clips the sample area at the image border', () => {
    expect(averageColor(halves(), 9, 0, 2)).toBe('#ffffff');
    expect(averageColor(halves(), -3, 20, 2)).toBe('#000000');
  });
});

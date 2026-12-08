type Px = [number, number, number, number];

export function makeImage(w: number, h: number, px: (x: number, y: number) => Px): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) data.set(px(x, y), (y * w + x) * 4);
  }
  return { width: w, height: h, data, colorSpace: 'srgb' } as ImageData;
}

/** Left black to right white. */
export function gradientImage(w: number, h: number): ImageData {
  return makeImage(w, h, (x) => {
    const v = Math.round((x / (w - 1)) * 255);
    return [v, v, v, 255];
  });
}

export function solidImage(w: number, h: number, rgba: Px): ImageData {
  return makeImage(w, h, () => rgba);
}

/** White background with a black square and a mid-gray disc. */
export function shapesImage(w: number, h: number): ImageData {
  return makeImage(w, h, (x, y) => {
    if (x > w * 0.1 && x < w * 0.4 && y > h * 0.1 && y < h * 0.5) return [0, 0, 0, 255];
    const dx = x - w * 0.7;
    const dy = y - h * 0.6;
    if (dx * dx + dy * dy < Math.min(w, h) ** 2 * 0.04) return [128, 128, 128, 255];
    return [255, 255, 255, 255];
  });
}

/** Three vertical bands: white, #b0412e, #2b3a55. */
export function threeAreasImage(w: number, h: number): ImageData {
  return makeImage(w, h, (x) => {
    const t = x / w;
    if (t < 1 / 3) return [255, 255, 255, 255];
    if (t < 2 / 3) return [176, 65, 46, 255];
    return [43, 58, 85, 255];
  });
}

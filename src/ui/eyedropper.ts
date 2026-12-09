import { rgbToHex } from '../model/color';

/**
 * Average color of the square of side 2 * radius + 1 around (x, y), clipped to the image.
 * A point outside the image samples the nearest edge.
 */
export function averageColor(img: ImageData, x: number, y: number, radius = 2): string {
  const { width, height, data } = img;
  const cx = Math.min(width - 1, Math.max(0, Math.round(x)));
  const cy = Math.min(height - 1, Math.max(0, Math.round(y)));
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let yy = Math.max(0, cy - radius); yy <= Math.min(height - 1, cy + radius); yy++) {
    for (let xx = Math.max(0, cx - radius); xx <= Math.min(width - 1, cx + radius); xx++) {
      const p = (yy * width + xx) * 4;
      r += data[p];
      g += data[p + 1];
      b += data[p + 2];
      n++;
    }
  }
  return rgbToHex([r / n, g / n, b / n]);
}

import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const RESULT_TIMEOUT = 60_000;

test('app loads', async ({ page }) => {
  await page.goto('/lino-sketch-drawer/');
  await expect(page.getByRole('heading', { name: 'Lino Sketch Drawer' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open photo' })).toBeVisible();
});

test('image engine loads OpenCV in the worker', async ({ page }) => {
  test.setTimeout(90_000);
  const logs: string[] = [];
  page.on('console', (m) => logs.push(m.text()));
  page.on('pageerror', (e) => logs.push(`pageerror: ${e.message}`));
  await page.goto('/lino-sketch-drawer/');
  try {
    await expect(page.getByText('Engine ready')).toBeVisible({ timeout: 60_000 });
  } catch (e) {
    console.log(logs.join('\n'), await page.locator('p').allTextContents());
    throw e;
  }
});

/** A 400x300 PNG drawn in the page: gray gradient, a warm band and a dark circle. */
async function testPng(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 300;
    const ctx = c.getContext('2d') as CanvasRenderingContext2D;
    const g = ctx.createLinearGradient(0, 0, 400, 0);
    g.addColorStop(0, '#f4f0e8');
    g.addColorStop(1, '#6a7f9a');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 400, 300);
    ctx.fillStyle = '#d9a441';
    ctx.fillRect(0, 210, 400, 50);
    ctx.fillStyle = '#1a1a1a';
    ctx.beginPath();
    ctx.arc(150, 130, 70, 0, Math.PI * 2);
    ctx.fill();
    return c.toDataURL('image/png').split(',')[1];
  });
  return Buffer.from(b64, 'base64');
}

/**
 * Share of canvas pixels inside the test circle (a box well within it, located through the
 * preview's sheet rectangle, which excludes the registration mark margin) that are dark
 * (near black) or inked (anything but white paper).
 */
async function circleInk(page: Page, kind: 'dark' | 'inked'): Promise<number> {
  return page.evaluate((kind) => {
    const c = document.querySelector('canvas') as HTMLCanvasElement;
    const [x, y, w, h] = (c.dataset.sheet ?? '').split(' ').map(Number);
    if (!(w > 0 && h > 0)) return 0;
    const k = c.width / c.clientWidth;
    // Circle: center (150, 130), radius 70 in the 400x300 image; sample +-40 px around the center.
    const x0 = Math.round((x + (w * 110) / 400) * k);
    const y0 = Math.round((y + (h * 90) / 300) * k);
    const x1 = Math.round((x + (w * 190) / 400) * k);
    const y1 = Math.round((y + (h * 170) / 300) * k);
    const d = (c.getContext('2d') as CanvasRenderingContext2D).getImageData(x0, y0, x1 - x0, y1 - y0).data;
    let hit = 0;
    for (let i = 0; i < d.length; i += 4) {
      const sum = d[i] + d[i + 1] + d[i + 2];
      if (kind === 'dark' ? sum < 120 : sum < 700) hit++;
    }
    return hit / (d.length / 4);
  }, kind);
}

async function download(page: Page, name: string): Promise<Buffer> {
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()]);
  return readFile(await dl.path());
}

test('turns a photo into B/W and color downloads', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/lino-sketch-drawer/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();

  await page.locator('input[type="file"]').setInputFiles({
    name: 'test.png',
    mimeType: 'image/png',
    buffer: await testPng(page),
  });

  // First result: downloads unlock and the circle's area of the sketch is inked solid black.
  await expect(page.getByRole('button', { name: 'Download SVG' })).toBeEnabled({ timeout: RESULT_TIMEOUT });
  await expect(page.getByRole('img', { name: /^Sketch, 4 shades/ })).toBeVisible();
  await expect.poll(() => circleInk(page, 'dark'), { timeout: 10_000 }).toBeGreaterThan(0.9);

  // Three shades: the result with two thresholds is in once two threshold sliders show.
  const shades = page.getByLabel('Shades', { exact: true });
  await shades.fill('3');
  await shades.press('Enter');
  // Right after the change the old result must not be downloadable.
  await expect(page.getByRole('button', { name: 'Download SVG' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Download PDF' })).toBeDisabled();
  await expect(page.getByRole('slider', { name: /^Threshold/ })).toHaveCount(2, { timeout: RESULT_TIMEOUT });
  await expect(page.getByRole('img', { name: /^Sketch, 3 shades/ })).toBeVisible({ timeout: RESULT_TIMEOUT });
  const svg = (await download(page, 'Download SVG')).toString('utf8');
  expect(svg).toContain('viewBox');

  await page.getByRole('radio', { name: 'Color', exact: true }).check();
  const colors = page.getByLabel('Colors', { exact: true });
  await colors.fill('2');
  await colors.press('Enter');
  await expect(page.getByRole('img', { name: /^Sketch, 2 colors/ })).toBeVisible({ timeout: RESULT_TIMEOUT });
  // The ink layers are drawn, not just the registration marks outside the image.
  await expect.poll(() => circleInk(page, 'inked'), { timeout: 10_000 }).toBeGreaterThan(0.9);
  const pdf = await download(page, 'Download PDF');
  expect(pdf.subarray(0, 4).toString('latin1')).toBe('%PDF');
});

test('drops a photo on the preview and picks a color from the original view', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/lino-sketch-drawer/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.getByText('Engine ready')).toBeVisible({ timeout: RESULT_TIMEOUT });

  const b64 = (await testPng(page)).toString('base64');
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'dropped.png', { type: 'image/png' }));
    const stage = document.querySelector('.stage') as HTMLElement;
    stage.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }));
    stage.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, b64);
  await expect(page.getByText('dropped.png, 400 x 300 px')).toBeVisible();
  await expect(page.getByRole('img', { name: /^Sketch, 4 shades/ })).toBeVisible({ timeout: RESULT_TIMEOUT });

  // The eyedropper shows the photo while it waits for a click, then returns to the sketch.
  await page.getByRole('radio', { name: 'Color', exact: true }).check();
  await expect(page.getByRole('img', { name: /^Sketch, 3 colors/ })).toBeVisible({ timeout: RESULT_TIMEOUT });
  await page.getByRole('button', { name: 'Take color 1 from photo' }).click();
  await expect(page.getByRole('img', { name: /^Photo, / })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('img', { name: /^Sketch, 3 colors/ })).toBeVisible();
});

test('reports an image engine that cannot load', async ({ page }) => {
  await page.context().route('**/assets/opencv-*.js', (route) => route.fulfill({ status: 404, body: '' }));
  await page.goto('/lino-sketch-drawer/');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('The image engine could not load.', { timeout: RESULT_TIMEOUT });
  await expect(alert).toContainText('Reload the page to try again.');
  await expect(page.getByRole('status').filter({ hasText: 'Image engine failed to load' })).toBeVisible();

  // A photo opened afterwards does not leave the app waiting for a drawing.
  await page.locator('input[type="file"]').setInputFiles({
    name: 'test.png',
    mimeType: 'image/png',
    buffer: await testPng(page),
  });
  await expect(page.getByText('test.png, 400 x 300 px')).toBeVisible();
  await expect(page.getByText('Drawing...')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download SVG' })).toBeDisabled();
});

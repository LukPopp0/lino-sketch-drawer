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

  // First result: downloads unlock and the canvas shows ink.
  await expect(page.getByRole('button', { name: 'Download SVG' })).toBeEnabled({ timeout: RESULT_TIMEOUT });
  await expect(page.getByRole('img', { name: /^Sketch, 4 shades/ })).toBeVisible();
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const c = document.querySelector('canvas') as HTMLCanvasElement;
          const d = (c.getContext('2d') as CanvasRenderingContext2D).getImageData(0, 0, c.width, c.height).data;
          let dark = 0;
          for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 200 && d[i] + d[i + 1] + d[i + 2] < 120) dark++;
          return dark;
        }),
      { timeout: 10_000 },
    )
    .toBeGreaterThan(0);

  // Three shades: the result with two thresholds is in once two threshold sliders show.
  const shades = page.getByLabel('Shades', { exact: true });
  await shades.fill('3');
  await shades.press('Enter');
  await expect(page.getByRole('slider', { name: /^Threshold/ })).toHaveCount(2, { timeout: RESULT_TIMEOUT });
  await expect(page.getByRole('img', { name: /^Sketch, 3 shades/ })).toBeVisible({ timeout: RESULT_TIMEOUT });
  const svg = (await download(page, 'Download SVG')).toString('utf8');
  expect(svg).toContain('viewBox');

  await page.getByRole('radio', { name: 'Color', exact: true }).check();
  const colors = page.getByLabel('Colors', { exact: true });
  await colors.fill('2');
  await colors.press('Enter');
  await expect(page.getByRole('img', { name: /^Sketch, 2 colors/ })).toBeVisible({ timeout: RESULT_TIMEOUT });
  const pdf = await download(page, 'Download PDF');
  expect(pdf.subarray(0, 4).toString('latin1')).toBe('%PDF');
});

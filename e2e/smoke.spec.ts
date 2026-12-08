import { test, expect } from '@playwright/test';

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

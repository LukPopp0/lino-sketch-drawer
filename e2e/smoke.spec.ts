import { test, expect } from '@playwright/test';

test('app loads', async ({ page }) => {
  await page.goto('/lino-sketch-drawer/');
  await expect(page.getByRole('heading', { name: 'Lino Sketch Drawer' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open photo' })).toBeVisible();
});

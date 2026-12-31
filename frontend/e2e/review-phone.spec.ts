import { expect, test } from '@playwright/test';
import { startSession } from './helpers';

// On a phone the Flag and Approve bar is docked at the bottom. The "Open original bill" button must still be on screen,
// above the bar, without scrolling. And the progress bar runs the full width of the content.
const PHONES = [
  { width: 390, height: 844 },
  { width: 360, height: 740 },
];

for (const viewport of PHONES) {
  for (const scheme of ['light', 'dark'] as const) {
    test.describe(`review on a phone, ${viewport.width}x${viewport.height}, ${scheme}`, () => {
      test.use({ viewport, colorScheme: scheme });

      test('the Open original bill button is visible above the bar without scrolling', async ({ page }) => {
        await startSession(page, 'Heron', 'FIRE1');
        await page.evaluate(() => document.fonts.ready);
        const button = page.getByRole('button', { name: 'Open original bill' });
        await expect(button).toBeVisible();
        const box = (await button.boundingBox())!;
        const bar = (await page.locator('.decide').boundingBox())!;
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(bar.y); // not under the bar
        expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
        // The Flag and Approve buttons are still there.
        await expect(page.getByRole('button', { name: 'Approve' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Flag a problem' })).toBeVisible();
      });

      test('the progress bar reaches the right edge of the content', async ({ page }) => {
        await startSession(page, 'Heron', 'FIRE1');
        const bar = (await page.getByRole('progressbar').boundingBox())!;
        const head = (await page.locator('.review__head').boundingBox())!;
        const card = (await page.locator('.summary').boundingBox())!;
        expect(Math.abs(bar.x - head.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(bar.x + bar.width - (head.x + head.width))).toBeLessThanOrEqual(1);
        // Same left and right edges as the cards below it.
        expect(Math.abs(bar.x - card.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(bar.x + bar.width - (card.x + card.width))).toBeLessThanOrEqual(1);
      });
    });
  }
}

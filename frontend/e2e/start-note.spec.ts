import { expect, test } from '@playwright/test';

// The team-code privacy note on the start form, at the smallest supported width, in light and dark.
const NOTE = 'Anyone with this code can see your nickname and which errors you caught.';

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`start form note, 360 px, ${scheme}`, () => {
    test.use({ viewport: { width: 360, height: 740 }, colorScheme: scheme });

    test('the note is visible, fully inside the screen, readable and read out with the field', async ({ page }) => {
      await page.goto('/start');
      await page.evaluate(() => document.fonts.ready);

      const note = page.getByText(NOTE);
      await expect(note).toBeVisible();
      await expect(page.getByLabel(/Team code/)).toHaveAccessibleDescription(new RegExp(NOTE));

      const box = await note.boundingBox();
      const field = await page.getByLabel(/Team code/).boundingBox();
      expect(box).not.toBeNull();
      expect(field).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(360);
      expect(box!.y).toBeGreaterThan(field!.y + field!.height); // below the field

      // Not cut off: the paragraph is as tall as its text, and the page does not scroll sideways.
      const fit = await note.evaluate((el) => ({
        clipped: el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1,
        pageScroll: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      }));
      expect(fit.clipped, 'the note is cut off').toBe(false);
      expect(fit.pageScroll, 'the page scrolls sideways').toBe(false);

      // Contrast against its own background, at least 4.5:1 (WCAG AA for 14 px text).
      const ratio = await note.evaluate((el) => {
        const lum = (rgb: string) => {
          const [r, g, b] = (rgb.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).map((v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        };
        let bg = el as HTMLElement | null;
        let back = 'rgba(0, 0, 0, 0)';
        while (bg) {
          back = getComputedStyle(bg).backgroundColor;
          if (!/rgba\(.*, 0\)|transparent/.test(back)) break;
          bg = bg.parentElement;
        }
        const a = lum(getComputedStyle(el).color);
        const b = lum(back);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      });
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });
  });
}

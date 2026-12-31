import { expect, test, type Page } from '@playwright/test';
import { fiftyPercentMove, playRound, startSession } from './helpers';

// The smallest supported width. Nothing may scroll sideways or be cut off.
test.use({ viewport: { width: 360, height: 740 } });

async function fits(page: Page, where: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const wide = await page.evaluate(() => {
    const doc = document.documentElement;
    const offenders = [...document.querySelectorAll<HTMLElement>('body *')]
      .filter((el) => el.getBoundingClientRect().right > doc.clientWidth + 1 && getComputedStyle(el).position !== 'fixed')
      .filter((el) => !el.closest('.sr-only, .ghost, .timeline, [hidden]'))
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${el.className}`);
    return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth, offenders };
  });
  expect(wide.scrollWidth, `${where}: page is wider than the screen (${wide.offenders.join(', ')})`).toBeLessThanOrEqual(wide.clientWidth);
  expect(wide.offenders, `${where}: elements stick out past the right edge`).toEqual([]);
}

test('no screen scrolls sideways at 360 px', async ({ page, context }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.getByRole('button', { name: 'Start' }).click();
  await fits(page, 'home (running)');
  await page.getByRole('button', { name: 'Approve' }).click();
  await page.getByTestId('challenge-result').waitFor();
  await page.waitForTimeout(1500);
  await fits(page, 'home (answered)');

  await startSession(page, 'Narrow', 'NARROW1');
  await page.getByRole('button', { name: 'Open original bill' }).click();
  await page.getByRole('button', { name: 'Amounts' }).click();
  await fits(page, 'review (bill open)');
  await page.getByRole('button', { name: 'Flag a problem' }).click();
  await fits(page, 'review (flagging)');
  await page.keyboard.press('Escape');
  await playRound(page, 10, fiftyPercentMove);

  await page.getByTestId('metric-catch').waitFor();
  await fits(page, 'results');
  await page.getByRole('link', { name: 'Watch replay of claim SAMPLE-1046' }).click();
  await page.getByTestId('replay-stage').waitFor();
  await fits(page, 'replay');

  await page.getByRole('link', { name: /Back to results/ }).click();
  await page.getByRole('button', { name: 'Play Round 2' }).click();
  await playRound(page, 5, () => ({ kind: 'approve' }));
  await page.getByTestId('round2-reveal').waitFor();
  await page.waitForTimeout(1500);
  await fits(page, 'round 2 results');

  const other = await context.newPage();
  await other.setViewportSize({ width: 360, height: 740 });
  await startSession(other, 'Narrow2', 'NARROW1');
  await playRound(other, 10, () => ({ kind: 'approve' }));
  await page.goto('/team/NARROW1');
  await page.getByTestId('pair-shields').waitFor();
  await page.waitForTimeout(1800);
  await fits(page, 'team pairing');
  await page.goto('/nope');
  await fits(page, '404');
});

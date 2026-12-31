import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { fiftyPercentMove, playRound, startSession } from './helpers';

/** Presses Tab until `selector` has focus (keyboard only, no mouse or programmatic focus). */
async function tabTo(page: Page, selector: string, text = '', max = 60) {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab');
    const hit = await page.evaluate(
      ([sel, txt]) => !!document.activeElement?.matches(sel as string) && (document.activeElement.textContent ?? '').includes(txt as string),
      [selector, text],
    );
    if (hit) return;
  }
  throw new Error(`Never reached ${selector} ${text} with Tab`);
}

async function focusedLabel(page: Page) {
  return page.evaluate(() => (document.activeElement?.textContent ?? '').replace(/\s+/g, ' ').trim());
}

async function axe(page: Page, where: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1600); // let entrance animations finish before measuring contrast
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const summary = results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`);
  expect(summary, `axe violations on ${where}`).toEqual([]);
}

test.describe('keyboard only', () => {
  test('the homepage challenge can be done with the keyboard', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Start' }).waitFor();
    // First Tab lands on the skip link.
    await page.keyboard.press('Tab');
    expect(await focusedLabel(page)).toBe('Skip to main content');
    await tabTo(page, 'button', 'Start');
    expect(await focusedLabel(page)).toBe('Start');
    await page.keyboard.press('Enter');
    await tabTo(page, 'button', 'Flag a problem');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('challenge-result')).toContainText('Caught.');
    // The result is announced and focus moved to it.
    await expect(page.getByTestId('challenge-result')).toBeFocused();
  });

  test('the review screen has a sensible focus order and a visible focus ring', async ({ page }) => {
    await startSession(page, 'Keys', 'KEYS1');
    // After a new claim the heading has focus; Tab continues from there.
    await expect(page.getByRole('heading', { name: /Claim 1 of/ })).toBeFocused();
    await page.keyboard.press('Tab');
    expect(await focusedLabel(page)).toBe('Open original bill');
    // A focus ring is drawn.
    const ring = await page.evaluate(() => {
      const s = getComputedStyle(document.activeElement as Element);
      return { style: s.outlineStyle, width: parseFloat(s.outlineWidth) };
    });
    expect(ring.style).not.toBe('none');
    expect(ring.width).toBeGreaterThanOrEqual(3);

    await page.keyboard.press('Enter');
    const order: string[] = [await focusedLabel(page)];
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab');
      order.push(await focusedLabel(page));
    }
    expect(order.map((t) => t.replace(/[+−]/g, '').trim())).toEqual([
      'Close original bill',
      'Patient',
      'Dates',
      'Amounts',
      'Exclusions',
      'Flag a problem',
      'Approve',
    ]);
  });

  test('flagging a field works with the keyboard, and Escape cancels', async ({ page }) => {
    await startSession(page, 'Keys', 'KEYS1');
    await tabTo(page, 'button', 'Flag a problem');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('flag-picker')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('flag-picker')).toHaveCount(0);

    await tabTo(page, 'button', 'Flag a problem');
    await page.keyboard.press('Enter');
    await tabTo(page, 'input[type=radio]');
    await page.keyboard.press('ArrowDown'); // radios are a real group: arrows move and select
    await tabTo(page, 'button', 'Confirm flag');
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Claim 2 of 10' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Claim 2 of 10' })).toBeFocused();
  });
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('shows finished states straight away', async ({ page, context }) => {
    // Homepage: the swapped digits are plain text, not animated pieces.
    await page.goto('/');
    await page.getByRole('button', { name: 'Start' }).click();
    await page.getByRole('button', { name: 'Approve' }).click();
    await page.getByTestId('challenge-result').waitFor();
    await expect(page.locator('.amount__digit')).toHaveCount(0);

    // Round 1, replay and Round 2 reveal.
    await startSession(page, 'Calm', 'CALM1');
    await playRound(page, 10, fiftyPercentMove);
    await page.getByRole('link', { name: 'Watch replay of claim SAMPLE-1046' }).click();
    await page.getByTestId('replay-stage').waitFor();
    await expect(page.getByRole('slider', { name: 'Replay position' })).not.toHaveValue('0');
    await expect(page.locator('.chip--on')).toHaveText('Approve');

    await page.getByRole('link', { name: /Back to results/ }).click();
    await page.getByRole('button', { name: 'Play Round 2' }).click();
    await playRound(page, 5, () => ({ kind: 'approve' }));
    await expect(page.getByTestId('round2-reveal')).toHaveAttribute('data-facing', 'front');

    // Pairing: each person's shield and the combined one are all there at once, with nothing to wait for.
    const other = await context.newPage();
    await startSession(other, 'Calm2', 'CALM1');
    await playRound(other, 10, () => ({ kind: 'approve' }));
    await page.goto('/team/CALM1');
    await expect(page.getByTestId('pair-shields')).toHaveAttribute('data-joined', 'true');
    await expect(page.locator('.pair__half')).toHaveCount(2);
    await expect(page.locator('.pair__whole')).toHaveCSS('opacity', '1');
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`axe scan, ${scheme} mode`, () => {
    test.use({ colorScheme: scheme });

    test('every screen has no WCAG A/AA violations', async ({ page }) => {
      test.setTimeout(180_000);
      await page.goto('/');
      await page.getByRole('button', { name: 'Start' }).waitFor();
      await axe(page, `home (ready), ${scheme}`);
      await page.getByRole('button', { name: 'Start' }).click();
      await axe(page, `home (running), ${scheme}`);
      await page.getByRole('button', { name: 'Approve' }).click();
      await page.getByTestId('challenge-result').waitFor();
      await axe(page, `home (answered), ${scheme}`);

      await page.goto('/start');
      await axe(page, `start, ${scheme}`);
      await page.getByRole('button', { name: 'Start Round 1' }).click(); // shows the validation error
      await axe(page, `start with error, ${scheme}`);

      await startSession(page, 'Axe', 'AXE01');
      await axe(page, `review, ${scheme}`);
      await page.getByRole('button', { name: 'Open original bill' }).click();
      await page.getByRole('button', { name: 'Amounts' }).click();
      await page.getByRole('button', { name: 'Flag a problem' }).click();
      await axe(page, `review (bill open, flagging), ${scheme}`);
      await page.keyboard.press('Escape');
      await playRound(page, 10, fiftyPercentMove);

      await page.getByTestId('metric-catch').waitFor();
      await axe(page, `results, ${scheme}`);
      await page.getByRole('link', { name: 'Watch replay of claim SAMPLE-1046' }).click();
      await page.getByTestId('replay-stage').waitFor();
      await axe(page, `replay, ${scheme}`);

      await page.getByRole('link', { name: /Back to results/ }).click();
      await page.getByRole('button', { name: 'Play Round 2' }).click();
      await playRound(page, 5, () => ({ kind: 'approve' }));
      await page.getByTestId('round2-reveal').waitFor();
      await axe(page, `round 2 reveal, ${scheme}`);

      await page.goto('/team/AXE01');
      await page.getByTestId('waiting').waitFor();
      await axe(page, `team (waiting), ${scheme}`);

      // A second reviewer who catches nothing leaves two error types uncovered: the red gap state.
      const mate = await page.context().newPage();
      await startSession(mate, 'Mate', 'AXE01');
      await playRound(mate, 10, () => ({ kind: 'approve' }));
      await page.reload();
      await page.getByTestId('pair-shields').waitFor();
      await expect(page.getByTestId('team-gap')).toHaveAttribute('data-tone', 'gap');
      await axe(page, `team (uncovered gap), ${scheme}`);

      await page.goto('/nowhere');
      await axe(page, `404, ${scheme}`);
    });
  });
}

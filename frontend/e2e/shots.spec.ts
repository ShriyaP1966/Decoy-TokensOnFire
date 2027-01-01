import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { fiftyPercentMove, perfectMove, playRound, startSession, teammateMove } from './helpers';

// Screenshots of every screen at 1280 and 390 px wide, in light and dark.
// Run with: npm run test:e2e:shots   (writes to ../docs/screenshots, or to SHOTS_DIR)
// SHOTS_DIR (a folder path ending in a slash) writes them somewhere else, for example to compare before and after a change.
const OUT = process.env.SHOTS_DIR ?? fileURLToPath(new URL('../../docs/screenshots/', import.meta.url));
const SIZES = [
  { name: '1280', width: 1280, height: 900 },
  { name: '390', width: 390, height: 844 },
];
const SCHEMES = ['light', 'dark'] as const;

// The screens that get an extra stability check: a second screenshot is taken half a second later and must be
// identical, which proves nothing was still moving. (None of these pictures are committed. The README pictures
// are taken from the live site.)
const STABLE_CHECKED = new Set(['01-home-ready', '06-review-bill-open', '08-results-round1', '09-replay', '10-round2-reveal', '16-team-gap']);

/** Waits until nothing is moving: fonts loaded, every finite animation finished, the results count-up done. */
async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(
    () => {
      const running = document
        .getAnimations()
        .filter((a) => a.playState === 'running' && a.effect !== null && a.effect.getComputedTiming().iterations !== Infinity);
      const counting = document.querySelectorAll('.metric__big [aria-hidden="true"]').length;
      return running.length === 0 && counting === 0;
    },
    undefined,
    { timeout: 10_000 },
  );
}

// The "Example" previews on the homepage loop forever, so they are never "finished". While a picture is taken,
// animations are switched off with a style, which shows them in their resting state, the same every time.
const NO_MOTION = '*, *::before, *::after { animation: none !important; transition: none !important; }';

async function shot(page: Page, file: string, tag: string) {
  await settle(page);
  const style = await page.addStyleTag({ content: NO_MOTION });
  try {
    await page.waitForTimeout(100);
    const first = await page.screenshot({ path: `${OUT}${file}-${tag}.png`, fullPage: true });
    if (STABLE_CHECKED.has(file)) {
      await page.waitForTimeout(500);
      const second = await page.screenshot({ fullPage: true });
      expect(second.equals(first), `${file}-${tag}: the page was still changing when the screenshot was taken`).toBe(true);
    }
  } finally {
    await style.evaluate((el) => el.parentNode?.removeChild(el));
  }
}

for (const size of SIZES) {
  for (const scheme of SCHEMES) {
    test(`screenshots ${size.name} ${scheme}`, async ({ browser }) => {
      test.setTimeout(240_000);
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height }, colorScheme: scheme });
      const page = await context.newPage();
      const tag = `${size.name}-${scheme}`;

      // Homepage
      await page.goto('/');
      await page.getByRole('button', { name: 'Start' }).waitFor();
      await shot(page, '01-home-ready', tag);
      await page.getByRole('button', { name: 'Start' }).click();
      await page.waitForTimeout(2000);
      await shot(page, '02-home-running', tag);
      await page.getByRole('button', { name: 'Approve' }).click();
      await page.getByTestId('challenge-result').waitFor();
      await page.waitForTimeout(1800);
      await shot(page, '03-home-answered', tag);

      // Start form
      await page.goto('/start');
      await page.getByLabel('Nickname').fill('Heron');
      await page.getByLabel(/Team code/).fill('FIRE1');
      await shot(page, '04-start', tag);

      // Review
      await page.getByRole('button', { name: 'Start Round 1' }).click();
      await page.getByRole('heading', { name: /Claim 1 of/ }).waitFor();
      await shot(page, '05-review-closed', tag);
      await page.getByRole('button', { name: 'Open original bill' }).click();
      await page.getByRole('button', { name: 'Amounts' }).click();
      await shot(page, '06-review-bill-open', tag);
      await page.getByRole('button', { name: 'Flag a problem' }).click();
      await shot(page, '07-review-flag', tag);
      await page.keyboard.press('Escape');
      await playRound(page, 10, fiftyPercentMove);

      // Results and replay
      await page.getByTestId('metric-catch').waitFor();
      await shot(page, '08-results-round1', tag);
      await page.getByRole('link', { name: 'Watch replay of claim SAMPLE-1046' }).click();
      await page.getByTestId('replay-stage').waitFor();
      await page.getByRole('slider', { name: 'Replay position' }).press('End');
      await shot(page, '09-replay', tag);

      // Round 2 and the reveal
      await page.getByRole('link', { name: /Back to results/ }).click();
      await page.getByRole('button', { name: 'Play Round 2' }).click();
      await playRound(page, 5, () => ({ kind: 'approve' }));
      await page.getByTestId('round2-reveal').waitFor();
      await page.waitForTimeout(1500);
      await shot(page, '10-round2-reveal', tag);

      // Team pairing: first only one reviewer, then a pair
      await page.goto('/team/FIRE1');
      await page.getByTestId('waiting').waitFor();
      await shot(page, '11-team-waiting', tag);
      const teal = await context.newPage();
      await startSession(teal, 'Teal', 'FIRE1');
      await playRound(teal, 10, teammateMove);
      await teal.getByTestId('metric-catch').waitFor();
      await page.reload();
      await page.getByTestId('pair-shields').waitFor();
      await page.waitForTimeout(300);
      await shot(page, '12-team-pairing-sliding', tag);
      await page.waitForTimeout(1800);
      await shot(page, '13-team-pairing-joined', tag);

      // A perfect score
      const ace = await context.newPage();
      await startSession(ace, 'Ace', 'ACE01');
      await playRound(ace, 10, perfectMove);
      await ace.getByTestId('finding').waitFor();
      await shot(ace, '15-results-perfect', tag);

      // A team with two types nobody caught
      const gapA = await context.newPage();
      await startSession(gapA, 'Mate', 'GAP01');
      await playRound(gapA, 10, () => ({ kind: 'approve' }));
      const gapB = await context.newPage();
      await startSession(gapB, 'Heron', 'GAP01');
      await playRound(gapB, 10, fiftyPercentMove);
      await gapB.goto('/team/GAP01');
      await gapB.getByTestId('pair-shields').waitFor();
      await gapB.waitForTimeout(2000);
      await shot(gapB, '16-team-gap', tag);

      // Not found
      await page.goto('/no/such/page');
      await shot(page, '14-not-found', tag);
      await context.close();
    });
  }
}

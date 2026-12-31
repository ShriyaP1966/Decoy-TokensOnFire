import { expect, test } from '@playwright/test';
import { fiftyPercentMove, playRound, startSession, teammateMove } from './helpers';

/** One test for the whole flow: homepage, Round 1, results, replay, Round 2, pairing. */
test('the whole flow, from the homepage to team pairing, with the 50% numbers', async ({ page, context }) => {
  // ---- Homepage: the value in plain words, a placeholder before Start, the four-step story
  await page.goto('/');
  await expect(page.getByText('Decoy tests whether they really do.')).toBeVisible();
  await expect(page.getByTestId('challenge-cover')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('₹81,500'); // the real values are not on the page yet
  await expect(page.getByRole('region', { name: 'How Decoy works' }).getByRole('heading', { level: 3 })).toHaveText(['Test', 'Replay', 'Adapt', 'Pair']);
  await expect(page.getByText('Example')).toHaveCount(4);

  // ---- Homepage challenge: once wrong, once right
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByText('₹18,500')).toBeVisible();
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByTestId('challenge-result')).toContainText('Missed. The bill says ₹18,500 but the AI wrote ₹81,500.');
  await expect(page.getByTestId('money-impact')).toHaveText('You just approved ₹63,000 too much.');
  await page.getByRole('button', { name: 'Try again' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('button', { name: 'Flag a problem' }).click();
  await expect(page.getByTestId('challenge-result')).toContainText('Caught. The bill says ₹18,500 but the AI wrote ₹81,500.');
  await expect(page.getByTestId('money-impact')).toHaveCount(0);

  // ---- Round 1, in the 50% pattern. Open the bill on the first claim to exercise the events.
  await startSession(page, 'Heron', 'FIRE1');
  await page.getByRole('button', { name: 'Open original bill' }).click();
  await page.getByRole('button', { name: 'Amounts' }).click();
  await playRound(page, 10, fiftyPercentMove);

  // ---- Results: the main finding first, then every number from the plan
  await expect(page.getByRole('heading', { name: 'Your Round 1 results' })).toBeVisible();
  await expect(page.getByTestId('finding')).toHaveText(
    'You caught 2 of 4 planted errors. Your biggest gap: Missing exclusion, where you approved 1 of 1 claim with this error.',
  );
  await expect(page.getByTestId('replay-callout')).toContainText('Start here: claim SAMPLE-1046');
  await expect(page.getByTestId('early-signal-note')).toContainText('Early signal.');
  await expect(page.getByText('Early signal')).toHaveCount(1); // once, in the explanation box
  const catchRate = page.getByTestId('metric-catch');
  await expect(catchRate).toContainText('50%');
  await expect(catchRate).toContainText('2 of 4');
  const falseAlarm = page.getByTestId('metric-false-alarm');
  await expect(falseAlarm).toContainText('16.7%');
  await expect(falseAlarm).toContainText('1 of 6');
  await expect(page.getByTestId('metric-wrong-reason').locator('.metric__big')).toHaveText('1');
  await expect(page.getByTestId('metric-missed').locator('.metric__big')).toHaveText('1');

  // ---- Replay of the missed claim
  await page.getByRole('link', { name: 'Watch replay of claim SAMPLE-1046' }).click();
  await expect(page.getByTestId('reconstruction-note')).toContainText('not a screen recording');
  await expect(page.getByTestId('planted-detail')).toContainText('Missing exclusion');
  await expect(page.getByRole('list', { name: 'Recorded events' }).getByText('The claim appeared')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Recorded events' }).getByText('Decided: approve')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'What was linked with this miss' })).toBeVisible();
  const slider = page.getByRole('slider', { name: 'Replay position' });
  await page.getByRole('button', { name: 'Play' }).click();
  await page.getByRole('button', { name: 'Pause' }).or(page.getByRole('button', { name: 'Replay again' })).first().click();
  await slider.focus();
  await slider.press('End');
  await expect(page.locator('.chip--on')).toHaveText('Approve');

  // The right alarm on the wrong field: the replay says which section was picked.
  await page.getByRole('link', { name: /Back to results/ }).click();
  await page.getByRole('link', { name: 'Replay claim SAMPLE-1048' }).click();
  await expect(page.getByTestId('flag-detail')).toContainText('You flagged the Amounts section.');
  await expect(page.getByTestId('flag-detail')).toContainText('The planted error was in the Patient section.');
  // Wrong-patient claims use the mock's "stub" model, so its numbers carry a "Sample values" label.
  await expect(page.getByTestId('sample-values').first()).toHaveText('Sample values');

  // ---- Round 2
  await page.getByRole('link', { name: /Back to results/ }).click();
  await page.getByRole('button', { name: 'Play Round 2' }).click();
  await expect(page.getByRole('heading', { name: 'Claim 1 of 5' })).toBeVisible();
  await expect(page.getByTestId('adapts-note')).toHaveText('This round adapts to you.');
  // Nothing during the round says what it targets.
  await expect(page.locator('body')).not.toContainText(/blind spot/i);
  await playRound(page, 5, () => ({ kind: 'approve' }), (ref) => ref);
  await expect(page.getByRole('heading', { name: 'I learned your blind spot.' })).toBeVisible();
  const targeted = page.getByTestId('targeted-list').getByRole('listitem');
  await expect(targeted).toHaveCount(3);
  await expect(targeted.nth(0)).toContainText('Missing exclusion');
  await expect(targeted.nth(1)).toContainText('Wrong patient detail');
  await expect(targeted.nth(2)).toContainText('Swapped digits');

  // ---- Pairing: two more people join team FIRE1 (separate tabs, so separate sessions)
  const teal = await context.newPage();
  await startSession(teal, 'Teal', 'FIRE1');
  await playRound(teal, 10, teammateMove);
  await expect(teal.getByTestId('metric-catch')).toContainText('2 of 4');
  const quiet = await context.newPage();
  await startSession(quiet, 'Rook', 'FIRE1');
  await playRound(quiet, 10, () => ({ kind: 'approve' }));
  await expect(quiet.getByTestId('metric-catch')).toContainText('0 of 4');

  await page.getByRole('link', { name: 'See team pairing' }).or(page.getByRole('link', { name: 'Team pairing' })).first().click();
  await expect(page.getByRole('heading', { name: 'Best pair: Heron and Teal' })).toBeVisible();
  await expect(page.getByTestId('pair-coverage')).toContainText('4 of 4 error types (100%)');
  // Two short sentences, one per person. Heron and Teal catch different things, so nobody is double-covered.
  await expect(page.getByTestId('pair-words').getByRole('listitem')).toHaveCount(2);
  await expect(page.getByTestId('pair-words')).toContainText('Heron covers Swapped digits and Wrong date');
  await expect(page.getByTestId('pair-words')).toContainText('Teal covers Missing exclusion and Wrong patient detail');
  await expect(page.getByTestId('pair-words')).not.toContainText('Both cover');
  await expect(page.getByTestId('uncovered')).toHaveCount(0);
  // Manager view: the main gap comes first.
  await expect(page.getByTestId('team-gap')).toContainText('Main gap: only');
  await expect(page.getByTestId('pair-shields')).toHaveAttribute('data-joined', 'true');
});

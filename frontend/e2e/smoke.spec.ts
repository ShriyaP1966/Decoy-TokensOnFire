import { expect, test } from '@playwright/test';

test('the mock API runs in the browser and the homepage challenge works', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('sample-label')).toHaveText('Sample data');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByText('₹18,500')).toBeVisible();
  await page.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByTestId('challenge-result')).toContainText('Missed. The bill says ₹18,500 but the AI wrote ₹81,500.');
});

test('a reviewer can start a session and see the first claim', async ({ page }) => {
  await page.goto('/start');
  await page.getByLabel('Nickname').fill('Heron');
  await page.getByRole('button', { name: 'Start Round 1' }).click();
  await expect(page.getByRole('heading', { name: /Claim 1 of 10/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open original bill' })).toBeVisible();
  // A refresh keeps the same claim.
  const before = await page.getByTestId('review-screen').innerText();
  await page.reload();
  await expect(page.getByRole('heading', { name: /Claim 1 of 10/ })).toBeVisible();
  expect(await page.getByTestId('review-screen').innerText()).toBe(before);
});

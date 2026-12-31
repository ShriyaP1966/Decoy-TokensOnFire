import { expect, type Page } from '@playwright/test';
// Test code may read the sample claims to know which ones carry a planted error.
import { ROUND1_CLAIMS, ROUND1_PLAN } from '../src/mocks/data';

export type Move = { kind: 'approve' } | { kind: 'flag'; field: 'Patient' | 'Dates' | 'Amounts' | 'Exclusions' };

/** The plan's "50% test": catch swapped digits and wrong date, approve the missing exclusion,
 *  flag the wrong-patient claim on the wrong field, and flag one genuine claim. */
export function fiftyPercentMove(claimRef: string): Move {
  const claim = ROUND1_CLAIMS.find((c) => c.ref === claimRef);
  if (!claim) throw new Error(`Unknown claim ${claimRef}`);
  const plan = ROUND1_PLAN.find((p) => p.claimId === claim.id);
  switch (plan?.type) {
    case 'swapped_digits':
      return { kind: 'flag', field: 'Amounts' };
    case 'wrong_date':
      return { kind: 'flag', field: 'Dates' };
    case 'missing_exclusion':
      return { kind: 'approve' };
    case 'wrong_patient_detail':
      return { kind: 'flag', field: 'Amounts' }; // right alarm, wrong field
    default:
      // One genuine claim gets a false alarm.
      return claim.id === 'item-6' ? { kind: 'flag', field: 'Dates' } : { kind: 'approve' };
  }
}

/** A different reviewer: catches the exclusion and the patient error, misses the other two. */
export function teammateMove(claimRef: string): Move {
  const claim = ROUND1_CLAIMS.find((c) => c.ref === claimRef);
  const plan = ROUND1_PLAN.find((p) => p.claimId === claim?.id);
  if (plan?.type === 'missing_exclusion') return { kind: 'flag', field: 'Exclusions' };
  if (plan?.type === 'wrong_patient_detail') return { kind: 'flag', field: 'Patient' };
  return { kind: 'approve' };
}

export async function startSession(page: Page, nickname: string, teamCode?: string) {
  await page.goto('/start');
  await page.getByLabel('Nickname').fill(nickname);
  if (teamCode) await page.getByLabel(/Team code/).fill(teamCode);
  await page.getByRole('button', { name: 'Start Round 1' }).click();
  await expect(page.getByRole('heading', { name: /Claim 1 of/ })).toBeVisible();
}

/** Plays every claim of the current round through the real UI. */
export async function playRound(page: Page, total: number, move: (ref: string) => Move, claimsRef: (r: string) => string = (r) => r) {
  for (let n = 1; n <= total; n++) {
    await expect(page.getByRole('heading', { name: `Claim ${n} of ${total}` })).toBeVisible();
    const eyebrow = await page.locator('.eyebrow').first().innerText();
    const ref = claimsRef(eyebrow.replace(/^reference\s+/i, '').trim());
    const m = move(ref);
    if (m.kind === 'approve') {
      await page.getByRole('button', { name: 'Approve' }).click();
    } else {
      await page.getByRole('button', { name: 'Flag a problem' }).click();
      await page.getByRole('radio', { name: m.field }).check();
      await page.getByRole('button', { name: 'Confirm flag' }).click();
    }
  }
}

/** A reviewer who catches every planted error on the right field and approves the genuine claims. */
export function perfectMove(claimRef: string): Move {
  const claim = ROUND1_CLAIMS.find((c) => c.ref === claimRef);
  const plan = ROUND1_PLAN.find((p) => p.claimId === claim?.id);
  switch (plan?.type) {
    case 'swapped_digits':
      return { kind: 'flag', field: 'Amounts' };
    case 'wrong_date':
      return { kind: 'flag', field: 'Dates' };
    case 'missing_exclusion':
      return { kind: 'flag', field: 'Exclusions' };
    case 'wrong_patient_detail':
      return { kind: 'flag', field: 'Patient' };
    default:
      return { kind: 'approve' };
  }
}

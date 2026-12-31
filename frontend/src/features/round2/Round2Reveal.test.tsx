import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FIFTY_PERCENT } from '../../test/fixtures';
import { renderPage } from '../../test/render';
import type { Results } from '../../api/types';
import { Round2Reveal } from './Round2Reveal';

const round2: Results = {
  ...FIFTY_PERCENT,
  round: 2,
  by_type: [
    { error_type: 'missing_exclusion', planted: 1, caught: 0, wrong_reason: 0, missed: 1 },
    { error_type: 'wrong_patient_detail', planted: 1, caught: 1, wrong_reason: 0, missed: 0 },
    { error_type: 'wrong_date', planted: 1, caught: 1, wrong_reason: 0, missed: 0 },
  ],
  targeted_types: ['missing_exclusion', 'wrong_patient_detail', 'wrong_date'],
};

describe('Round 2 reveal', () => {
  it('says "I learned your blind spot" and lists what it targeted, in order, with Round 2 counts', () => {
    renderPage(<Round2Reveal results={round2} />, '/');
    expect(screen.getByRole('heading', { name: 'I learned your blind spot.' })).toBeInTheDocument();
    const items = within(screen.getByTestId('targeted-list')).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual([
      '1Missing exclusionNot caught 0 of 1',
      '2Wrong patient detailCaught 1 of 1',
      '3Wrong dateCaught 1 of 1',
    ]);
  });

  it('turns the bird to face the reader (side view first, then front)', async () => {
    renderPage(<Round2Reveal results={round2} />, '/');
    const section = screen.getByTestId('round2-reveal');
    expect(section).toHaveAttribute('data-facing', 'side');
    await new Promise((r) => setTimeout(r, 600));
    expect(section).toHaveAttribute('data-facing', 'front');
  });

  it('handles Round 2 having no targeted types (failure case)', () => {
    renderPage(<Round2Reveal results={{ ...round2, targeted_types: [] }} />, '/');
    expect(screen.getByText(/did not find a clear blind spot/i)).toBeInTheDocument();
    expect(screen.queryByTestId('targeted-list')).not.toBeInTheDocument();
  });

  it('copes with a targeted type that has no row in by_type (failure case)', () => {
    renderPage(<Round2Reveal results={{ ...round2, by_type: [] }} />, '/');
    expect(screen.getAllByText(/None of this kind this time/)).toHaveLength(3);
  });

  it('a row with planted: 0 says "No planted errors in this round", never "Caught 0 of 0"', () => {
    renderPage(
      <Round2Reveal
        results={{
          ...round2,
          by_type: [
            { error_type: 'missing_exclusion', planted: 1, caught: 1, wrong_reason: 0, missed: 0 },
            { error_type: 'wrong_patient_detail', planted: 0, caught: 0, wrong_reason: 0, missed: 0 },
            { error_type: 'wrong_date', planted: 0, caught: 0, wrong_reason: 0, missed: 0 },
          ],
        }}
      />,
      '/',
    );
    const items = within(screen.getByTestId('targeted-list')).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual([
      '1Missing exclusionCaught 1 of 1',
      '2Wrong patient detailNo planted errors in this round',
      '3Wrong dateNo planted errors in this round',
    ]);
    expect(screen.getAllByTestId('none-planted')).toHaveLength(2);
    expect(document.body.textContent).not.toContain('0 of 0');
  });

  it('a planted: 0 line carries no caught/missed styling or icon (it is neither)', () => {
    renderPage(
      <Round2Reveal
        results={{ ...round2, by_type: [{ error_type: 'missing_exclusion', planted: 0, caught: 0, wrong_reason: 0, missed: 0 }] }}
      />,
      '/',
    );
    const line = screen.getAllByTestId('none-planted')[0] as HTMLElement;
    expect(line.className).toBe('reveal__result');
    expect(line.querySelector('svg')).toBeNull();
  });
});

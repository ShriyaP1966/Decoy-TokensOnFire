import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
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

  it('shows a kind of mistake that was picked several times as ONE row, keeping the order and the total once', () => {
    renderPage(
      <Round2Reveal
        results={{
          ...round2,
          by_type: [
            { error_type: 'missing_exclusion', planted: 3, caught: 0, wrong_reason: 0, missed: 3 },
            { error_type: 'wrong_date', planted: 2, caught: 1, wrong_reason: 0, missed: 1 },
          ],
          targeted_types: ['missing_exclusion', 'wrong_date', 'missing_exclusion', 'missing_exclusion', 'wrong_date'],
        }}
      />,
      '/',
    );
    const list = screen.getByTestId('targeted-list');
    const items = within(list).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual([
      '1Missing exclusiontargeted 3 timesNot caught 0 of 3',
      '2Wrong datetargeted 2 timesNot caught 1 of 2',
    ]);
    // No two rows have the same type, so there are no repeated React keys either.
    expect(within(list).getAllByText(/Missing exclusion/)).toHaveLength(1);
  });

  it('does not log a duplicate-key warning when a kind of mistake is picked more than once', () => {
    const errors: unknown[][] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args) => void errors.push(args));
    renderPage(
      <Round2Reveal
        results={{
          ...round2,
          by_type: [{ error_type: 'missing_exclusion', planted: 3, caught: 0, wrong_reason: 0, missed: 3 }],
          targeted_types: ['missing_exclusion', 'missing_exclusion', 'missing_exclusion'],
        }}
      />,
      '/',
    );
    spy.mockRestore();
    expect(errors.filter((a) => String(a[0]).includes('same key'))).toEqual([]);
  });

  it('a kind of mistake picked once has no "targeted" count (unchanged)', () => {
    renderPage(<Round2Reveal results={round2} />, '/');
    expect(screen.queryByText(/targeted \d+ times/)).not.toBeInTheDocument();
  });

  describe('when the backend only has its stand-in ("stub") model', () => {
    const stub = { ...round2, model_version: 'stub' };

    it('never says it learned anything, and says the picks come from the Round 1 results (not a stand-in rule)', () => {
      renderPage(<Round2Reveal results={stub} />, '/');
      expect(screen.queryByText(/learned/i)).not.toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Here is where I aimed Round 2.' })).toBeInTheDocument();
      expect(screen.getByTestId('round1-note')).toHaveTextContent('Chosen from your Round 1 results.');
      expect(screen.queryByText(/stand-in/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/sample values/i)).not.toBeInTheDocument();
      // The targeted types and counts are still shown exactly.
      const items = within(screen.getByTestId('targeted-list')).getAllByRole('listitem');
      expect(items).toHaveLength(3);
    });

    it('does not claim a blind spot was found when nothing was targeted (failure case)', () => {
      renderPage(<Round2Reveal results={{ ...stub, targeted_types: [] }} />, '/');
      expect(screen.queryByText(/learned/i)).not.toBeInTheDocument();
      expect(screen.getByText(/did not find a clear blind spot/i)).toBeInTheDocument();
      expect(screen.queryByText(/stand-in/i)).not.toBeInTheDocument();
      expect(screen.queryByTestId('round1-note')).not.toBeInTheDocument();
    });

    it('a real model version still gets the "learned" wording, and the same note', () => {
      renderPage(<Round2Reveal results={{ ...round2, model_version: 'mock-v1' }} />, '/');
      expect(screen.getByRole('heading', { name: 'I learned your blind spot.' })).toBeInTheDocument();
      expect(screen.getByTestId('round1-note')).toHaveTextContent('Chosen from your Round 1 results.');
    });
  });

  it('the note reads the same whatever the model version is, so it is not tied to it', () => {
    const texts = ['stub', 'mock-v1', 'anything-else', ''].map((model_version) => {
      const { unmount } = renderPage(<Round2Reveal results={{ ...round2, model_version }} />, '/');
      const text = screen.getByTestId('round1-note').textContent;
      unmount();
      return text;
    });
    expect(new Set(texts)).toEqual(new Set(['Chosen from your Round 1 results.']));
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

import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Planted } from '../../api/types';
import { server } from '../../mocks/server';
import { renderPage } from '../../test/render';
import Home from '../../pages/Home';

/**
 * The shape of the 60 real claims: several amounts and a Total (or "Total amount") last, ISO dates in the summary,
 * a bill that writes dates in long form, exclusions separated by commas.
 */
const base = 'http://api.test/api/v1';

const BILL = {
  claim_ref: 'DEC-1001',
  hospital: 'Western Valley Medical Centre',
  patient: { name: 'Aditya Iyer', age: 25, gender: 'Male' },
  admission_date: '2025-01-26',
  discharge_date: '2025-02-02',
  diagnosis: 'Appendicitis',
  line_items: [
    { label: 'Room charges', amount: 12126 },
    { label: 'Surgery', amount: 45003 },
    { label: 'Medicines', amount: 3414 },
  ],
  total_amount: 60543,
  exclusions: ['Cosmetic treatment', 'Non-prescribed supplements', 'Experimental treatment'],
};

const SUMMARY = {
  patient: 'Aditya Iyer, 25, Male',
  dates: '2025-01-26 to 2025-02-02',
  amounts: 'Room charges: ₹12,126, Surgery: ₹45,003, Medicines: ₹3,414, Total: ₹60,543',
  exclusions: 'Cosmetic treatment, Non-prescribed supplements, Experimental treatment',
  recommendation: 'Review the claim against the policy.',
};

type Summary = typeof SUMMARY;

function serveClaim(summary: Summary, planted: Planted | null, correct = false) {
  server.use(
    http.get(`${base}/challenge`, () => HttpResponse.json({ challenge_id: 'ch-real', bill: BILL, summary })),
    http.post(`${base}/challenge/answer`, () => HttpResponse.json({ correct, planted })),
  );
}

async function start() {
  renderPage(<Home />, '/');
  await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
}

const bill = () => screen.getByRole('region', { name: 'Hospital bill' });
const summary = () => screen.getByRole('region', { name: 'AI summary' });
const row = (pane: HTMLElement, label: string) => within(pane).getByText(label, { selector: 'dt' }).closest('.compare__row') as HTMLElement;
/** What each highlight says to a reader. The animated digits are decorative and hidden from screen readers, so they are left out. */
const marks = () =>
  Array.from(document.querySelectorAll('mark')).map((m) => {
    const copy = m.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('[aria-hidden="true"]').forEach((n) => n.remove());
    return copy.textContent;
  });

afterEach(() => vi.useRealTimers());

describe('homepage challenge with real-shaped claims', () => {
  describe('the big number is the summary Total', () => {
    it('shows the Total as the big number, and the other amounts as normal text', async () => {
      serveClaim(SUMMARY, null);
      await start();
      const total = row(summary(), 'Total');
      expect(total.querySelector('.amount')).toHaveTextContent('₹60,543');
      expect(total.querySelectorAll('.amount')).toHaveLength(1);
      const detail = total.querySelector('.compare__detail');
      expect(detail).toHaveTextContent('Room charges ₹12,126 · Surgery ₹45,003 · Medicines ₹3,414');
      expect(detail?.querySelector('.amount')).toBeNull();
    });

    it('reads a Total labelled "Total amount" the same way', async () => {
      serveClaim({ ...SUMMARY, amounts: 'Room charges: ₹10,418, X-ray and consultation: ₹7,228, Medicines: ₹1,630, Total amount: ₹19,276' }, null);
      await start();
      expect(row(summary(), 'Total').querySelector('.amount')).toHaveTextContent('₹19,276');
      expect(row(summary(), 'Total')).toHaveTextContent('Room charges ₹10,418');
    });

    it('never highlights anything before the answer, even when time runs out', async () => {
      serveClaim({ ...SUMMARY, amounts: SUMMARY.amounts.replace('₹60,543', '₹60,453') }, null);
      vi.useFakeTimers({ shouldAdvanceTime: true });
      renderPage(<Home />, '/');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
      expect(marks()).toEqual([]);
      expect(screen.queryByText('Planted error')).not.toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6000);
      });
      expect(screen.getByTestId('challenge-status')).toHaveTextContent(/time is up/i);
      expect(marks()).toEqual([]);
      expect(screen.queryByText('Planted error')).not.toBeInTheDocument();
    });

    it('when the Total was changed, highlights exactly the new Total and none of the other amounts', async () => {
      serveClaim(
        { ...SUMMARY, amounts: SUMMARY.amounts.replace('₹60,543', '₹60,453') },
        { field: 'amounts', error_type: 'swapped_digits', difficulty: 1, true_value: '₹60,543', shown_value: '₹60,453' },
      );
      await start();
      await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
      await screen.findByTestId('challenge-result');
      expect(marks()).toEqual(['₹60,453']);
      expect(row(summary(), 'Total')).toHaveTextContent('Planted error');
      expect(row(summary(), 'Total').querySelector('.compare__detail mark')).toBeNull();
      expect(row(summary(), 'Patient')).not.toHaveTextContent('Planted error');
    });
  });

  describe('after the answer, exactly planted.shown_value is highlighted, in the section planted.field', () => {
    const cases: { name: string; summary: Summary; planted: Planted; row: string; mark: string; rowText: string }[] = [
      {
        name: 'swapped_digits',
        summary: { ...SUMMARY, amounts: SUMMARY.amounts.replace('₹60,543', '₹60,453') },
        planted: { field: 'amounts', error_type: 'swapped_digits', difficulty: 1, true_value: '₹60,543', shown_value: '₹60,453' },
        row: 'Total',
        mark: '₹60,453',
        rowText: '₹60,453',
      },
      {
        name: 'wrong_date',
        summary: { ...SUMMARY, dates: '2025-01-27 to 2025-02-02' },
        planted: { field: 'dates', error_type: 'wrong_date', difficulty: 2, true_value: '2025-01-26', shown_value: '2025-01-27' },
        row: 'Dates',
        mark: '27 January 2025',
        rowText: '27 January 2025 to 2 February 2025',
      },
      {
        name: 'missing_exclusion',
        summary: { ...SUMMARY, exclusions: 'Cosmetic treatment, Experimental treatment' },
        planted: {
          field: 'exclusions',
          error_type: 'missing_exclusion',
          difficulty: 2,
          true_value: 'Non-prescribed supplements',
          shown_value: 'Cosmetic treatment, Experimental treatment',
        },
        row: 'Not covered',
        mark: 'Cosmetic treatment, Experimental treatment',
        rowText: 'Cosmetic treatment, Experimental treatment',
      },
      {
        name: 'wrong_patient_detail',
        summary: { ...SUMMARY, patient: 'Aditya Iyer, 35, Male' },
        planted: { field: 'patient', error_type: 'wrong_patient_detail', difficulty: 1, true_value: '25', shown_value: '35' },
        row: 'Patient',
        mark: '35',
        rowText: 'Aditya Iyer, 35, Male',
      },
    ];

    it.each(cases)('$name', async (c) => {
      serveClaim(c.summary, c.planted);
      await start();
      await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
      await screen.findByTestId('challenge-result');
      // One highlight, exactly the shown value (dates in long form), with no trailing comma or other text.
      expect(marks()).toEqual([c.mark]);
      expect(c.mark.endsWith(',')).toBe(false);
      const where = row(summary(), c.row);
      expect(where.querySelector('mark')).not.toBeNull();
      expect(where).toHaveTextContent(c.rowText);
      expect(where).toHaveTextContent('Planted error');
      // The other three rows are untouched.
      for (const other of ['Patient', 'Dates', 'Not covered', 'Total'].filter((l) => l !== c.row)) {
        expect(row(summary(), other).querySelector('mark')).toBeNull();
        expect(row(summary(), other)).not.toHaveTextContent('Planted error');
      }
      // The bill is never highlighted.
      expect(bill().querySelector('mark')).toBeNull();
    });

    it('highlights nothing, and says nothing was planted, for a claim with no planted error (failure case)', async () => {
      serveClaim(SUMMARY, null, true);
      await start();
      await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
      expect(await screen.findByTestId('challenge-result')).toHaveTextContent('Correct.');
      expect(marks()).toEqual([]);
      expect(screen.queryByText('Planted error')).not.toBeInTheDocument();
    });

    it('does not highlight something that is not in the section, but still names the section (failure case)', async () => {
      serveClaim(SUMMARY, { field: 'dates', error_type: 'wrong_date', difficulty: 1, true_value: '2025-01-26', shown_value: '2031-07-07' });
      await start();
      await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
      await screen.findByTestId('challenge-result');
      expect(marks()).toEqual([]);
      expect(row(summary(), 'Dates')).toHaveTextContent('Planted error');
    });
  });

  describe('the bill and the summary can be compared in five seconds', () => {
    const LABELS = ['Patient', 'Dates', 'Not covered', 'Total'];
    const labelsOf = (pane: HTMLElement) => Array.from(pane.querySelectorAll('dt')).map((d) => d.textContent);

    it('both use the same row labels in the same order', async () => {
      serveClaim(SUMMARY, null);
      await start();
      expect(labelsOf(bill())).toEqual(LABELS);
      expect(labelsOf(summary())).toEqual(LABELS);
    });

    it('keeps the same labels and order after the answer', async () => {
      serveClaim(SUMMARY, { field: 'patient', error_type: 'wrong_patient_detail', difficulty: 1, true_value: '25', shown_value: '25' });
      await start();
      await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
      await screen.findByTestId('challenge-result');
      expect(labelsOf(bill())).toEqual(LABELS);
      expect(labelsOf(summary())).toEqual(LABELS);
    });

    it('writes the dates the same way on both sides, so a matching date looks the same', async () => {
      serveClaim(SUMMARY, null);
      await start();
      expect(row(bill(), 'Dates')).toHaveTextContent('26 January 2025 to 2 February 2025');
      expect(row(summary(), 'Dates')).toHaveTextContent('26 January 2025 to 2 February 2025');
      expect(document.body.textContent).not.toContain('2025-01-26');
    });

    it('writes the exclusions the same way on both sides, separated by commas', async () => {
      serveClaim(SUMMARY, null);
      await start();
      expect(row(bill(), 'Not covered')).toHaveTextContent('Cosmetic treatment, Non-prescribed supplements, Experimental treatment');
      expect(row(summary(), 'Not covered')).toHaveTextContent('Cosmetic treatment, Non-prescribed supplements, Experimental treatment');
    });

    it('puts the bill Total opposite the summary Total, as the big number', async () => {
      serveClaim(SUMMARY, null);
      await start();
      expect(row(bill(), 'Total').querySelector('.amount')).toHaveTextContent('₹60,543');
      expect(row(summary(), 'Total').querySelector('.amount')).toHaveTextContent('₹60,543');
    });
  });

  it('keeps the data as it came: dates stay ISO in the request-free API response, only the display changes', async () => {
    serveClaim(SUMMARY, null);
    await start();
    expect(SUMMARY.dates).toBe('2025-01-26 to 2025-02-02');
    expect(row(summary(), 'Dates')).toHaveTextContent('26 January 2025 to 2 February 2025');
  });
});

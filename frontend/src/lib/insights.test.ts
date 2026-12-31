import { describe, expect, it } from 'vitest';
import type { Bill, Pairs, Planted, Results } from '../api/types';
import { FIFTY_PERCENT, PAIRS_FULL, REPLAY_MISSED } from '../test/fixtures';
import { moneyImpact, moneySentence, parseRupees, resultsFinding, teamInsight, weakestType } from './insights';

const bill: Bill = { ...REPLAY_MISSED.bill, total_amount: 18500 };
const planted = (over: Partial<Planted>): Planted => ({
  field: 'amounts',
  error_type: 'swapped_digits',
  difficulty: 1,
  true_value: '₹18,500',
  shown_value: '₹81,500',
  ...over,
});

describe('money impact', () => {
  it('works out how much too much was approved: ₹81,500 against a ₹18,500 bill is ₹63,000', () => {
    const impact = moneyImpact(bill, planted({}));
    expect(impact).toEqual({ direction: 'too_much', amount: 63000 });
    expect(impact && moneySentence(impact)).toBe('You just approved ₹63,000 too much.');
  });

  it('says "too little" when the AI wrote a smaller amount', () => {
    const impact = moneyImpact({ ...bill, total_amount: 81500 }, planted({ true_value: '₹81,500', shown_value: '₹18,500' }));
    expect(impact).toEqual({ direction: 'too_little', amount: 63000 });
    expect(impact && moneySentence(impact)).toBe('You just approved ₹63,000 too little.');
  });

  it('hides the line when the amount cannot be read exactly (failure case)', () => {
    for (const shown of ['81,500', '₹81,500.50', 'about ₹81,500', '₹8,1,5,00', 'eighty-one thousand', '', '₹']) {
      expect(moneyImpact(bill, planted({ shown_value: shown })), shown).toBeNull();
    }
  });

  it('hides the line when the planted error is not about amounts, there is no planted error, or nothing changed (failure case)', () => {
    expect(moneyImpact(bill, planted({ field: 'dates', shown_value: '₹81,500' }))).toBeNull();
    expect(moneyImpact(bill, null)).toBeNull();
    expect(moneyImpact(bill, planted({ shown_value: '₹18,500' }))).toBeNull();
  });

  it('hides the line when the stated true value disagrees with the bill total (failure case)', () => {
    expect(moneyImpact(bill, planted({ true_value: '₹20,000' }))).toBeNull();
  });

  it('reads Indian digit grouping', () => {
    expect(parseRupees('₹1,25,000')).toBe(125000);
    expect(parseRupees('₹63,000')).toBe(63000);
    expect(parseRupees('₹ 500')).toBe(500);
  });
});

describe('results finding', () => {
  it('names the biggest gap for the 50% example: missing exclusion (approved, not just the wrong part)', () => {
    const f = resultsFinding(FIFTY_PERCENT);
    expect(f.kind).toBe('gap');
    expect(f.text).toBe(
      'You caught 2 of 4 planted errors. Your biggest gap: Missing exclusion, where you approved 1 of 1 claim with this error.',
    );
  });

  it('says no blind spot was found yet for a perfect score, and points to Round 2', () => {
    const perfect: Results = {
      ...FIFTY_PERCENT,
      catch_rate: { count: 4, total: 4, value: 1 },
      wrong_reason: 0,
      missed: 0,
      by_type: FIFTY_PERCENT.by_type.map((t) => ({ ...t, caught: 1, wrong_reason: 0, missed: 0 })),
    };
    const f = resultsFinding(perfect);
    expect(f.kind).toBe('perfect');
    expect(f.text).toBe('You caught all 4 planted errors, so no blind spot was found yet. Round 2 looks harder.');
    expect(resultsFinding({ ...perfect, round: 2 }).text).toBe('You caught all 4 planted errors again, so no blind spot was found.');
  });

  it('uses the wrong-field wording when nothing was approved but a field was wrong', () => {
    const r: Results = {
      ...FIFTY_PERCENT,
      catch_rate: { count: 3, total: 4, value: 0.75 },
      missed: 0,
      wrong_reason: 1,
      by_type: FIFTY_PERCENT.by_type.map((t) => (t.error_type === 'missing_exclusion' ? { ...t, caught: 1, missed: 0 } : t)),
    };
    expect(resultsFinding(r).text).toContain('flagged 1 of 1 claim with this error but picked the wrong part');
  });

  it('copes with a round that has no planted errors (failure case)', () => {
    const f = resultsFinding({ ...FIFTY_PERCENT, catch_rate: { count: 0, total: 0, value: null }, by_type: [], missed: 0, wrong_reason: 0 });
    expect(f.kind).toBe('none');
    expect(f.text).toMatch(/no planted errors/);
  });

  it('picks the worst type: approved beats wrong field, then order', () => {
    expect(weakestType(FIFTY_PERCENT.by_type)?.error_type).toBe('missing_exclusion');
    expect(weakestType(FIFTY_PERCENT.by_type.map((t) => ({ ...t, missed: 0, wrong_reason: 0 })))).toBeNull();
  });
});

describe('team insight', () => {
  it('says the team is covered by at least two people only when that is true', () => {
    const both = ['swapped_digits', 'wrong_date', 'missing_exclusion', 'wrong_patient_detail'] as const;
    const t = teamInsight({
      reviewers: [
        { reviewer_id: 'a', nickname: 'A', caught_types: [...both] },
        { reviewer_id: 'b', nickname: 'B', caught_types: [...both] },
      ],
      best_pair: null,
    });
    expect(t.tone).toBe('ok');
  });

  it('puts the single point of failure first when everything is covered but only once', () => {
    const t = teamInsight(PAIRS_FULL); // wrong_date is covered twice; the other three only once
    expect(t.tone).toBe('single');
    expect(t.text).toContain('Main gap: only Heron caught Swapped digits');
    expect(t.text).toContain('2 more types depend on one person');
  });

  it('puts an uncovered type first (failure case)', () => {
    const p: Pairs = {
      reviewers: [
        { reviewer_id: 'a', nickname: 'Heron', caught_types: ['swapped_digits'] },
        { reviewer_id: 'b', nickname: 'Teal', caught_types: ['wrong_date'] },
      ],
      best_pair: null,
    };
    const t = teamInsight(p);
    expect(t.tone).toBe('gap');
    expect(t.text).toBe('Main gap: nobody on the team caught Missing exclusion and Wrong patient detail.');
    expect(t.uncovered).toEqual(['missing_exclusion', 'wrong_patient_detail']);
  });

  it('handles no reviewers and one reviewer (failure case)', () => {
    expect(teamInsight({ reviewers: [], best_pair: null }).tone).toBe('empty');
    const one = teamInsight({ reviewers: [{ reviewer_id: 'a', nickname: 'Heron', caught_types: ['wrong_date'] }], best_pair: null });
    expect(one.tone).toBe('waiting');
    expect(one.text).toContain('Only Heron has finished');
    expect(one.text).toContain('did not catch Swapped digits');
  });
});

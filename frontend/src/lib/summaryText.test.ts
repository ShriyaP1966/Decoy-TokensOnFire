import { describe, expect, it } from 'vitest';
import { findPlanted, findTotal, markedParts, readAmounts, showDates } from './summaryText';

const AMOUNTS = 'Room charges: ₹12,126, Surgery: ₹45,003, Medicines: ₹3,414, Total: ₹60,543';

describe('showDates', () => {
  it('writes ISO dates in long form, wherever they sit in the text', () => {
    expect(showDates('2025-01-26 to 2025-02-02')).toBe('26 January 2025 to 2 February 2025');
    expect(showDates('Admission: 2025-01-26; Discharge: 2025-02-02')).toBe('Admission: 26 January 2025; Discharge: 2 February 2025');
  });
  it('leaves everything else alone, including things that only look like dates (failure cases)', () => {
    expect(showDates('Aditya Iyer, 25, Male')).toBe('Aditya Iyer, 25, Male');
    expect(showDates('2025-13-45')).toBe('2025-13-45');
    expect(showDates('2025-02-30')).toBe('2025-02-30');
    expect(showDates('Claim 12025-01-261')).toBe('Claim 12025-01-261');
    expect(showDates('₹12,126, ₹3,414')).toBe('₹12,126, ₹3,414');
    expect(showDates('')).toBe('');
  });
});

describe('readAmounts and findTotal', () => {
  it('reads every labelled amount without taking the comma after it', () => {
    expect(readAmounts(AMOUNTS).map((e) => [e.label, e.amount])).toEqual([
      ['Room charges', '₹12,126'],
      ['Surgery', '₹45,003'],
      ['Medicines', '₹3,414'],
      ['Total', '₹60,543'],
    ]);
  });
  it('finds the Total, not the first amount, for "Total" and "Total amount"', () => {
    expect(findTotal(readAmounts(AMOUNTS))?.amount).toBe('₹60,543');
    expect(findTotal(readAmounts('Room charges: ₹10,418, Medicines: ₹1,630, Total amount: ₹19,276'))?.amount).toBe('₹19,276');
  });
  it('reads Indian grouping and plain digits', () => {
    expect(readAmounts('Total: ₹1,25,000')[0]?.amount).toBe('₹1,25,000');
    expect(readAmounts('Total: ₹60543')[0]?.amount).toBe('₹60543');
  });
  it('does not guess a total when several amounts have no Total label (failure case)', () => {
    expect(findTotal(readAmounts('Room: ₹1,000, Surgery: ₹2,000'))).toBeNull();
    expect(findTotal(readAmounts('No amounts here'))).toBeNull();
  });
  it('takes a single unlabelled amount as the total', () => {
    expect(findTotal(readAmounts('₹81,500'))?.amount).toBe('₹81,500');
  });
});

describe('findPlanted', () => {
  const swapped = { error_type: 'swapped_digits', shown_value: '₹60,453' } as const;
  it('finds exactly the shown value, with nothing before it and no comma after it', () => {
    const text = 'Room charges: ₹12,126, Surgery: ₹45,003, Medicines: ₹3,414, Total: ₹60,453';
    const range = findPlanted(text, swapped);
    expect(range && text.slice(...range)).toBe('₹60,453');
    const mid = findPlanted('Room charges: ₹12,126, Surgery: ₹45,003, Total: ₹60,543', { error_type: 'swapped_digits', shown_value: '₹45,003' });
    expect(mid && 'Room charges: ₹12,126, Surgery: ₹45,003, Total: ₹60,543'.slice(...mid)).toBe('₹45,003');
  });
  it('looks for a changed total from the end, because the total comes last', () => {
    const text = 'Surgery: ₹60,453, Total: ₹60,453';
    expect(findPlanted(text, swapped)).toEqual([text.lastIndexOf('₹60,453'), text.length]);
  });
  it('looks for any other value from the start', () => {
    const text = '2026-01-05 to 2026-01-05';
    expect(findPlanted(text, { error_type: 'wrong_date', shown_value: '2026-01-05' })).toEqual([0, 10]);
  });
  it('highlights the whole text of a missing exclusion, which is its shown value', () => {
    const text = 'Cosmetic treatment, Experimental treatment';
    expect(findPlanted(text, { error_type: 'missing_exclusion', shown_value: text })).toEqual([0, text.length]);
  });
  it('never cuts a date in half', () => {
    const text = '2025-01-26 to 2025-02-02';
    expect(findPlanted(text, { error_type: 'wrong_date', shown_value: '2025-01-2' })).toEqual([0, 10]);
  });
  it('finds nothing when there is nothing to find (failure cases)', () => {
    expect(findPlanted('abc', null)).toBeNull();
    expect(findPlanted('abc', undefined)).toBeNull();
    expect(findPlanted('abc', { error_type: 'wrong_date', shown_value: '' })).toBeNull();
    expect(findPlanted('abc', { error_type: 'wrong_date', shown_value: 'zzz' })).toBeNull();
  });
});

describe('markedParts', () => {
  it('shows each piece with long dates and marks only the planted one', () => {
    const text = '2025-01-27 to 2025-02-02';
    const range = findPlanted(text, { error_type: 'wrong_date', shown_value: '2025-01-27' });
    expect(markedParts(text, range)).toEqual([
      { text: '27 January 2025', marked: true },
      { text: ' to 2 February 2025', marked: false },
    ]);
  });
  it('marks nothing without a range, and does not change what it was given', () => {
    const text = '2025-01-26 to 2025-02-02';
    expect(markedParts(text, null)).toEqual([{ text: '26 January 2025 to 2 February 2025', marked: false }]);
    expect(text).toBe('2025-01-26 to 2025-02-02');
    expect(markedParts('', null)).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { formatDate, formatEstimate, formatPercent, formatRate, formatRupees, splitAmount } from './format';

describe('format', () => {
  it('groups rupees the Indian way', () => {
    expect(formatRupees(18500)).toBe('₹18,500');
    expect(formatRupees(1250000)).toBe('₹12,50,000');
  });
  it('formats ISO dates without time-zone drift', () => {
    expect(formatDate('2026-11-03')).toBe('3 November 2026');
    expect(formatDate('2026-01-01')).toBe('1 January 2026');
  });
  it('returns bad dates unchanged instead of crashing (failure case)', () => {
    expect(formatDate('not-a-date')).toBe('not-a-date');
  });
  it('formats percentages and counts', () => {
    expect(formatPercent(0.5)).toBe('50%');
    expect(formatPercent(0.1667)).toBe('16.7%');
    expect(formatPercent(1)).toBe('100%');
    expect(formatRate({ count: 2, total: 4, value: 0.5 })).toBe('2 of 4 (50%)');
    expect(formatRate({ count: 1, total: 6, value: 0.1667 })).toBe('1 of 6 (16.7%)');
  });
  it('shows a model estimate as under 1% or over 99% instead of exactly 0% or 100%', () => {
    expect(formatEstimate(0)).toBe('under 1%');
    expect(formatEstimate(0.004)).toBe('under 1%');
    expect(formatEstimate(0.0049)).toBe('under 1%');
    expect(formatEstimate(1)).toBe('over 99%');
    expect(formatEstimate(0.996)).toBe('over 99%');
    expect(formatEstimate(0.995)).toBe('over 99%');
    expect(formatEstimate(0.01)).toBe('1%');
    expect(formatEstimate(0.99)).toBe('99%');
    expect(formatEstimate(0.5)).toBe('50%');
    expect(formatEstimate(0.714)).toBe('71%');
  });
  it('handles a null rate (failure case)', () => {
    expect(formatPercent(null)).toBe('No data');
    expect(formatRate({ count: 0, total: 0, value: null })).toBe('0 of 0 (no data)');
  });
  it('splits the amount out of a summary line', () => {
    expect(splitAmount('Total claimed: ₹81,500')).toEqual({ before: 'Total claimed', amount: '₹81,500', after: '' });
    expect(splitAmount('No amount here')).toEqual({ before: 'No amount here', amount: '', after: '' });
  });
});

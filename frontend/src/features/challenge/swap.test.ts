import { describe, expect, it } from 'vitest';
import { findSwappedPair } from './swap';

describe('findSwappedPair', () => {
  it('finds the two digits that traded places', () => {
    expect(findSwappedPair('₹18,500', '₹81,500')).toEqual([1, 2]);
  });
  it('finds digits that are not next to each other', () => {
    expect(findSwappedPair('₹12,345', '₹32,145')).toEqual([1, 4]);
  });
  it('returns null when the values are equal (failure case)', () => {
    expect(findSwappedPair('₹18,500', '₹18,500')).toBeNull();
  });
  it('returns null when more than a swap differs (failure case)', () => {
    expect(findSwappedPair('₹18,500', '₹19,600')).toBeNull();
  });
  it('returns null when lengths differ (failure case)', () => {
    expect(findSwappedPair('₹8,500', '₹18,500')).toBeNull();
  });
});

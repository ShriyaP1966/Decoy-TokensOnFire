import { describe, expect, it } from 'vitest';
import { PAIRS_FULL } from '../../test/fixtures';
import type { Pairs } from '../../api/types';
import { coverageFromTypes, listWords, summarisePair } from './pairingModel';

describe('pairing model', () => {
  it('fills each shield and the joined shield from by_type', () => {
    const best = PAIRS_FULL.best_pair;
    if (!best) throw new Error('fixture');
    const s = summarisePair(PAIRS_FULL, best);
    expect(s.nameA).toBe('Heron');
    expect(s.nameB).toBe('Teal');
    expect(s.a).toEqual({ swapped_digits: true, wrong_date: true, missing_exclusion: false, wrong_patient_detail: false });
    expect(s.b).toEqual({ swapped_digits: false, wrong_date: true, missing_exclusion: true, wrong_patient_detail: true });
    expect(Object.values(s.joined).every(Boolean)).toBe(true);
    expect(s.onlyA).toEqual(['swapped_digits']);
    expect(s.onlyB).toEqual(['missing_exclusion', 'wrong_patient_detail']);
    expect(s.both).toEqual(['wrong_date']);
    expect(s.uncovered).toEqual([]);
  });

  it('reports a type nobody in the pair covers (failure case)', () => {
    const pairs: Pairs = {
      reviewers: PAIRS_FULL.reviewers,
      best_pair: {
        a: 'r1',
        b: 'r2',
        coverage: { count: 3, total: 4, value: 0.75 },
        by_type: [
          { error_type: 'swapped_digits', covered_by: ['a'] },
          { error_type: 'wrong_date', covered_by: ['b'] },
          { error_type: 'missing_exclusion', covered_by: [] },
          { error_type: 'wrong_patient_detail', covered_by: ['a', 'b'] },
        ],
      },
    };
    const s = summarisePair(pairs, pairs.best_pair as NonNullable<Pairs['best_pair']>);
    expect(s.uncovered).toEqual(['missing_exclusion']);
    expect(s.joined.missing_exclusion).toBe(false);
  });

  it('copes with a missing by_type entry or an unknown reviewer id (failure case)', () => {
    const pairs: Pairs = {
      reviewers: [],
      best_pair: { a: 'x', b: 'y', coverage: { count: 0, total: 4, value: 0 }, by_type: [] },
    };
    const s = summarisePair(pairs, pairs.best_pair as NonNullable<Pairs['best_pair']>);
    expect(s.nameA).toBe('Reviewer A');
    expect(s.uncovered).toHaveLength(4);
  });

  it('builds a single shield from caught types and lists words naturally', () => {
    expect(coverageFromTypes(['wrong_date']).wrong_date).toBe(true);
    expect(coverageFromTypes([]).wrong_date).toBe(false);
    expect(listWords([])).toBe('nothing');
    expect(listWords(['a'])).toBe('a');
    expect(listWords(['a', 'b', 'c'])).toBe('a, b and c');
  });
});

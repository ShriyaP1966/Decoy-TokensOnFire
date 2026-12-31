import { describe, expect, it, beforeEach } from 'vitest';
import {
  createSession,
  currentItem,
  getSessionById,
  nextFor,
  pairsFor,
  recordDecision,
  recordEvents,
  replayFor,
  resetMockDb,
  resultsFor,
  startRoundTwo,
  itemsFor,
  MockHttpError,
  type MockSession,
} from './db';
import { ROUND1_CLAIMS, ROUND1_PLAN, ROUND2_CLAIMS } from './data';
import type { ErrorType, Section } from '../api/types';

beforeEach(() => resetMockDb());

function decide(
  s: MockSession,
  how: (claimId: string) => { decision: 'approve' } | { decision: 'flag'; field: Section },
) {
  for (;;) {
    const cur = currentItem(getSessionById(s.id));
    if (!cur) return;
    const d = how(cur.item.itemId);
    recordDecision(s.id, s.token, {
      itemId: cur.item.itemId,
      decision: d.decision,
      flaggedField: d.decision === 'flag' ? d.field : null,
      durationMs: 3000,
    });
  }
}

/** The plan's "50% test": catch 2, miss 1, wrong reason 1, one false alarm out of six genuine. */
function fiftyPercent(claimId: string) {
  const plan = ROUND1_PLAN.find((p) => p.claimId === claimId);
  if (plan?.type === 'swapped_digits') return { decision: 'flag' as const, field: 'amounts' as Section };
  if (plan?.type === 'wrong_date') return { decision: 'flag' as const, field: 'dates' as Section };
  if (plan?.type === 'missing_exclusion') return { decision: 'approve' as const };
  if (plan?.type === 'wrong_patient_detail') return { decision: 'flag' as const, field: 'amounts' as Section };
  if (claimId === 'item-6') return { decision: 'flag' as const, field: 'dates' as Section };
  return { decision: 'approve' as const };
}

describe('mock server: round 1 data', () => {
  it('has 10 claims, 4 planted (one of each type) and 6 genuine', () => {
    expect(ROUND1_CLAIMS).toHaveLength(10);
    expect(ROUND1_PLAN).toHaveLength(4);
    expect(new Set(ROUND1_PLAN.map((p) => p.type)).size).toBe(4);
  });

  it('has 5 claims in the round 2 pool', () => {
    expect(ROUND2_CLAIMS).toHaveLength(5);
  });

  it('shows the same ten claims to everyone, in a per-session order', () => {
    const a = createSession('A', null);
    const b = createSession('B', null);
    const ids = (s: MockSession) => itemsFor(s, 1).map((i) => i.itemId);
    expect([...ids(a)].sort()).toEqual([...ids(b)].sort());
    expect(ids(a)).not.toEqual(ids(b));
  });
});

describe('mock server: no early answers', () => {
  it('never puts planted information in /next, /events or /decisions responses', () => {
    const s = createSession('Heron', null);
    const next = nextFor(s.id, s.token);
    const events = recordEvents(s.id, s.token, next.item?.item_id ?? '', [{ type: 'item_shown', t_ms: 0 }]);
    const dec = recordDecision(s.id, s.token, {
      itemId: next.item?.item_id ?? '',
      decision: 'approve',
      flaggedField: null,
      durationMs: 1000,
    });
    const text = JSON.stringify([next, events, dec]);
    for (const banned of ['planted', 'error_type', 'true_value', 'shown_value', 'difficulty']) {
      expect(text).not.toContain(banned);
    }
  });

  it('answers 409 when results or replay are requested before the round is complete', () => {
    const s = createSession('Heron', null);
    expect(() => resultsFor(s.id, s.token, 1)).toThrowError(MockHttpError);
    try {
      resultsFor(s.id, s.token, 1);
    } catch (e) {
      expect((e as MockHttpError).status).toBe(409);
    }
    try {
      replayFor(s.id, s.token, 'item-1');
    } catch (e) {
      expect((e as MockHttpError).status).toBe(409);
    }
  });

  it('answers 401 for a wrong token and 404 for an unknown session', () => {
    const s = createSession('Heron', null);
    expect(() => nextFor(s.id, 'wrong')).toThrowError(/token/i);
    expect(() => nextFor('sess-999', s.token)).toThrowError(/not found/i);
  });

  it('answers 409 when a decision is sent for a claim that is not the current one', () => {
    const s = createSession('Heron', null);
    const cur = nextFor(s.id, s.token).item;
    const other = ROUND1_CLAIMS.find((c) => c.id !== cur?.item_id)?.id ?? '';
    expect(() =>
      recordDecision(s.id, s.token, { itemId: other, decision: 'approve', flaggedField: null, durationMs: 1 }),
    ).toThrowError(/not allowed/i);
  });
});

describe('mock server: scoring follows the plan (the 50% test)', () => {
  it('gives catch 2 of 4, wrong reason 1, missed 1, false alarms 1 of 6', () => {
    const s = createSession('Heron', 'FIRE1');
    decide(s, fiftyPercent);
    const r = resultsFor(s.id, s.token, 1);
    expect(r.catch_rate).toEqual({ count: 2, total: 4, value: 0.5 });
    expect(r.false_alarm_rate).toEqual({ count: 1, total: 6, value: 0.1667 });
    expect(r.wrong_reason).toBe(1);
    expect(r.missed).toBe(1);
    expect(r.by_type).toHaveLength(4);
    expect(r.targeted_types).toEqual([]);
    expect(r.items).toHaveLength(10);
  });

  it('returns a null rate when there is nothing to divide by', async () => {
    const { rate } = await import('./db');
    expect(rate(0, 0)).toEqual({ count: 0, total: 0, value: null });
  });

  it('reports a flag on the wrong field as wrong_reason, not caught', () => {
    const s = createSession('Heron', null);
    decide(s, (id) => (id === 'item-1' ? { decision: 'flag', field: 'dates' } : { decision: 'approve' }));
    const r = resultsFor(s.id, s.token, 1);
    expect(r.items.find((i) => i.item_id === 'item-1')?.outcome).toBe('wrong_reason');
  });
});

describe('mock server: round 2', () => {
  it('refuses round 2 until round 1 is complete', () => {
    const s = createSession('Heron', null);
    expect(() => startRoundTwo(s.id, s.token)).toThrowError(/not allowed/i);
  });

  it('plays 5 claims (3 planted, 2 genuine) aimed at the types the reviewer missed', () => {
    const s = createSession('Heron', null);
    decide(s, fiftyPercent);
    expect(startRoundTwo(s.id, s.token)).toEqual({ round: 2, total: 5 });
    decide(s, () => ({ decision: 'approve' }));
    const r = resultsFor(s.id, s.token, 2);
    expect(r.items).toHaveLength(5);
    expect(r.items.filter((i) => i.planted)).toHaveLength(3);
    // Round 1: wrong_patient_detail (wrong reason) and missing_exclusion (missed) are the weak spots.
    const targeted: ErrorType[] = r.targeted_types;
    expect(targeted).toHaveLength(3);
    expect(targeted.slice(0, 2).sort()).toEqual(['missing_exclusion', 'wrong_patient_detail']);
  });
});

describe('mock server: pairing', () => {
  it('has no best pair until two reviewers have finished', () => {
    const s = createSession('Heron', 'FIRE1');
    expect(pairsFor('FIRE1').best_pair).toBeNull();
    decide(s, fiftyPercent);
    const one = pairsFor('FIRE1');
    expect(one.reviewers).toHaveLength(1);
    expect(one.best_pair).toBeNull();
  });

  it('covers an error type if either reviewer in the pair caught it', () => {
    const a = createSession('Heron', 'FIRE1');
    decide(a, fiftyPercent); // catches swapped_digits and wrong_date
    const b = createSession('Teal', 'FIRE1');
    decide(b, (id) => {
      const p = ROUND1_PLAN.find((x) => x.claimId === id);
      return p && (p.type === 'missing_exclusion' || p.type === 'wrong_patient_detail')
        ? { decision: 'flag', field: p.type === 'missing_exclusion' ? 'exclusions' : 'patient' }
        : { decision: 'approve' };
    });
    const pairs = pairsFor('FIRE1');
    expect(pairs.best_pair?.coverage).toEqual({ count: 4, total: 4, value: 1 });
    expect(pairs.best_pair?.by_type.every((t) => t.covered_by.length > 0)).toBe(true);
  });

  it('answers 404 for an unknown team', () => {
    expect(() => pairsFor('NOPE1')).toThrowError(/not found/i);
  });
});

describe('mock replays cover every kind of model output', () => {
  it('has a planted claim with a real model version, a planted claim with "stub", and a genuine claim with null and []', () => {
    const s = createSession('Heron', null);
    decide(s, fiftyPercent);
    // swapped digits (item-1): planted, real model version
    const real = replayFor(s.id, s.token, 'item-1');
    expect(real.planted).not.toBeNull();
    expect(real.model_version).toBe('mock-v1');
    expect(real.miss_probability).toBeGreaterThanOrEqual(0);
    expect(real.miss_probability).toBeLessThanOrEqual(1);
    expect(real.reasons.length).toBeGreaterThan(0);
    // missing exclusion (item-5): planted, stand-in model
    const stub = replayFor(s.id, s.token, 'item-5');
    expect(stub.planted).not.toBeNull();
    expect(stub.model_version).toBe('stub');
    expect(typeof stub.miss_probability).toBe('number');
    expect(stub.reasons.length).toBeGreaterThan(0);
    // genuine claim (item-2): no probability, no reasons
    const genuine = replayFor(s.id, s.token, 'item-2');
    expect(genuine.planted).toBeNull();
    expect(genuine.miss_probability).toBeNull();
    expect(genuine.reasons).toEqual([]);
  });

  it('reports the section the reader picked (flagged_field), and null when they approved', () => {
    const s = createSession('Heron', null);
    decide(s, fiftyPercent);
    expect(replayFor(s.id, s.token, 'item-7').flagged_field).toBe('amounts'); // wrong reason
    expect(replayFor(s.id, s.token, 'item-6').flagged_field).toBe('dates'); // false alarm
    expect(replayFor(s.id, s.token, 'item-5').flagged_field).toBeNull(); // approved
  });

  it('results carry team_code (null without a team) and a model_version', () => {
    const withTeam = createSession('A', 'FIRE1');
    decide(withTeam, fiftyPercent);
    expect(resultsFor(withTeam.id, withTeam.token, 1).team_code).toBe('FIRE1');
    const solo = createSession('B', null);
    decide(solo, fiftyPercent);
    const r = resultsFor(solo.id, solo.token, 1);
    expect(r.team_code).toBeNull();
    expect(r.model_version).toBeTruthy();
  });

  it('GET next says which round it is, also when done', () => {
    const s = createSession('Heron', null);
    expect(nextFor(s.id, s.token).round).toBe(1);
    decide(s, fiftyPercent);
    const done = nextFor(s.id, s.token);
    expect(done).toMatchObject({ round: 1, done: true, item: null });
    startRoundTwo(s.id, s.token);
    expect(nextFor(s.id, s.token).round).toBe(2);
  });
});

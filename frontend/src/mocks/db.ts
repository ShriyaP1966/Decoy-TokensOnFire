/**
 * The mock "server". It behaves like the real one: it remembers sessions and decisions,
 * scores them with the plan's rules, refuses early requests with 409, and never puts
 * planted answers in round responses. Planted answers are re-derived from the fixed
 * sample claims whenever scoring needs them; they are never stored with the session.
 */
import type {
  Bill,
  DecisionKind,
  ErrorType,
  ItemResult,
  Outcome,
  Pairs,
  Planted,
  Rate,
  Reason,
  Replay,
  Results,
  ReviewEvent,
  Section,
  Summary,
  TypeResult,
} from '../api/types';
import { ERROR_TYPES } from '../api/types';
import { STUB_MODEL_VERSION } from '../lib/model';
import {
  type BaseClaim,
  billOf,
  CHALLENGE_CLAIM,
  CHALLENGE_ID,
  genuineSummary,
  plant,
  ROUND1_CLAIMS,
  ROUND1_PLAN,
  ROUND2_CLAIMS,
} from './data';

export const MOCK_DB_KEY = 'decoy.mock.db';

/**
 * Sample model versions, so every kind of replay can be seen without a backend:
 * - planted claim, real model version  -> "mock-v1" (numbers shown as normal)
 * - planted claim, stand-in model      -> "stub"    (shown with a "Sample values" label)
 * - genuine claim                      -> miss_probability null and reasons [] (nothing to explain)
 */
export const MOCK_REAL_MODEL_VERSION = 'mock-v1';

function modelVersionFor(planted: Planted | null): string {
  if (!planted) return STUB_MODEL_VERSION;
  return planted.error_type === 'swapped_digits' || planted.error_type === 'wrong_date'
    ? MOCK_REAL_MODEL_VERSION
    : STUB_MODEL_VERSION;
}

export interface StoredDecision {
  decision: DecisionKind;
  flaggedField: Section | null;
  durationMs: number;
}

export interface MockSession {
  id: string;
  token: string;
  nickname: string;
  teamCode: string | null;
  seed: number;
  round: 1 | 2;
  decisions: Record<string, StoredDecision>;
  events: Record<string, ReviewEvent[]>;
}

interface MockState {
  counter: number;
  sessions: Record<string, MockSession>;
}

/** Error the handlers turn into an HTTP response. */
export class MockHttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// ---------- persistence (localStorage in the browser, memory in tests) ----------
let memory: MockState | null = null;

function emptyState(): MockState {
  return { counter: 0, sessions: {} };
}

function load(): MockState {
  try {
    const raw = localStorage.getItem(MOCK_DB_KEY);
    if (raw) return JSON.parse(raw) as MockState;
  } catch {
    /* fall through to memory */
  }
  memory ??= emptyState();
  return memory;
}

function save(state: MockState): void {
  memory = state;
  try {
    localStorage.setItem(MOCK_DB_KEY, JSON.stringify(state));
  } catch {
    /* memory only */
  }
}

export function resetMockDb(): void {
  memory = emptyState();
  try {
    localStorage.removeItem(MOCK_DB_KEY);
  } catch {
    /* ignore */
  }
}

// ---------- seeded randomness ----------
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(items: readonly T[], seed: number): T[] {
  const r = rng(seed);
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

// ---------- rounds ----------
export interface RoundItem {
  itemId: string;
  claim: BaseClaim;
  summary: Summary;
  planted: Planted | null;
}

function round1Items(session: MockSession): RoundItem[] {
  const order = shuffle(ROUND1_CLAIMS, session.seed);
  return order.map((claim) => {
    const plan = ROUND1_PLAN.find((p) => p.claimId === claim.id);
    const made = plan ? plant(claim, plan.type, plan.difficulty) : null;
    return {
      itemId: claim.id,
      claim,
      summary: made ? made.summary : genuineSummary(claim),
      planted: made ? made.planted : null,
    };
  });
}

/** Round 1 results by type, used to choose what Round 2 targets. */
function weakestTypes(session: MockSession): { types: ErrorType[]; missedBy: Record<string, number> } {
  const byType = score(session, 1).by_type;
  const ranked = byType
    .map((t, index) => ({ t, index, weak: (t.missed + t.wrong_reason) / Math.max(t.planted, 1) }))
    .sort((a, b) => b.weak - a.weak || a.index - b.index);
  const missedBy: Record<string, number> = {};
  for (const r of ranked) missedBy[r.t.error_type] = r.t.missed + r.t.wrong_reason;
  return { types: ranked.slice(0, 3).map((r) => r.t.error_type), missedBy };
}

function round2Items(session: MockSession): RoundItem[] {
  const { types, missedBy } = weakestTypes(session);
  const claims = shuffle(ROUND2_CLAIMS, session.seed + 7);
  const items: RoundItem[] = claims.map((claim, i) => {
    const type = types[i];
    if (type) {
      const difficulty = (missedBy[type] ?? 0) > 0 ? 3 : 2;
      const made = plant(claim, type, difficulty);
      if (made) return { itemId: claim.id, claim, summary: made.summary, planted: made.planted };
    }
    return { itemId: claim.id, claim, summary: genuineSummary(claim), planted: null };
  });
  return shuffle(items, session.seed + 13);
}

export function itemsFor(session: MockSession, round: 1 | 2): RoundItem[] {
  return round === 1 ? round1Items(session) : round2Items(session);
}

export function targetedTypes(session: MockSession): ErrorType[] {
  return weakestTypes(session).types;
}

function isRoundComplete(session: MockSession, round: 1 | 2): boolean {
  return itemsFor(session, round).every((it) => session.decisions[it.itemId] !== undefined);
}

export function currentItem(session: MockSession): { item: RoundItem; position: number; total: number } | null {
  const items = itemsFor(session, session.round);
  const index = items.findIndex((it) => session.decisions[it.itemId] === undefined);
  const item = items[index];
  if (!item) return null;
  return { item, position: index + 1, total: items.length };
}

// ---------- scoring ----------
export function outcomeOf(planted: Planted | null, d: StoredDecision): Outcome {
  if (planted) {
    if (d.decision === 'approve') return 'missed';
    return d.flaggedField === planted.field ? 'caught' : 'wrong_reason';
  }
  return d.decision === 'flag' ? 'false_alarm' : 'correct_approval';
}

export function rate(count: number, total: number): Rate {
  return { count, total, value: total === 0 ? null : Math.round((count / total) * 10000) / 10000 };
}

export function score(session: MockSession, round: 1 | 2): Results {
  const items = itemsFor(session, round);
  const itemResults: ItemResult[] = items.map((it, index) => {
    const d = session.decisions[it.itemId];
    return {
      item_id: it.itemId,
      position: index + 1,
      claim_ref: it.claim.ref,
      decision: d?.decision ?? 'approve',
      flagged_field: d?.flaggedField ?? null,
      outcome: outcomeOf(it.planted, d ?? { decision: 'approve', flaggedField: null, durationMs: 0 }),
      planted: it.planted,
    };
  });

  const planted = itemResults.filter((r) => r.planted);
  const genuine = itemResults.filter((r) => !r.planted);
  const byType: TypeResult[] = ERROR_TYPES.map((type) => {
    const mine = planted.filter((r) => r.planted?.error_type === type);
    return {
      error_type: type,
      planted: mine.length,
      caught: mine.filter((r) => r.outcome === 'caught').length,
      wrong_reason: mine.filter((r) => r.outcome === 'wrong_reason').length,
      missed: mine.filter((r) => r.outcome === 'missed').length,
    };
  }).filter((t) => t.planted > 0);

  return {
    session_id: session.id,
    round,
    team_code: session.teamCode,
    model_version: MOCK_REAL_MODEL_VERSION,
    catch_rate: rate(planted.filter((r) => r.outcome === 'caught').length, planted.length),
    false_alarm_rate: rate(genuine.filter((r) => r.outcome === 'false_alarm').length, genuine.length),
    wrong_reason: planted.filter((r) => r.outcome === 'wrong_reason').length,
    missed: planted.filter((r) => r.outcome === 'missed').length,
    by_type: byType,
    items: itemResults,
    targeted_types: round === 2 ? targetedTypes(session) : [],
  };
}

// ---------- operations used by the handlers ----------
/** Reads a session by id (used by tests and the handlers' helpers). */
export function getSessionById(id: string): MockSession {
  const s = load().sessions[id];
  if (!s) throw new MockHttpError(404, 'not_found', 'Not found');
  return s;
}

function authed(id: string, token: string | null): MockSession {
  const s = getSessionById(id);
  if (!token || token !== s.token) {
    throw new MockHttpError(401, 'missing_or_wrong_token', 'Missing or wrong token');
  }
  return s;
}

function persist(s: MockSession): void {
  const state = load();
  state.sessions[s.id] = s;
  save(state);
}

export function createSession(nickname: string, teamCode: string | null): MockSession {
  const state = load();
  state.counter += 1;
  const session: MockSession = {
    id: `sess-${state.counter}`,
    token: `tok-${crypto.randomUUID()}`,
    nickname,
    teamCode,
    seed: state.counter * 7919,
    round: 1,
    decisions: {},
    events: {},
  };
  state.sessions[session.id] = session;
  save(state);
  return session;
}

export function nextFor(id: string, token: string | null) {
  const s = authed(id, token);
  const cur = currentItem(s);
  if (!cur) return { round: s.round, done: true as const, item: null };
  const bill: Bill = billOf(cur.item.claim);
  return {
    round: s.round,
    done: false as const,
    item: {
      item_id: cur.item.itemId,
      position: cur.position,
      total: cur.total,
      round: s.round,
      bill,
      summary: cur.item.summary,
    },
  };
}

export function recordEvents(id: string, token: string | null, itemId: string, events: ReviewEvent[]) {
  const s = authed(id, token);
  const cur = currentItem(s);
  if (!cur || cur.item.itemId !== itemId) {
    throw new MockHttpError(409, 'invalid_round_state', 'Not allowed at this point in the round');
  }
  s.events[itemId] = [...(s.events[itemId] ?? []), ...events];
  persist(s);
  return { accepted: events.length };
}

export function recordDecision(
  id: string,
  token: string | null,
  body: { itemId: string; decision: DecisionKind; flaggedField: Section | null; durationMs: number },
) {
  const s = authed(id, token);
  const cur = currentItem(s);
  if (!cur || cur.item.itemId !== body.itemId) {
    throw new MockHttpError(409, 'invalid_round_state', 'Not allowed at this point in the round');
  }
  s.decisions[body.itemId] = {
    decision: body.decision,
    flaggedField: body.decision === 'flag' ? body.flaggedField : null,
    durationMs: body.durationMs,
  };
  persist(s);
  const remaining = itemsFor(s, s.round).filter((it) => s.decisions[it.itemId] === undefined).length;
  return { recorded: true, remaining };
}

export function resultsFor(id: string, token: string | null, round: number): Results {
  const s = authed(id, token);
  if (round !== 1 && round !== 2) throw new MockHttpError(422, 'validation_failed', 'Validation failed');
  if (round === 2 && s.round !== 2) {
    throw new MockHttpError(409, 'invalid_round_state', 'Not allowed at this point in the round');
  }
  if (!isRoundComplete(s, round)) {
    throw new MockHttpError(409, 'invalid_round_state', 'Not allowed at this point in the round');
  }
  return score(s, round);
}

export function startRoundTwo(id: string, token: string | null) {
  const s = authed(id, token);
  if (!isRoundComplete(s, 1)) {
    throw new MockHttpError(409, 'invalid_round_state', 'Not allowed at this point in the round');
  }
  if (s.round !== 2) {
    s.round = 2;
    persist(s);
  }
  return { round: 2 as const, total: itemsFor(s, 2).length };
}

function explain(events: ReviewEvent[], decision: StoredDecision, planted: Planted | null) {
  if (!planted) return { miss_probability: null, reasons: [] as Reason[] };
  const billOpened = events.some((e) => e.type === 'bill_opened');
  const sectionOpened = events.some((e) => e.type === 'section_opened' && e.target === planted.field);
  const reasons: Reason[] = [];
  let logit = -0.4;
  if (!billOpened) {
    reasons.push({ feature: 'bill_opened', label: 'Bill not opened', contribution: 1.1 });
    logit += 1.1;
  } else if (!sectionOpened) {
    reasons.push({ feature: 'section_opened', label: 'Opened the bill but not the section with the error', contribution: 0.7 });
    logit += 0.7;
  } else {
    reasons.push({ feature: 'section_opened', label: 'Opened the section with the error', contribution: -0.9 });
    logit -= 0.9;
  }
  if (decision.durationMs < 6000) {
    reasons.push({ feature: 'time_ratio', label: 'Faster than a careful read', contribution: 0.6 });
    logit += 0.6;
  } else {
    reasons.push({ feature: 'time_ratio', label: 'Took time over this claim', contribution: -0.4 });
    logit -= 0.4;
  }
  return { miss_probability: Math.round((1 / (1 + Math.exp(-logit))) * 100) / 100, reasons };
}

export function replayFor(id: string, token: string | null, itemId: string): Replay {
  const s = authed(id, token);
  const round: 1 | 2 = ROUND1_CLAIMS.some((c) => c.id === itemId) ? 1 : 2;
  const item = itemsFor(s, round).find((it) => it.itemId === itemId);
  if (!item) throw new MockHttpError(404, 'not_found', 'Not found');
  if (round === 2 && s.round !== 2) throw new MockHttpError(404, 'not_found', 'Not found');
  if (!isRoundComplete(s, round)) {
    throw new MockHttpError(409, 'invalid_round_state', 'Not allowed at this point in the round');
  }
  const d = s.decisions[itemId] as StoredDecision;
  const events = [...(s.events[itemId] ?? [])].sort((a, b) => a.t_ms - b.t_ms);
  const { miss_probability, reasons } = explain(events, d, item.planted);
  return {
    item_id: itemId,
    bill: billOf(item.claim),
    summary: item.summary,
    events,
    decision: d.decision,
    flagged_field: d.flaggedField,
    outcome: outcomeOf(item.planted, d),
    planted: item.planted,
    miss_probability,
    reasons,
    model_version: modelVersionFor(item.planted),
  };
}

// ---------- team pairing ----------
export function pairsFor(code: string): Pairs {
  const sessions = Object.values(load().sessions).filter(
    (s) => s.teamCode === code && isRoundComplete(s, 1),
  );
  if (!/^[A-Z0-9]{4,12}$/.test(code) || Object.values(load().sessions).every((s) => s.teamCode !== code)) {
    throw new MockHttpError(404, 'not_found', 'Not found');
  }
  const reviewers = sessions.map((s, i) => {
    const r = score(s, 1);
    return {
      reviewer_id: `reviewer-${i + 1}`,
      nickname: s.nickname,
      caught_types: r.by_type.filter((t) => t.caught > 0).map((t) => t.error_type),
    };
  });
  if (reviewers.length < 2) return { reviewers, best_pair: null };

  let best: { a: number; b: number; covered: number } | null = null;
  for (let i = 0; i < reviewers.length; i++) {
    for (let j = i + 1; j < reviewers.length; j++) {
      const union = new Set([...(reviewers[i]?.caught_types ?? []), ...(reviewers[j]?.caught_types ?? [])]);
      if (!best || union.size > best.covered) best = { a: i, b: j, covered: union.size };
    }
  }
  const a = reviewers[best?.a ?? 0];
  const b = reviewers[best?.b ?? 1];
  if (!best || !a || !b) return { reviewers, best_pair: null };
  return {
    reviewers,
    best_pair: {
      a: a.reviewer_id,
      b: b.reviewer_id,
      coverage: rate(best.covered, ERROR_TYPES.length),
      by_type: ERROR_TYPES.map((type) => ({
        error_type: type,
        covered_by: [
          ...(a.caught_types.includes(type) ? (['a'] as const) : []),
          ...(b.caught_types.includes(type) ? (['b'] as const) : []),
        ],
      })),
    },
  };
}

// ---------- homepage challenge ----------
export function challenge() {
  const made = plant(CHALLENGE_CLAIM, 'swapped_digits', 1);
  return {
    challenge_id: CHALLENGE_ID,
    bill: billOf(CHALLENGE_CLAIM),
    summary: (made ? made.summary : genuineSummary(CHALLENGE_CLAIM)) as Summary,
  };
}

export function answerChallenge(challengeId: string, decision: string) {
  if (challengeId !== CHALLENGE_ID) throw new MockHttpError(404, 'not_found', 'Not found');
  if (decision !== 'approve' && decision !== 'flag') {
    throw new MockHttpError(422, 'validation_failed', 'Validation failed');
  }
  const made = plant(CHALLENGE_CLAIM, 'swapped_digits', 1);
  return { correct: decision === 'flag', planted: made ? made.planted : null };
}

import { delay, http, HttpResponse } from 'msw';
import { config } from '../config';
import {
  answerChallenge,
  challenge,
  createSession,
  MockHttpError,
  nextFor,
  pairsFor,
  recordDecision,
  recordEvents,
  replayFor,
  resultsFor,
  startRoundTwo,
} from './db';
import { SECTIONS } from '../api/types';
import type { DecisionKind, EventType, ReviewEvent, Section } from '../api/types';

const base = config.apiUrl;

/** Set by tests (or the browser entry) to simulate a slow real server. */
export const mockSettings = { latencyMs: 0 };

const EVENT_TYPES: readonly EventType[] = [
  'item_shown',
  'bill_opened',
  'section_opened',
  'summary_scrolled',
  'decision_made',
];

function problem(status: number, code: string, message: string) {
  return HttpResponse.json({ code, message }, { status });
}

const invalid = () => problem(422, 'validation_failed', 'Validation failed');

async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return typeof body === 'object' && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function token(request: Request): string | null {
  return request.headers.get('X-Session-Token');
}

/** Wraps a handler so MockHttpError becomes a real HTTP error response. */
async function guard(run: () => Response | Promise<Response>): Promise<Response> {
  if (mockSettings.latencyMs > 0) await delay(mockSettings.latencyMs);
  try {
    return await run();
  } catch (e) {
    if (e instanceof MockHttpError) return problem(e.status, e.code, e.message);
    throw e;
  }
}

function parseEvents(raw: unknown): ReviewEvent[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 100) return null;
  const out: ReviewEvent[] = [];
  for (const e of raw as unknown[]) {
    if (typeof e !== 'object' || e === null) return null;
    const o = e as Record<string, unknown>;
    if (!EVENT_TYPES.includes(o.type as EventType)) return null;
    if (typeof o.t_ms !== 'number' || !Number.isInteger(o.t_ms) || o.t_ms < 0) return null;
    if (o.target !== undefined && !SECTIONS.includes(o.target as Section)) return null;
    out.push({ type: o.type as EventType, t_ms: o.t_ms, ...(o.target ? { target: o.target as Section } : {}) });
  }
  return out;
}

export const handlers = [
  http.get(`${base}/health`, () => guard(() => HttpResponse.json({ status: 'ok', version: '0.1.0-mock' }))),

  http.get(`${base}/challenge`, () => guard(() => HttpResponse.json(challenge()))),

  http.post(`${base}/challenge/answer`, ({ request }) =>
    guard(async () => {
      const body = await readJson(request);
      if (!body || typeof body.challenge_id !== 'string') return invalid();
      return HttpResponse.json(answerChallenge(body.challenge_id, String(body.decision)));
    }),
  ),

  http.post(`${base}/sessions`, ({ request }) =>
    guard(async () => {
      const body = await readJson(request);
      if (!body) return invalid();
      const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
      if (nickname.length < 1 || nickname.length > 20) return invalid();
      let team: string | null = null;
      // The contract allows a string matching the pattern, or null. "" is not allowed.
      if (body.team_code !== undefined && body.team_code !== null) {
        if (typeof body.team_code !== 'string' || !/^[A-Z0-9]{4,12}$/.test(body.team_code)) return invalid();
        team = body.team_code;
      }
      if (Object.keys(body).some((k) => k !== 'nickname' && k !== 'team_code')) return invalid();
      const s = createSession(nickname, team);
      return HttpResponse.json({ session_id: s.id, token: s.token, round: 1, total: 10 }, { status: 201 });
    }),
  ),

  http.get(`${base}/sessions/:id/next`, ({ request, params }) =>
    guard(() => HttpResponse.json(nextFor(String(params.id), token(request)))),
  ),

  http.post(`${base}/sessions/:id/events`, ({ request, params }) =>
    guard(async () => {
      const body = await readJson(request);
      const events = body ? parseEvents(body.events) : null;
      if (!body || typeof body.item_id !== 'string' || !events) return invalid();
      return HttpResponse.json(
        recordEvents(String(params.id), token(request), body.item_id, events),
        { status: 202 },
      );
    }),
  ),

  http.post(`${base}/sessions/:id/decisions`, ({ request, params }) =>
    guard(async () => {
      const body = await readJson(request);
      if (!body || typeof body.item_id !== 'string') return invalid();
      const decision = body.decision as DecisionKind;
      if (decision !== 'approve' && decision !== 'flag') return invalid();
      if (typeof body.duration_ms !== 'number' || body.duration_ms < 0) return invalid();
      let flagged: Section | null = null;
      if (decision === 'flag') {
        if (!SECTIONS.includes(body.flagged_field as Section)) return invalid();
        flagged = body.flagged_field as Section;
      } else if (body.flagged_field !== undefined) {
        return invalid(); // approve must leave flagged_field out completely; null is rejected too
      }
      const allowed = decision === 'flag' ? ['item_id', 'decision', 'flagged_field', 'duration_ms'] : ['item_id', 'decision', 'duration_ms'];
      if (Object.keys(body).some((k) => !allowed.includes(k))) return invalid();
      return HttpResponse.json(
        recordDecision(String(params.id), token(request), {
          itemId: body.item_id,
          decision,
          flaggedField: flagged,
          durationMs: body.duration_ms,
        }),
      );
    }),
  ),

  http.get(`${base}/sessions/:id/results`, ({ request, params }) =>
    guard(() => {
      const round = Number(new URL(request.url).searchParams.get('round'));
      return HttpResponse.json(resultsFor(String(params.id), token(request), round));
    }),
  ),

  http.get(`${base}/sessions/:id/items/:itemId/replay`, ({ request, params }) =>
    guard(() => HttpResponse.json(replayFor(String(params.id), token(request), String(params.itemId)))),
  ),

  http.post(`${base}/sessions/:id/round-two`, ({ request, params }) =>
    guard(() => HttpResponse.json(startRoundTwo(String(params.id), token(request)), { status: 201 })),
  ),

  http.get(`${base}/teams/:code/pairs`, ({ params }) =>
    guard(() => HttpResponse.json(pairsFor(String(params.code)))),
  ),
];


import { apiClient } from './client';
import { ApiError, NetworkError } from './errors';
import type {
  Challenge,
  ChallengeAnswer,
  DecisionKind,
  DecisionRecorded,
  DecisionRequest,
  Health,
  NextItem,
  Pairs,
  Replay,
  Results,
  ReviewEvent,
  RoundStarted,
  Section,
  Session,
} from './types';

interface Wrapped<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

async function unwrap<T>(call: Promise<Wrapped<T>>): Promise<T> {
  let result: Wrapped<T>;
  try {
    result = await call;
  } catch (e) {
    // The leak guard throws its own error type, which must pass through untouched.
    if (e instanceof Error && e.name === 'LeakGuardError') throw e;
    throw new NetworkError(e);
  }
  if (result.response.ok && result.data !== undefined) return result.data;
  const err = result.error as { code?: string; message?: string } | undefined;
  throw new ApiError(
    result.response.status,
    err?.code ?? 'unknown_error',
    err?.message ?? `Request failed (${result.response.status})`,
  );
}

export const api = {
  getHealth: (): Promise<Health> => unwrap(apiClient.GET('/health')),

  getChallenge: (): Promise<Challenge> => unwrap(apiClient.GET('/challenge')),

  answerChallenge: (challengeId: string, decision: DecisionKind): Promise<ChallengeAnswer> =>
    unwrap(
      apiClient.POST('/challenge/answer', {
        body: { challenge_id: challengeId, decision },
      }),
    ),

  createSession: async (nickname: string, teamCode?: string | null): Promise<Session> => {
    // Trim, and never send a blank nickname. An empty team code is sent as null, never as "".
    const name = nickname.trim();
    if (name === '') throw new Error('A nickname is required');
    const code = teamCode?.trim() ? teamCode.trim() : null;
    return await unwrap(apiClient.POST('/sessions', { body: { nickname: name, team_code: code } }));
  },

  getNext: (sessionId: string): Promise<NextItem> =>
    unwrap(apiClient.GET('/sessions/{id}/next', { params: { path: { id: sessionId } } })),

  recordEvents: (sessionId: string, itemId: string, events: ReviewEvent[]) =>
    unwrap(
      apiClient.POST('/sessions/{id}/events', {
        params: { path: { id: sessionId } },
        body: { item_id: itemId, events },
      }),
    ),

  recordDecision: async (
    sessionId: string,
    itemId: string,
    decision: DecisionKind,
    durationMs: number,
    flaggedField?: Section,
  ): Promise<DecisionRecorded> => {
    // Approve: flagged_field is left out completely (null is rejected). Flag: it is required.
    if (decision === 'flag' && !flaggedField) throw new Error('A flagged claim needs the section that is wrong');
    const body: DecisionRequest =
      decision === 'flag' && flaggedField
        ? { item_id: itemId, decision: 'flag', flagged_field: flaggedField, duration_ms: durationMs }
        : { item_id: itemId, decision: 'approve', duration_ms: durationMs };
    return await unwrap(
      apiClient.POST('/sessions/{id}/decisions', { params: { path: { id: sessionId } }, body }),
    );
  },

  getResults: (sessionId: string, round: 1 | 2): Promise<Results> =>
    unwrap(
      apiClient.GET('/sessions/{id}/results', {
        params: { path: { id: sessionId }, query: { round } },
      }),
    ),

  getReplay: (sessionId: string, itemId: string): Promise<Replay> =>
    unwrap(
      apiClient.GET('/sessions/{id}/items/{item_id}/replay', {
        params: { path: { id: sessionId, item_id: itemId } },
      }),
    ),

  startRoundTwo: (sessionId: string): Promise<RoundStarted> =>
    unwrap(apiClient.POST('/sessions/{id}/round-two', { params: { path: { id: sessionId } } })),

  getPairs: (teamCode: string): Promise<Pairs> =>
    unwrap(apiClient.GET('/teams/{code}/pairs', { params: { path: { code: teamCode } } })),
};

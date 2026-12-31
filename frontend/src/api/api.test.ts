import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../mocks/server';
import { saveSession } from '../session/sessionStore';
import { api } from './endpoints';
import { ApiError, LeakGuardError, NetworkError } from './errors';
import { containsForbiddenKey } from './client';
import { shouldRetry } from '../queryClient';

const base = 'http://api.test/api/v1';

describe('API client', () => {
  it('reads the challenge through the typed client', async () => {
    const c = await api.getChallenge();
    expect(c.challenge_id).toBeTruthy();
    expect(c.bill.total_amount).toBeGreaterThan(0);
  });

  it('sends the session token as X-Session-Token for session routes only', async () => {
    let seen: string | null = 'unset';
    let challengeSeen: string | null = 'unset';
    server.use(
      http.get(`${base}/sessions/:id/next`, ({ request }) => {
        seen = request.headers.get('X-Session-Token');
        return HttpResponse.json({ done: true, item: null });
      }),
      http.get(`${base}/challenge`, ({ request }) => {
        challengeSeen = request.headers.get('X-Session-Token');
        return HttpResponse.json({});
      }),
    );
    saveSession({ sessionId: 'sess-1', token: 'secret-token', round: 1, nickname: 'Heron', teamCode: null });
    await api.getNext('sess-1');
    await api.getChallenge().catch(() => undefined);
    expect(seen).toBe('secret-token');
    expect(challengeSeen).toBeNull();
  });

  it('does not send a token that belongs to a different session', async () => {
    let seen: string | null = 'unset';
    server.use(
      http.get(`${base}/sessions/:id/next`, ({ request }) => {
        seen = request.headers.get('X-Session-Token');
        return HttpResponse.json({ done: true, item: null });
      }),
    );
    saveSession({ sessionId: 'sess-1', token: 'secret-token', round: 1, nickname: 'Heron', teamCode: null });
    await api.getNext('sess-2');
    expect(seen).toBeNull();
  });

  it('turns an error status into an ApiError with the server code', async () => {
    server.use(http.get(`${base}/sessions/:id/results`, () =>
      HttpResponse.json({ code: 'invalid_round_state', message: 'Not allowed' }, { status: 409 }),
    ));
    await expect(api.getResults('sess-1', 1)).rejects.toMatchObject({ status: 409, code: 'invalid_round_state' });
    await expect(api.getResults('sess-1', 1)).rejects.toBeInstanceOf(ApiError);
  });

  it('turns a dropped connection into a NetworkError', async () => {
    server.use(http.get(`${base}/challenge`, () => HttpResponse.error()));
    await expect(api.getChallenge()).rejects.toBeInstanceOf(NetworkError);
  });
});

describe('leak guard (planted answers must never reach the browser during a round)', () => {
  it('detects forbidden keys at any depth', () => {
    expect(containsForbiddenKey({ item: { bill: {}, planted: null } })).toBe(true);
    expect(containsForbiddenKey([{ a: { error_type: 'x' } }])).toBe(true);
    expect(containsForbiddenKey({ done: false, item: { item_id: 'a', summary: { patient: 'x' } } })).toBe(false);
  });

  it('rejects a /next response that carries planted information', async () => {
    server.use(
      http.get(`${base}/sessions/:id/next`, () =>
        HttpResponse.json({ done: false, item: { item_id: 'i', planted: { field: 'amounts' } } }),
      ),
    );
    await expect(api.getNext('sess-1')).rejects.toBeInstanceOf(LeakGuardError);
  });

  it('rejects a /decisions response that reveals the answer', async () => {
    server.use(
      http.post(`${base}/sessions/:id/decisions`, () =>
        HttpResponse.json({ recorded: true, remaining: 3, planted: null }),
      ),
    );
    await expect(api.recordDecision('sess-1', 'item-1', 'approve', 1000)).rejects.toBeInstanceOf(LeakGuardError);
  });

  it('allows planted information on results, which only exist after a round ends', async () => {
    server.use(
      http.get(`${base}/sessions/:id/results`, () =>
        HttpResponse.json({ session_id: 's', round: 1, items: [{ planted: null }], by_type: [] }),
      ),
    );
    await expect(api.getResults('s', 1)).resolves.toBeTruthy();
  });
});

describe('retry policy', () => {
  it('retries network faults and server errors but not client errors', () => {
    expect(shouldRetry(0, new NetworkError())).toBe(true);
    expect(shouldRetry(0, new ApiError(503, 'x', 'x'))).toBe(true);
    expect(shouldRetry(2, new NetworkError())).toBe(false);
    expect(shouldRetry(0, new ApiError(409, 'x', 'x'))).toBe(false);
    expect(shouldRetry(0, new ApiError(404, 'x', 'x'))).toBe(false);
    expect(shouldRetry(0, new LeakGuardError())).toBe(false);
  });
});

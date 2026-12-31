import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { server } from '../mocks/server';
import { saveSession } from '../session/sessionStore';
import { api } from './endpoints';
import { ApiError, isServerUnavailable, LeakGuardError, NetworkError } from './errors';
import { containsForbiddenKey } from './client';
import { retryDelay, shouldRetry, WAKE_BUDGET_MS, wakeRetryLimit } from '../queryClient';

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

describe('server unavailable (502, 503, 504, no answer)', () => {
  it('is true for a network failure and for 502, 503 and 504', () => {
    expect(isServerUnavailable(new NetworkError())).toBe(true);
    for (const status of [502, 503, 504]) expect(isServerUnavailable(new ApiError(status, 'x', 'x'))).toBe(true);
  });

  it('is false for a 500, for client errors and for anything else (failure case)', () => {
    for (const status of [400, 401, 404, 409, 422, 429, 500, 501]) {
      expect(isServerUnavailable(new ApiError(status, 'x', 'x'))).toBe(false);
    }
    expect(isServerUnavailable(new LeakGuardError())).toBe(false);
    expect(isServerUnavailable(new Error('boom'))).toBe(false);
    expect(isServerUnavailable(undefined)).toBe(false);
  });
});

describe('retry policy', () => {
  it('waits 1 s, 2 s, then 4 s between tries', () => {
    expect([0, 1, 2, 3, 10].map(retryDelay)).toEqual([1000, 2000, 4000, 4000, 4000]);
  });

  it('keeps trying for about a minute (never longer) while the server is unreachable or waking up', () => {
    const limit = wakeRetryLimit();
    let waited = 0;
    for (let n = 0; n < limit; n++) waited += retryDelay(n);
    expect(WAKE_BUDGET_MS).toBe(60_000);
    expect(waited).toBeLessThanOrEqual(WAKE_BUDGET_MS);
    expect(waited).toBeGreaterThan(WAKE_BUDGET_MS - 4000); // the next wait would not have fit
  });

  it.each([502, 503, 504])('retries a %i until the minute is used up, then gives up', (status) => {
    const error = new ApiError(status, 'x', 'x');
    const limit = wakeRetryLimit();
    expect(shouldRetry(0, error)).toBe(true);
    expect(shouldRetry(limit - 1, error)).toBe(true);
    expect(shouldRetry(limit, error)).toBe(false);
  });

  it('retries a network failure the same way', () => {
    const limit = wakeRetryLimit();
    expect(shouldRetry(5, new NetworkError())).toBe(true);
    expect(shouldRetry(limit, new NetworkError())).toBe(false);
  });

  it('does not wait a minute for a server that cannot wake up because the browser is offline', () => {
    const spy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      expect(shouldRetry(0, new NetworkError())).toBe(true);
      expect(shouldRetry(2, new NetworkError())).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it('tries another server fault, such as a 500, only twice (failure case)', () => {
    expect(shouldRetry(0, new ApiError(500, 'x', 'x'))).toBe(true);
    expect(shouldRetry(1, new ApiError(500, 'x', 'x'))).toBe(true);
    expect(shouldRetry(2, new ApiError(500, 'x', 'x'))).toBe(false);
  });

  it('never retries a clear "no" (4xx) or a response that leaked planted info (failure case)', () => {
    expect(shouldRetry(0, new ApiError(409, 'x', 'x'))).toBe(false);
    expect(shouldRetry(0, new ApiError(404, 'x', 'x'))).toBe(false);
    expect(shouldRetry(0, new ApiError(429, 'x', 'x'))).toBe(false);
    expect(shouldRetry(0, new LeakGuardError())).toBe(false);
  });
});

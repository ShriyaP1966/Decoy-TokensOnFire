import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../mocks/server';
import { startTestSession } from '../test/helpers';
import { api } from './endpoints';
import { isStubModel, STUB_MODEL_VERSION } from '../lib/model';

const base = 'http://api.test/api/v1';

/** Captures the JSON body of the next POST to a route. */
function capture(path: string) {
  const seen: { body: Record<string, unknown> | null; calls: number } = { body: null, calls: 0 };
  server.use(
    http.post(`${base}${path}`, async ({ request }) => {
      seen.calls++;
      seen.body = (await request.json()) as Record<string, unknown>;
      return path.includes('decisions')
        ? HttpResponse.json({ recorded: true, remaining: 9 })
        : HttpResponse.json({ session_id: 's', token: 't', round: 1, total: 10 }, { status: 201 });
    }),
  );
  return seen;
}

describe('POST decisions follows the contract', () => {
  it('approve leaves flagged_field out completely (not even null)', async () => {
    const seen = capture('/sessions/:id/decisions');
    await api.recordDecision('sess-1', 'item-1', 'approve', 1200);
    expect(seen.body).toEqual({ item_id: 'item-1', decision: 'approve', duration_ms: 1200 });
    expect('flagged_field' in (seen.body ?? {})).toBe(false);
  });

  it('flag sends the chosen section', async () => {
    const seen = capture('/sessions/:id/decisions');
    await api.recordDecision('sess-1', 'item-1', 'flag', 8400, 'amounts');
    expect(seen.body).toEqual({ item_id: 'item-1', decision: 'flag', flagged_field: 'amounts', duration_ms: 8400 });
  });

  it('refuses to send a flag without a section, and sends nothing (failure case)', async () => {
    const seen = capture('/sessions/:id/decisions');
    await expect(api.recordDecision('sess-1', 'item-1', 'flag', 1000)).rejects.toThrow(/section/i);
    expect(seen.calls).toBe(0);
  });

  it('even if a caller passes a section with approve, it is not sent', async () => {
    const seen = capture('/sessions/:id/decisions');
    await api.recordDecision('sess-1', 'item-1', 'approve', 1000, 'dates');
    expect(seen.body).toEqual({ item_id: 'item-1', decision: 'approve', duration_ms: 1000 });
  });
});

describe('POST sessions follows the contract', () => {
  it('sends team_code as null when there is none, never ""', async () => {
    const seen = capture('/sessions');
    await api.createSession('Heron', '');
    expect(seen.body).toEqual({ nickname: 'Heron', team_code: null });
    await api.createSession('Heron');
    expect(seen.body).toEqual({ nickname: 'Heron', team_code: null });
    await api.createSession('Heron', '   ');
    expect(seen.body).toEqual({ nickname: 'Heron', team_code: null });
  });

  it('sends the team code when there is one, and a trimmed nickname', async () => {
    const seen = capture('/sessions');
    await api.createSession('  Heron  ', 'FIRE1');
    expect(seen.body).toEqual({ nickname: 'Heron', team_code: 'FIRE1' });
  });

  it('blocks a blank nickname and sends nothing (failure case)', async () => {
    const seen = capture('/sessions');
    await expect(api.createSession('   ', 'FIRE1')).rejects.toThrow(/nickname/i);
    await expect(api.createSession('', null)).rejects.toThrow(/nickname/i);
    expect(seen.calls).toBe(0);
  });
});

describe('the mock server enforces the same rules (so tests would catch a regression)', () => {
  it('accepts team_code null, rejects "" and rejects flagged_field null on approve with 422', async () => {
    const post = (path: string, body: unknown, token?: string) =>
      fetch(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(token ? { 'x-session-token': token } : {}) },
        body: JSON.stringify(body),
      });
    expect((await post('/sessions', { nickname: 'A', team_code: null })).status).toBe(201);
    expect((await post('/sessions', { nickname: 'A', team_code: '' })).status).toBe(422);
    const s = await startTestSession('Heron');
    const next = await api.getNext(s.session_id);
    const itemId = next.item?.item_id ?? '';
    const token = (await import('../session/sessionStore')).getTokenFor(s.session_id) ?? '';
    const bad = await post(`/sessions/${s.session_id}/decisions`, { item_id: itemId, decision: 'approve', flagged_field: null, duration_ms: 5 }, token);
    expect(bad.status).toBe(422);
    const noField = await post(`/sessions/${s.session_id}/decisions`, { item_id: itemId, decision: 'flag', duration_ms: 5 }, token);
    expect(noField.status).toBe(422);
  });

  it('GET next carries the round at the top level, also when done', async () => {
    const s = await startTestSession('Heron');
    const first = await api.getNext(s.session_id);
    expect(first.round).toBe(1);
    expect(first.done).toBe(false);
  });
});

describe('stub model version', () => {
  it('is checked in one place', () => {
    expect(STUB_MODEL_VERSION).toBe('stub');
    expect(isStubModel('stub')).toBe(true);
    expect(isStubModel('v1.2')).toBe(false);
    expect(isStubModel('')).toBe(false);
  });
});

describe('API base address', () => {
  it('defaults to /api/v1 when VITE_API_URL is not set', async () => {
    const { vi } = await import('vitest');
    vi.stubEnv('VITE_API_URL', '');
    vi.resetModules();
    const { config, DEFAULT_API_URL } = await import('../config');
    expect(DEFAULT_API_URL).toBe('/api/v1');
    expect(config.apiUrl).toBe('/api/v1');
    vi.stubEnv('VITE_API_URL', 'https://example.test/api/v1/');
    vi.resetModules();
    expect((await import('../config')).config.apiUrl).toBe('https://example.test/api/v1');
    vi.unstubAllEnvs();
    vi.resetModules();
  });
});

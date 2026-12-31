import { describe, expect, it } from 'vitest';
import { clearSession, getSession, getTokenFor, saveSession, setRound } from './sessionStore';

const s = { sessionId: 'sess-1', token: 'tok', round: 1 as const, nickname: 'Heron', teamCode: 'FIRE1' };

describe('session store', () => {
  it('keeps the session in sessionStorage, not localStorage', () => {
    saveSession(s);
    expect(sessionStorage.getItem('decoy.session')).toContain('sess-1');
    expect(localStorage.getItem('decoy.session')).toBeNull();
    expect(getSession()).toEqual(s);
  });

  it('only returns the token for the matching session id', () => {
    saveSession(s);
    expect(getTokenFor('sess-1')).toBe('tok');
    expect(getTokenFor('sess-2')).toBeNull();
  });

  it('updates the round and can be cleared', () => {
    saveSession(s);
    setRound(2);
    expect(getSession()?.round).toBe(2);
    clearSession();
    expect(getSession()).toBeNull();
  });

  it('ignores corrupted storage instead of crashing', () => {
    sessionStorage.setItem('decoy.session', '{not json');
    expect(getSession()).toBeNull();
    sessionStorage.setItem('decoy.session', JSON.stringify({ sessionId: 1 }));
    expect(getSession()).toBeNull();
  });
});

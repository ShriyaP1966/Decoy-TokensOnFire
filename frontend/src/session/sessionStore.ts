import { useSyncExternalStore } from 'react';

/**
 * The reviewer's session. Kept in sessionStorage only (cleared when the tab closes).
 * The token is never put in a URL, never logged, and never leaves this module
 * except as the X-Session-Token header.
 */
export interface StoredSession {
  sessionId: string;
  token: string;
  round: 1 | 2;
  nickname: string;
  teamCode: string | null;
}

const KEY = 'decoy.session';
const listeners = new Set<() => void>();
let memoryFallback: string | null = null;
let cache: { raw: string | null; value: StoredSession | null } = { raw: null, value: null };

function readRaw(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return memoryFallback;
  }
}

function writeRaw(value: string | null): void {
  try {
    if (value === null) sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, value);
  } catch {
    memoryFallback = value;
  }
  listeners.forEach((l) => l());
}

function isStoredSession(v: unknown): v is StoredSession {
  if (typeof v !== 'object' || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.sessionId === 'string' &&
    typeof o.token === 'string' &&
    (o.round === 1 || o.round === 2) &&
    typeof o.nickname === 'string' &&
    (o.teamCode === null || typeof o.teamCode === 'string')
  );
}

export function getSession(): StoredSession | null {
  const raw = readRaw();
  if (raw === cache.raw) return cache.value;
  let value: StoredSession | null = null;
  if (raw) {
    try {
      const parsed: unknown = JSON.parse(raw);
      value = isStoredSession(parsed) ? parsed : null;
    } catch {
      value = null;
    }
  }
  cache = { raw, value };
  return value;
}

export function saveSession(session: StoredSession): void {
  writeRaw(JSON.stringify(session));
}

export function setRound(round: 1 | 2): void {
  const s = getSession();
  if (s) saveSession({ ...s, round });
}

/** The server's own value for the team code is the one to trust (it can be null). */
export function setTeamCode(teamCode: string | null): void {
  const s = getSession();
  if (s && s.teamCode !== teamCode) saveSession({ ...s, teamCode });
}

export function clearSession(): void {
  writeRaw(null);
}

/** The token for a given session id, or null if the stored session is a different one. */
export function getTokenFor(sessionId: string): string | null {
  const s = getSession();
  return s && s.sessionId === sessionId ? s.token : null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSession(): StoredSession | null {
  return useSyncExternalStore(subscribe, getSession, () => null);
}

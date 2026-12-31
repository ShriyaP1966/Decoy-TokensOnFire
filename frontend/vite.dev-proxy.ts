/**
 * Development-only proxy for the API.
 *
 * Set DEV_API_PROXY_TARGET in .env.local to the backend's address WITHOUT /api/v1,
 * for example http://localhost:8000. The dev server then forwards /api/v1/* there, so the browser
 * only ever talks to http://localhost:5173 (no CORS needed) and VITE_API_URL can stay empty.
 *
 * This file is used by vite.config.ts for the dev server only. It is never part of the browser bundle.
 */
export const API_PREFIX = '/api/v1';

export interface ProxyEntry {
  target: string;
  changeOrigin: boolean;
}

export function devProxy(target: string | undefined): Record<string, ProxyEntry> | undefined {
  const value = (target ?? '').trim();
  if (value === '') return undefined;
  if (!/^https?:\/\/[^\s/]+/i.test(value)) {
    throw new Error(
      `DEV_API_PROXY_TARGET must be an address that starts with http:// or https://, for example http://localhost:8000 (got "${value}").`,
    );
  }
  const base = value.replace(/\/+$/, '');
  if (base.toLowerCase().endsWith(API_PREFIX)) {
    throw new Error(
      `DEV_API_PROXY_TARGET must NOT end with ${API_PREFIX}: the dev server adds it. Use ${base.slice(0, -API_PREFIX.length)} instead.`,
    );
  }
  return { [API_PREFIX]: { target: base, changeOrigin: true } };
}

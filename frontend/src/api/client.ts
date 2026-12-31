import createClient, { type Middleware } from 'openapi-fetch';
import { config } from '../config';
import { getTokenFor } from '../session/sessionStore';
import { LeakGuardError } from './errors';
import type { paths } from './schema';

/** Keys that identify planted-error information. They may only appear after a round ends. */
const FORBIDDEN_KEYS = new Set(['planted', 'error_type', 'true_value', 'shown_value', 'difficulty']);

/** Routes whose responses are used DURING a round and so must be free of planted info. */
const ROUND_ROUTES = new Set([
  '/sessions/{id}/next',
  '/sessions/{id}/events',
  '/sessions/{id}/decisions',
]);

export function containsForbiddenKey(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsForbiddenKey);
  if (value !== null && typeof value === 'object') {
    return Object.entries(value).some(([k, v]) => FORBIDDEN_KEYS.has(k) || containsForbiddenKey(v));
  }
  return false;
}

const leakGuard: Middleware = {
  async onResponse({ response, schemaPath }) {
    if (!ROUND_ROUTES.has(schemaPath) || !response.ok) return undefined;
    const body: unknown = await response
      .clone()
      .json()
      .catch(() => null);
    if (containsForbiddenKey(body)) throw new LeakGuardError();
    return undefined;
  },
};

export function createApiClient(baseUrl: string) {
  // Look up fetch on every call: tools like MSW replace globalThis.fetch after this client is created.
  const client = createClient<paths>({ baseUrl, fetch: (request) => globalThis.fetch(request) });

  client.use({
    onRequest({ request, params }) {
      const id = (params.path as { id?: string } | undefined)?.id;
      if (id) {
        const token = getTokenFor(id);
        if (token) request.headers.set('X-Session-Token', token);
      }
      return request;
    },
  });
  client.use(leakGuard);
  return client;
}

export const apiClient = createApiClient(config.apiUrl);

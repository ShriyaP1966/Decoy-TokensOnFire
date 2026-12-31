/** All runtime configuration. Nothing else in the app reads import.meta.env. */

/** Used when VITE_API_URL is not set: the API is served from the same address as the site. */
export const DEFAULT_API_URL = '/api/v1';

const fromEnv = (import.meta.env.VITE_API_URL ?? '').trim();

export const config = {
  /** Base address of the API, without a trailing slash. VITE_API_URL, or /api/v1 when it is not set. */
  apiUrl: (fromEnv || DEFAULT_API_URL).replace(/\/+$/, ''),
  /** Mocks can only ever run in development. Production builds drop this to false. */
  useMocks: import.meta.env.DEV && import.meta.env.VITE_USE_MOCKS === 'true',
} as const;

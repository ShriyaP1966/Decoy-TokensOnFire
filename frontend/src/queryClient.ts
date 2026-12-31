import { QueryClient } from '@tanstack/react-query';
import { ApiError, isServerUnavailable } from './api/errors';

/** How long a GET keeps trying, in total, while the server is unreachable or waking up (free servers sleep). */
export const WAKE_BUDGET_MS = 60_000;

/** Waits between tries: 1 s, 2 s, then 4 s each. */
export function retryDelay(failureCount: number): number {
  return Math.min(1000 * 2 ** failureCount, 4000);
}

/** How many retries fit in the budget when each one waits as above. */
export function wakeRetryLimit(budgetMs: number = WAKE_BUDGET_MS): number {
  let waited = 0;
  let retries = 0;
  while (waited + retryDelay(retries) <= budgetMs) {
    waited += retryDelay(retries);
    retries += 1;
  }
  return retries;
}

const WAKE_RETRIES = wakeRetryLimit();

/**
 * Which failed GET requests are tried again.
 * - server unreachable or waking up (no answer, 502, 503, 504): keep trying for about a minute
 * - any other server fault (for example 500): twice
 * - a clear "no" (4xx): never
 * Only queries use this. Mutations (creating a session, decisions, events) are never retried here.
 */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof Error && error.name === 'LeakGuardError') return false;
  if (isServerUnavailable(error)) {
    // A browser that knows it is offline will not wake anything up: show "You are offline" soon instead.
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return failureCount < 2;
    return failureCount < WAKE_RETRIES;
  }
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
}

interface Options {
  /** Tests turn retries off so failures show immediately. */
  retry?: false;
  /** Tests shorten the waits between tries. */
  retryDelay?: (failureCount: number) => number;
}

export function createQueryClient(options: Options = {}): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: options.retry ?? shouldRetry,
        retryDelay: options.retryDelay ?? retryDelay,
        refetchOnWindowFocus: false,
        staleTime: 0,
        // Try the request even if the browser thinks it is offline, so the page can show
        // "You are offline" instead of spinning forever.
        networkMode: 'always',
      },
      mutations: { retry: false, networkMode: 'always' },
    },
  });
}

import { QueryClient } from '@tanstack/react-query';
import { ApiError } from './api/errors';

/** Retry network problems and server faults a few times; never retry a clear "no" (4xx). */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
  if (error instanceof Error && error.name === 'LeakGuardError') return false;
  return failureCount < 2;
}

interface Options {
  /** Tests turn retries off so failures show immediately. */
  retry?: false;
}

export function createQueryClient(options: Options = {}): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: options.retry ?? shouldRetry,
        retryDelay: (n) => Math.min(1000 * 2 ** n, 4000),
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

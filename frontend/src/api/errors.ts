/** The server answered with an error status. */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** The request never got an answer (offline, server asleep, blocked). */
export class NetworkError extends Error {
  constructor(cause?: unknown) {
    super('Could not reach the server', { cause });
    this.name = 'NetworkError';
  }
}

/**
 * A response that must never contain planted-error information did contain some.
 * The response is thrown away without being shown or logged.
 */
export class LeakGuardError extends Error {
  constructor() {
    super('The server sent information that is not allowed during a round');
    this.name = 'LeakGuardError';
  }
}

export function isApiError(e: unknown, status?: number): e is ApiError {
  return e instanceof ApiError && (status === undefined || e.status === status);
}

/**
 * The server is not reachable or is still waking up: the request got no answer at all, or a gateway
 * answered 502, 503 or 504. (A 502 sent without CORS headers also reaches the browser as "no answer".)
 * A 500 is NOT this: that is the server itself failing.
 */
export function isServerUnavailable(e: unknown): boolean {
  if (e instanceof NetworkError) return true;
  return e instanceof ApiError && (e.status === 502 || e.status === 503 || e.status === 504);
}

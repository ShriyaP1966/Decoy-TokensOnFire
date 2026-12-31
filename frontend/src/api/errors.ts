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

import type { UseQueryResult } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { ApiError, isServerUnavailable } from '../api/errors';
import { useOnline, useSlow } from '../lib/hooks';
import { SERVER_UNAVAILABLE } from '../lib/serverStatus';
import { BirdLoader } from './BirdLoader';

export function LoadingState({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="state" role="status" data-testid="loading">
      <p>{label}…</p>
    </div>
  );
}

/**
 * Shown when the server has not answered after about 4 seconds, and straight away while a request is being
 * retried because the server is unreachable or waking up (free servers sleep).
 */
export function WakingUpState() {
  return (
    <div className="state" role="status" data-testid="waking-up">
      <BirdLoader label="Waking up the server" />
      <h2 className="h2">Waking up the server</h2>
      <p>This can take up to a minute. You do not need to do anything.</p>
    </div>
  );
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="state" data-testid="empty">
      <h2 className="h2">{title}</h2>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function ErrorState({
  title,
  children,
  onRetry,
  action,
}: {
  title: string;
  children?: ReactNode;
  onRetry?: () => void;
  action?: ReactNode;
}) {
  return (
    <div className="state" role="alert" data-testid="error-state">
      <h2 className="h2">{title}</h2>
      {children && <p>{children}</p>}
      <div className="state__actions">
        {onRetry && (
          <button type="button" className="btn btn--primary" onClick={onRetry}>
            Try again
          </button>
        )}
        {action}
      </div>
    </div>
  );
}

/** A plain-words explanation for any error. Pages can override specific statuses first. */
export function DefaultError({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const online = useOnline();
  if (!online) {
    return (
      <ErrorState title="You are offline" onRetry={onRetry}>
        Check your connection. Nothing is lost: your progress is saved on the server.
      </ErrorState>
    );
  }
  if (isServerUnavailable(error)) {
    return (
      <ErrorState title="Cannot reach the server" onRetry={onRetry}>
        {SERVER_UNAVAILABLE} Try again in a moment.
      </ErrorState>
    );
  }
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return (
        <ErrorState title="Too many requests" onRetry={onRetry}>
          Please wait a few seconds and try again.
        </ErrorState>
      );
    }
    if (error.status === 401) {
      return (
        <ErrorState title="Your session is no longer valid" action={<a className="btn" href="/start">Start again</a>}>
          Sessions end when the browser tab is closed.
        </ErrorState>
      );
    }
    if (error.status === 404) {
      return <ErrorState title="We could not find that">It may have been removed, or the link may be wrong.</ErrorState>;
    }
  }
  return (
    <ErrorState title="Something went wrong" onRetry={onRetry}>
      Please try again. If it keeps happening, reload the page.
    </ErrorState>
  );
}

interface QueryStateProps<T> {
  query: UseQueryResult<T>;
  loadingLabel?: string;
  /** Return a node to handle a specific error yourself, or undefined for the default. */
  onError?: (error: unknown) => ReactNode | undefined;
  children: (data: T) => ReactNode;
}

/** One place for loading, slow-wake-up, offline and error states. */
export function QueryState<T>({ query, loadingLabel, onError, children }: QueryStateProps<T>) {
  const slow = useSlow(query.isPending);
  // The server is unreachable or waking up and the request is being tried again (for up to about a minute):
  // say so right away, whether this is the first load, a refetch, or "Try again" after an error.
  if (query.isFetching && query.failureCount > 0 && isServerUnavailable(query.failureReason)) return <WakingUpState />;
  if (query.isPending) return slow ? <WakingUpState /> : <LoadingState label={loadingLabel} />;
  if (query.isError && query.isFetching) {
    // "Try again" was pressed: show progress instead of the old error until the first answer comes back.
    return isServerUnavailable(query.error) ? <WakingUpState /> : <LoadingState label={loadingLabel} />;
  }
  if (query.isError) {
    const custom = onError?.(query.error);
    if (custom !== undefined) return <>{custom}</>;
    return <DefaultError error={query.error} onRetry={() => void query.refetch()} />;
  }
  return <>{children(query.data)}</>;
}

import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api } from '../api/endpoints';
import { server } from '../mocks/server';
import { createQueryClient, wakeRetryLimit } from '../queryClient';
import { QueryState } from './QueryState';

const base = 'http://api.test/api/v1';

function Page() {
  const query = useQuery({ queryKey: ['health'], queryFn: api.getHealth });
  return (
    <QueryState query={query} loadingLabel="Loading health">
      {(health) => <p data-testid="data">status {health.status}</p>}
    </QueryState>
  );
}

function show(retryDelayMs: number) {
  const queryClient = createQueryClient({ retryDelay: () => retryDelayMs });
  return render(
    <QueryClientProvider client={queryClient}>
      <Page />
    </QueryClientProvider>,
  );
}

/** Answers `failures` times with `fail`, then with a healthy answer. Returns the number of requests so far. */
function failThenRecover(failures: number, fail: () => Response) {
  let calls = 0;
  server.use(
    http.get(`${base}/health`, () => {
      calls++;
      return calls <= failures ? fail() : HttpResponse.json({ status: 'ok', version: '1' });
    }),
  );
  return () => calls;
}

const unavailable = (status: number) => () => HttpResponse.json({ code: 'unavailable', message: 'x' }, { status });

describe('a GET while the server is unreachable or waking up', () => {
  it.each([502, 503, 504])(
    'a %i shows "Waking up the server. This can take up to a minute." straight away, retries by itself, then shows the page',
    async (status) => {
      const calls = failThenRecover(3, unavailable(status));
      show(100);
      const waking = await screen.findByTestId('waking-up');
      expect(waking).toHaveTextContent('Waking up the server');
      expect(waking).toHaveTextContent('This can take up to a minute.');
      expect(screen.queryByTestId('error-state')).not.toBeInTheDocument();
      expect(await screen.findByTestId('data')).toHaveTextContent('status ok');
      expect(calls()).toBe(4); // 3 failures + the answer, with no button pressed
      expect(screen.queryByTestId('waking-up')).not.toBeInTheDocument();
    },
  );

  it('a request that gets no answer at all is retried the same way', async () => {
    let calls = 0;
    server.use(
      http.get(`${base}/health`, () => {
        calls++;
        return calls <= 2 ? HttpResponse.error() : HttpResponse.json({ status: 'ok', version: '1' });
      }),
    );
    show(100);
    expect(await screen.findByTestId('waking-up')).toBeInTheDocument();
    expect(await screen.findByTestId('data')).toBeInTheDocument();
    expect(calls).toBe(3);
  });

  it('gives up after the minute is used up and shows a clear error with Try again (failure case)', async () => {
    const calls = failThenRecover(Number.POSITIVE_INFINITY, unavailable(503));
    show(1);
    const error = await screen.findByTestId('error-state', undefined, { timeout: 8000 });
    expect(error).toHaveTextContent('Cannot reach the server');
    expect(error).toHaveTextContent('The server is not reachable or is still waking up.');
    expect(error).not.toHaveTextContent(/something went wrong/i);
    expect(within(error).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByTestId('waking-up')).not.toBeInTheDocument();
    expect(calls()).toBe(1 + wakeRetryLimit());
  });

  it('Try again waits and retries once more, and shows the page when the server is back', async () => {
    let up = false;
    let calls = 0;
    server.use(
      http.get(`${base}/health`, () => {
        calls++;
        return up ? HttpResponse.json({ status: 'ok', version: '1' }) : HttpResponse.json({ code: 'unavailable', message: 'x' }, { status: 503 });
      }),
    );
    show(1);
    await screen.findByTestId('error-state', undefined, { timeout: 8000 });
    const before = calls;
    up = true;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('data')).toHaveTextContent('status ok');
    expect(calls).toBeGreaterThan(before);
  });

  it('a 500 is not "waking up": tried twice more, then "Something went wrong" (failure case)', async () => {
    const calls = failThenRecover(Number.POSITIVE_INFINITY, () => HttpResponse.json({ code: 'internal', message: 'x' }, { status: 500 }));
    show(1);
    const error = await screen.findByTestId('error-state');
    expect(error).toHaveTextContent('Something went wrong');
    expect(screen.queryByTestId('waking-up')).not.toBeInTheDocument();
    expect(calls()).toBe(3);
  });

  it('a 404 is not retried at all (failure case)', async () => {
    const calls = failThenRecover(Number.POSITIVE_INFINITY, () => HttpResponse.json({ code: 'not_found', message: 'x' }, { status: 404 }));
    show(1);
    expect(await screen.findByText('We could not find that')).toBeInTheDocument();
    expect(calls()).toBe(1);
  });
});

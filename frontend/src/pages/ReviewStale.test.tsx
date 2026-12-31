import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it } from 'vitest';
import { api } from '../api/endpoints';
import { server } from '../mocks/server';
import { renderRoutes } from '../test/render';
import { startTestSession } from '../test/helpers';
import Review from './Review';

const base = 'http://api.test/api/v1';

/** A stand-in results page with the same "Play Round 2" step as the real one (start the round, then go to review). */
function ResultsStandIn({ id, go }: { id: string; go: () => void }) {
  return (
    <button
      type="button"
      onClick={() => {
        void api.startRoundTwo(id).then(go);
      }}
    >
      Play Round 2
    </button>
  );
}

async function answerAllButLast(sessionId: string) {
  for (;;) {
    const next = await api.getNext(sessionId);
    if (!next.item || next.item.position === next.item.total) return next.item;
    await api.recordDecision(sessionId, next.item.item_id, 'approve', 1000);
  }
}

describe('an old claim is never shown, clickable or sent events after a round ends', () => {
  afterEach(() => {
    server.events.removeAllListeners();
  });

  it('Round 2 starts on a fresh claim: the last Round 1 claim is not shown, not clickable, and gets no events', async () => {
    const s = await startTestSession('Heron');
    const last = await answerAllButLast(s.session_id);
    expect(last?.position).toBe(10);

    // Every request to the events and decisions routes, with the item it was for and what the server said.
    const sent: { route: string; itemId: string; status: number }[] = [];
    const bodies = new Map<string, Promise<{ item_id: string }>>();
    server.events.on('request:start', ({ request, requestId }) => {
      const url = new URL(request.url);
      if (request.method === 'POST' && /\/(events|decisions)$/.test(url.pathname)) {
        bodies.set(requestId, request.clone().json() as Promise<{ item_id: string }>);
      }
    });
    server.events.on('response:mocked', async ({ request, requestId, response }) => {
      const pending = bodies.get(requestId);
      if (!pending) return;
      const body = await pending;
      const route = new URL(request.url).pathname.endsWith('/events') ? 'events' : 'decisions';
      sent.push({ route, itemId: body.item_id, status: response.status });
    });

    // Round 1, last claim: bill opened, then decide. This leaves that claim in the page's cache.
    // eslint-disable-next-line prefer-const
    let routerRef: ReturnType<typeof renderRoutes>['router'];
    const routes = [
      { path: '/review/:id', element: <Review /> },
      {
        path: '/results/:id',
        element: <ResultsStandIn id={s.session_id} go={() => void routerRef.navigate(`/review/${s.session_id}`)} />,
      },
    ];
    const utils = renderRoutes(routes, [`/review/${s.session_id}`]);
    routerRef = utils.router;
    await screen.findByRole('heading', { name: 'Claim 10 of 10' });
    await userEvent.click(screen.getByRole('button', { name: 'Open original bill' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Play Round 2' }));

    // Slow down only the next request, so there is time to look at what is on screen while it is loading.
    server.use(
      http.get(`${base}/sessions/:id/next`, async ({ request, params }) => {
        await delay(400);
        const { nextFor } = await import('../mocks/db');
        return HttpResponse.json(nextFor(String(params.id), request.headers.get('X-Session-Token')));
      }),
    );
    // (the click above already moved to the review page; the delayed route applies to the refetch that follows)
    await waitFor(() => expect(utils.router.state.location.pathname).toBe(`/review/${s.session_id}`));

    // While the server is being asked, the old claim must not be on screen, and nothing can be clicked.
    const seen: string[] = [];
    const watch = setInterval(() => {
      const heading = document.querySelector('h1')?.textContent ?? '';
      seen.push(`${heading}|approve=${screen.queryByRole('button', { name: 'Approve' }) ? 'yes' : 'no'}`);
    }, 20);
    await screen.findByRole('heading', { name: 'Claim 1 of 5' });
    clearInterval(watch);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });

    expect(seen.join('\n')).not.toMatch(/Claim 10 of 10/);
    // No Approve button was ever on screen before the new claim arrived.
    expect(seen.filter((x) => x.includes('approve=yes') && !x.startsWith('Claim 1 of 5'))).toEqual([]);
    // The server never said "no" to anything we sent.
    expect(sent.filter((x) => x.status === 409)).toEqual([]);
    // Nothing was sent for the old claim after its decision.
    const decisionIndex = sent.findIndex((x) => x.route === 'decisions' && x.itemId === last?.item_id);
    expect(decisionIndex).toBeGreaterThanOrEqual(0);
    expect(sent.slice(decisionIndex + 1).filter((x) => x.itemId === last?.item_id)).toEqual([]);
  }, 60_000);

  it('after a decision the old claim stays disabled until the next one replaces it', async () => {
    const s = await startTestSession('Heron');
    renderRoutes([{ path: '/review/:id', element: <Review /> }], [`/review/${s.session_id}`]);
    await screen.findByRole('heading', { name: 'Claim 1 of 10' });
    // The next claim takes a moment to arrive.
    server.use(
      http.get(`${base}/sessions/:id/next`, async ({ request, params }) => {
        await delay(300);
        const { nextFor } = await import('../mocks/db');
        return HttpResponse.json(nextFor(String(params.id), request.headers.get('X-Session-Token')));
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    // For as long as claim 1 is still on screen, it must not be possible to decide on it again.
    const enabledWhileOld: string[] = [];
    const watch = setInterval(() => {
      if (document.querySelector('h1')?.textContent === 'Claim 1 of 10') {
        const approve = screen.queryByRole('button', { name: 'Approve' });
        if (approve && !(approve as HTMLButtonElement).disabled) enabledWhileOld.push('enabled');
      }
    }, 10);
    await screen.findByRole('heading', { name: 'Claim 2 of 10' });
    clearInterval(watch);
    expect(enabledWhileOld).toEqual([]);
  }, 60_000);
});

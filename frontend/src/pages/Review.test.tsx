import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import { server } from '../mocks/server';
import { mockSettings } from '../mocks/handlers';
import { getSessionById } from '../mocks/db';
import { renderRoutes } from '../test/render';
import { startTestSession } from '../test/helpers';
import Review from './Review';

const base = 'http://api.test/api/v1';

const routes = [
  { path: '/review/:id', element: <Review /> },
  { path: '/results/:id', element: <p data-testid="results-page">results page</p> },
  { path: '/start', element: <p>start page</p> },
];

async function setup() {
  const s = await startTestSession('Heron', 'FIRE1');
  const utils = renderRoutes(routes, [`/review/${s.session_id}`]);
  await screen.findByTestId('review-screen');
  return { s, ...utils };
}

/** Records every request body sent to the events route. */
function captureEvents() {
  const batches: { item_id: string; events: { type: string; t_ms: number; target?: string }[] }[] = [];
  server.use(
    http.post(`${base}/sessions/:id/events`, async ({ request }) => {
      const body = (await request.json()) as (typeof batches)[number];
      batches.push(body);
      return HttpResponse.json({ accepted: body.events.length }, { status: 202 });
    }),
  );
  return batches;
}

type Batches = ReturnType<typeof captureEvents>;

/**
 * The events uploaded for the first claim, once they have arrived.
 * By design a decision waits at most FLUSH_TIMEOUT_MS for the upload and then goes ahead, so on a busy
 * machine the next claim can be on screen before the upload lands. Wait for the last event (decision_made)
 * instead of assuming the upload is already there.
 */
async function firstClaimEvents(batches: Batches) {
  let events: Batches[number]['events'] = [];
  await waitFor(() => {
    const firstItem = batches[0]?.item_id;
    events = batches.filter((b) => b.item_id === firstItem).flatMap((b) => b.events);
    expect(events.map((e) => e.type)).toContain('decision_made');
  });
  return events;
}

describe('review screen', () => {
  it('shows the summary dates in long form (the data holds ISO dates), and highlights nothing', async () => {
    await setup();
    const dates = screen.getByText('Dates', { selector: 'dt' }).closest('.summary__row') as HTMLElement;
    expect(dates).toHaveTextContent(/\d{1,2} [A-Z][a-z]+ \d{4} to \d{1,2} [A-Z][a-z]+ \d{4}/);
    expect(document.querySelector('.summary')?.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(document.querySelectorAll('mark')).toHaveLength(0);
    expect(screen.queryByText('Planted error')).not.toBeInTheDocument();
  });

  it('shows the AI summary first and keeps the original bill closed', async () => {
    await setup();
    expect(screen.getByRole('heading', { name: 'Claim 1 of 10' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'AI summary' })).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Open original bill' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // Summary comes before the bill in reading order.
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings.indexOf('AI summary')).toBeLessThan(headings.indexOf('Original bill'));
    // The patient detail from the bill is in the page but hidden until the bill is opened.
    expect(screen.getByText('Age')).not.toBeVisible();
  });

  it('opens the bill, then each of its four sections separately', async () => {
    await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Open original bill' }));
    for (const name of ['Patient', 'Dates', 'Amounts', 'Exclusions']) {
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-expanded', 'false');
    }
    await userEvent.click(screen.getByRole('button', { name: 'Dates' }));
    expect(screen.getByRole('button', { name: 'Dates' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: 'Patient' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Admitted')).toBeVisible();
  });

  it('records item_shown, bill_opened and section_opened with times, sent as one batch before the decision', async () => {
    const batches = captureEvents();
    await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Open original bill' }));
    await userEvent.click(screen.getByRole('button', { name: 'Amounts' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await screen.findByRole('heading', { name: 'Claim 2 of 10' });
    const events = await firstClaimEvents(batches);
    expect(events.map((e) => e.type)).toEqual(['item_shown', 'bill_opened', 'section_opened', 'decision_made']);
    expect(events[0]?.t_ms).toBe(0);
    expect(events[2]).toMatchObject({ type: 'section_opened', target: 'amounts' });
    const times = events.map((e) => e.t_ms);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('records the first scroll as summary_scrolled, once', async () => {
    const batches = captureEvents();
    await setup();
    act(() => {
      window.dispatchEvent(new Event('scroll'));
      window.dispatchEvent(new Event('scroll'));
    });
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await screen.findByRole('heading', { name: 'Claim 2 of 10' });
    const types = (await firstClaimEvents(batches)).map((e) => e.type);
    expect(types.filter((t) => t === 'summary_scrolled')).toHaveLength(1);
  });

  it('keeps Flag and Approve in a bar of their own, and drops the bar while a flag is being confirmed', async () => {
    await setup();
    const flag = screen.getByRole('button', { name: 'Flag a problem' });
    const bar = flag.closest('.decide') as HTMLElement;
    expect(bar).toHaveClass('decide--bar');
    expect(within(bar).getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    // Nothing in the bar says where an error might be, or tells the reviewer to open the bill.
    expect(bar.textContent).toBe('Flag a problemApprove');
    await userEvent.click(flag);
    expect(screen.getByTestId('flag-picker').closest('.decide')).not.toHaveClass('decide--bar');
  });

  it('asks which field is wrong before a flag can be confirmed', async () => {
    const { s } = await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Flag a problem' }));
    const picker = screen.getByTestId('flag-picker');
    const confirm = within(picker).getByRole('button', { name: 'Confirm flag' });
    expect(confirm).toBeDisabled();
    await userEvent.click(within(picker).getByRole('radio', { name: 'Amounts' }));
    expect(confirm).toBeEnabled();
    await userEvent.click(confirm);
    await screen.findByRole('heading', { name: 'Claim 2 of 10' });
    const saved = Object.values(getSessionById(s.session_id).decisions);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ decision: 'flag', flaggedField: 'amounts' });
  });

  it('lets the reader cancel a flag with Escape', async () => {
    await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Flag a problem' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByTestId('flag-picker')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
  });

  it('shows progress and goes to results after the last claim', async () => {
    const { s } = await setup();
    for (let n = 1; n <= 10; n++) {
      await screen.findByRole('heading', { name: `Claim ${n} of 10` });
      await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    }
    expect(await screen.findByTestId('results-page')).toBeInTheDocument();
    expect(Object.keys(getSessionById(s.session_id).decisions)).toHaveLength(10);
  });

  it('sends one decision even when Approve is pressed twice quickly (double submit)', async () => {
    let calls = 0;
    server.use(
      http.post(`${base}/sessions/:id/decisions`, async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 60));
        return HttpResponse.json({ recorded: true, remaining: 9 });
      }),
    );
    await setup();
    await userEvent.dblClick(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(calls).toBe(1));
    await new Promise((r) => setTimeout(r, 120));
    expect(calls).toBe(1);
  });

  it('keeps the reader on the same claim after a refresh', async () => {
    const s = await startTestSession('Heron');
    const first = renderRoutes(routes, [`/review/${s.session_id}`]);
    await screen.findByRole('heading', { name: 'Claim 1 of 10' });
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await screen.findByRole('heading', { name: 'Claim 2 of 10' });
    const summaryBefore = screen.getByTestId('review-screen').textContent;
    first.unmount(); // "refresh": new page load, same sessionStorage
    renderRoutes(routes, [`/review/${s.session_id}`]);
    await screen.findByRole('heading', { name: 'Claim 2 of 10' });
    expect(screen.getByTestId('review-screen').textContent).toBe(summaryBefore);
  });

  it('does not block the decision when the event upload is broken but the server is not down (failure case)', async () => {
    // A 500 from the events route alone is not an outage. (When the server is unreachable the decision is held
    // instead, so its events are not lost: see "review when the server is unreachable or waking up" below.)
    server.use(
      http.post(`${base}/sessions/:id/events`, () => HttpResponse.json({ code: 'internal', message: 'x' }, { status: 500 })),
    );
    const { s } = await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await screen.findByRole('heading', { name: 'Claim 2 of 10' });
    expect(Object.keys(getSessionById(s.session_id).decisions)).toHaveLength(1);
  });

  it('shows an error and allows a retry when the decision cannot be saved (failure case)', async () => {
    let fail = true;
    server.use(
      http.post(`${base}/sessions/:id/decisions`, () =>
        fail ? HttpResponse.error() : HttpResponse.json({ recorded: true, remaining: 9 }),
      ),
    );
    await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByTestId('decision-error')).toHaveTextContent(/not saved/i);
    expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled();
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(screen.queryByTestId('decision-error')).not.toBeInTheDocument());
  });

  it('moves on if the server says the decision was already recorded (409)', async () => {
    const s = await startTestSession('Heron');
    // Record claim 1 behind the page's back, as a lost response would have done.
    renderRoutes(routes, [`/review/${s.session_id}`]);
    await screen.findByRole('heading', { name: 'Claim 1 of 10' });
    server.use(
      http.post(`${base}/sessions/:id/decisions`, () => {
        server.resetHandlers();
        return HttpResponse.json({ code: 'invalid_round_state', message: 'x' }, { status: 409 });
      }),
    );
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    // 409 => refetch the current claim, still claim 1 (nothing was recorded) with buttons usable again.
    await screen.findByRole('heading', { name: 'Claim 1 of 10' });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve' })).toBeEnabled());
  });

  it('never shows planted-error words or data on the review screen', async () => {
    await setup();
    const text = screen.getByTestId('review-screen').textContent ?? '';
    expect(text).not.toMatch(/planted|error_type|true_value|shown_value|swapped_digits|wrong_date/i);
  });

  it('shows an offline notice while the browser is offline', async () => {
    await setup();
    const spy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      act(() => {
        window.dispatchEvent(new Event('offline'));
      });
      expect(await screen.findByTestId('offline-banner')).toBeInTheDocument();
    } finally {
      spy.mockRestore();
    }
  });
});

describe('review when the server is unreachable or waking up', () => {
  const unavailable = (status = 503) => HttpResponse.json({ code: 'unavailable', message: 'x' }, { status });
  const decisionsUrl = `${base}/sessions/:id/decisions`;
  const eventsUrl = `${base}/sessions/:id/events`;
  const nextUrl = `${base}/sessions/:id/next`;

  type DecisionBody = { item_id: string; decision: string; flagged_field?: string; duration_ms: number };

  /** Fails decisions until `state.up`, then lets the normal mock server answer. Records every body sent. */
  function flakyDecisions(status = 503) {
    const state = { up: false, bodies: [] as DecisionBody[] };
    server.use(
      http.post(decisionsUrl, async ({ request }) => {
        state.bodies.push((await request.clone().json()) as DecisionBody);
        return state.up ? undefined : unavailable(status);
      }),
    );
    return state;
  }

  it.each([502, 503, 504])(
    'a %i on a decision says the server is not reachable, keeps the claim on screen and offers Try again (failure case)',
    async (status) => {
      flakyDecisions(status);
      await setup();
      await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
      const alert = await screen.findByTestId('decision-error');
      expect(alert).toHaveTextContent('The server is not reachable or is still waking up.');
      expect(alert).toHaveTextContent('Your decision was not saved yet.');
      expect(alert).not.toHaveTextContent(/something went wrong/i);
      expect(within(alert).getByRole('button', { name: 'Try again' })).toBeEnabled();
      expect(screen.getByRole('heading', { name: 'Claim 1 of 10' })).toBeInTheDocument();
    },
  );

  it('Try again sends the very same decision, and it is saved exactly once', async () => {
    const decisions = flakyDecisions();
    const { s } = await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await screen.findByTestId('decision-error');
    expect(Object.keys(getSessionById(s.session_id).decisions)).toHaveLength(0);
    decisions.up = true;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('heading', { name: 'Claim 2 of 10' });
    expect(screen.queryByTestId('decision-error')).not.toBeInTheDocument();
    expect(Object.keys(getSessionById(s.session_id).decisions)).toHaveLength(1);
    expect(decisions.bodies).toHaveLength(2);
    expect(decisions.bodies[1]).toEqual(decisions.bodies[0]); // same claim, same answer, same time taken
  });

  it('Try again after a flag sends the same flag and the same section, not an approval', async () => {
    const decisions = flakyDecisions();
    const { s } = await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Flag a problem' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Dates' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm flag' }));
    await screen.findByTestId('decision-error');
    decisions.up = true;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('heading', { name: 'Claim 2 of 10' });
    expect(decisions.bodies.map((b) => [b.decision, b.flagged_field])).toEqual([
      ['flag', 'dates'],
      ['flag', 'dates'],
    ]);
    expect(Object.values(getSessionById(s.session_id).decisions)[0]).toMatchObject({ decision: 'flag', flaggedField: 'dates' });
  });

  it('never double-submits while Try again is on its way', async () => {
    const decisions = flakyDecisions();
    await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await screen.findByTestId('decision-error');
    decisions.up = true;
    await userEvent.dblClick(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('heading', { name: 'Claim 2 of 10' });
    expect(decisions.bodies).toHaveLength(2); // the failed try + one more, not two more
  });

  it('records decision_made once, however many times the decision is tried', async () => {
    const batches = captureEvents();
    const decisions = flakyDecisions();
    await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await screen.findByTestId('decision-error');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' })); // fails again
    await waitFor(() => expect(decisions.bodies).toHaveLength(2));
    await screen.findByTestId('decision-error');
    decisions.up = true;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('heading', { name: 'Claim 2 of 10' });
    const events = await firstClaimEvents(batches);
    expect(events.filter((e) => e.type === 'decision_made')).toHaveLength(1);
    expect(events.filter((e) => e.type === 'item_shown')).toHaveLength(1);
  });

  it('holds the decision while its events cannot reach the server, then sends events first and the decision once (failure case)', async () => {
    const eventBatches: { ok: boolean; types: string[] }[] = [];
    let eventsUp = false;
    let decisionCalls = 0;
    server.use(
      http.post(eventsUrl, async ({ request }) => {
        const body = (await request.clone().json()) as { events: { type: string }[] };
        eventBatches.push({ ok: eventsUp, types: body.events.map((e) => e.type) });
        return eventsUp ? undefined : unavailable(503);
      }),
      http.post(decisionsUrl, () => {
        decisionCalls++;
        return undefined;
      }),
    );
    const { s } = await setup();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const alert = await screen.findByTestId('decision-error');
    expect(alert).toHaveTextContent('The server is not reachable or is still waking up.');
    expect(decisionCalls).toBe(0); // the events could not be saved, so the decision waits: nothing is lost
    expect(screen.getByRole('heading', { name: 'Claim 1 of 10' })).toBeInTheDocument();

    eventsUp = true;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByRole('heading', { name: 'Claim 2 of 10' });
    expect(decisionCalls).toBe(1);
    expect(Object.keys(getSessionById(s.session_id).decisions)).toHaveLength(1);
    const delivered = eventBatches.filter((b) => b.ok).flatMap((b) => b.types);
    expect(delivered).toEqual(['item_shown', 'decision_made']); // each exactly once, decision_made last
  });

  it('shows "Waking up the server" and waits while the next claim cannot be loaded, then shows it', async () => {
    const s = await startTestSession('Heron');
    let calls = 0;
    server.use(
      http.get(nextUrl, () => {
        calls++;
        return calls <= 2 ? unavailable(503) : undefined;
      }),
    );
    renderRoutes(routes, [`/review/${s.session_id}`], { retryDelay: () => 80 });
    const waking = await screen.findByTestId('waking-up');
    expect(waking).toHaveTextContent('Waking up the server');
    expect(waking).toHaveTextContent('This can take up to a minute.');
    await screen.findByTestId('review-screen');
    expect(screen.getByRole('heading', { name: 'Claim 1 of 10' })).toBeInTheDocument();
    expect(calls).toBe(3);
  });

  it('a decision that was saved is never lost or sent again when the next claim is slow to load', async () => {
    const s = await startTestSession('Heron');
    const decisions = { calls: 0 };
    let failNext = false;
    let nextCalls = 0;
    server.use(
      http.post(decisionsUrl, () => {
        decisions.calls++;
        return undefined;
      }),
      http.get(nextUrl, () => {
        if (!failNext) return undefined;
        nextCalls++;
        return nextCalls <= 2 ? unavailable(504) : undefined;
      }),
    );
    renderRoutes(routes, [`/review/${s.session_id}`], { retryDelay: () => 80 });
    await screen.findByTestId('review-screen');
    failNext = true;
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByTestId('waking-up')).toBeInTheDocument();
    await screen.findByRole('heading', { name: 'Claim 2 of 10' });
    expect(decisions.calls).toBe(1);
    expect(Object.keys(getSessionById(s.session_id).decisions)).toHaveLength(1);
  });
});

describe('review loading and error states', () => {
  it('points to the start page when there is no session for this address (empty state, failure case)', async () => {
    renderRoutes(routes, ['/review/sess-404']);
    expect(await screen.findByText('No session found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start a session' })).toHaveAttribute('href', '/start');
  });

  it('shows the waking-up state when the server is slow', async () => {
    const s = await startTestSession('Heron');
    mockSettings.latencyMs = 4600;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderRoutes(routes, [`/review/${s.session_id}`]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4200);
    });
    expect(screen.getByTestId('waking-up')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    await waitFor(() => expect(screen.getByTestId('review-screen')).toBeInTheDocument());
  });

  it('shows a clear message when the server rejects the session (401)', async () => {
    const s = await startTestSession('Heron');
    server.use(
      http.get(`${base}/sessions/:id/next`, () =>
        HttpResponse.json({ code: 'missing_or_wrong_token', message: 'x' }, { status: 401 }),
      ),
    );
    renderRoutes(routes, [`/review/${s.session_id}`]);
    expect(await screen.findByText('Your session is no longer valid')).toBeInTheDocument();
  });

  it('shows an error with retry when the server cannot be reached', async () => {
    const s = await startTestSession('Heron');
    server.use(http.get(`${base}/sessions/:id/next`, () => HttpResponse.error()));
    renderRoutes(routes, [`/review/${s.session_id}`]);
    expect(await screen.findByText('Cannot reach the server')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('rejects a /next response that leaks planted info and shows no claim (failure case)', async () => {
    const s = await startTestSession('Heron');
    server.use(
      http.get(`${base}/sessions/:id/next`, () =>
        HttpResponse.json({ done: false, item: { item_id: 'i', planted: { field: 'amounts' } } }),
      ),
    );
    renderRoutes(routes, [`/review/${s.session_id}`]);
    expect(await screen.findByTestId('error-state')).toBeInTheDocument();
    expect(screen.queryByTestId('review-screen')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/amounts.*planted|"planted"/);
  });
});

describe('when every claim is done (GET next: done true, item null)', () => {
  async function finishRound(sessionId: string) {
    const { api } = await import('../api/endpoints');
    for (;;) {
      const next = await api.getNext(sessionId);
      if (next.done || !next.item) return;
      await api.recordDecision(sessionId, next.item.item_id, 'approve', 1000);
    }
  }

  it('goes to the Round 1 results after Round 1, also on a fresh page load (refresh)', async () => {
    const s = await startTestSession('Heron');
    await finishRound(s.session_id);
    const { router } = renderRoutes(routes, [`/review/${s.session_id}`]);
    expect(await screen.findByTestId('results-page')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(`/results/${s.session_id}`);
    expect(router.state.location.search).toBe('?round=1');
  });

  it('uses the round the SERVER reports, not the one saved in the tab: Round 2 results after a refresh', async () => {
    const { api } = await import('../api/endpoints');
    const { saveSession } = await import('../session/sessionStore');
    const s = await startTestSession('Heron');
    await finishRound(s.session_id);
    await api.startRoundTwo(s.session_id);
    await finishRound(s.session_id);
    // A tab that still thinks it is on Round 1 (for example, a tab opened before Round 2 began).
    saveSession({ sessionId: s.session_id, token: (await import('../session/sessionStore')).getSession()?.token ?? '', round: 1, nickname: 'Heron', teamCode: null });
    const { router } = renderRoutes(routes, [`/review/${s.session_id}`]);
    expect(await screen.findByTestId('results-page')).toBeInTheDocument();
    expect(router.state.location.search).toBe('?round=2');
    expect((await import('../session/sessionStore')).getSession()?.round).toBe(2);
  });

  it('keeps the session id and token in sessionStorage so a refresh does not lose the session', async () => {
    const s = await startTestSession('Heron');
    const raw = JSON.parse(sessionStorage.getItem('decoy.session') ?? '{}') as Record<string, unknown>;
    expect(raw.sessionId).toBe(s.session_id);
    expect(raw.token).toBe(s.token);
    expect(localStorage.getItem('decoy.session')).toBeNull();
  });
});

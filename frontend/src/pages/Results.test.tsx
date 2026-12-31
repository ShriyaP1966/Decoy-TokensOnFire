import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '../mocks/server';
import { saveSession } from '../session/sessionStore';
import { renderRoutes } from '../test/render';
import { FIFTY_PERCENT } from '../test/fixtures';
import { startTestSession } from '../test/helpers';
import Results from './Results';
import type { Results as ResultsData } from '../api/types';

// These tests read the final numbers, so they run as a visitor who asked for reduced motion.
// The count-up animation itself is tested in components/CountUp.test.tsx.
beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const base = 'http://api.test/api/v1';
const routes = [
  { path: '/results/:id', element: <Results /> },
  { path: '/review/:id', element: <p>review page</p> },
  { path: '/replay/:id/:itemId', element: <p>replay page</p> },
  { path: '/team/:code', element: <p>team page</p> },
  { path: '/start', element: <p>start page</p> },
];

function serveResults(data: ResultsData | (() => Response)) {
  server.use(
    http.get(`${base}/sessions/:id/results`, () => (typeof data === 'function' ? data() : HttpResponse.json(data))),
  );
}

async function openResults(query = '?round=1', team: string | null = null) {
  saveSession({ sessionId: 'sess-1', token: 'tok', round: 1, nickname: 'Heron', teamCode: team });
  const utils = renderRoutes(routes, [`/results/sess-1${query}`]);
  await screen.findByTestId('metric-catch');
  return utils;
}

describe('results with the 50% example', () => {
  it('shows catch rate 2 of 4 = 50%', async () => {
    serveResults(FIFTY_PERCENT);
    await openResults();
    const m = within(screen.getByTestId('metric-catch'));
    expect(m.getByText('50%')).toBeInTheDocument();
    expect(m.getByText('2 of 4')).toBeInTheDocument();
  });

  it('shows false alarm rate 1 of 6 = 16.7%', async () => {
    serveResults(FIFTY_PERCENT);
    await openResults();
    const m = within(screen.getByTestId('metric-false-alarm'));
    expect(m.getByText('16.7%')).toBeInTheDocument();
    expect(m.getByText('1 of 6')).toBeInTheDocument();
  });

  it('shows right alarm but wrong reason = 1 and missed = 1, with raw counts', async () => {
    serveResults(FIFTY_PERCENT);
    await openResults();
    const wr = within(screen.getByTestId('metric-wrong-reason'));
    expect(wr.getByText('1', { selector: '.metric__big' })).toBeInTheDocument();
    expect(wr.getByText('1 of 4')).toBeInTheDocument();
    const missed = within(screen.getByTestId('metric-missed'));
    expect(missed.getByText('1', { selector: '.metric__big' })).toBeInTheDocument();
    expect(missed.getByText('1 of 4')).toBeInTheDocument();
  });

  it('is labelled "Early signal" once, in the explanation box, with no second badge', async () => {
    serveResults(FIFTY_PERCENT);
    await openResults();
    expect(screen.getByTestId('early-signal-note')).toHaveTextContent('Early signal.');
    expect(screen.getByTestId('early-signal-note')).toHaveTextContent(/hint/i);
    expect(screen.queryByTestId('early-signal')).not.toBeInTheDocument();
    expect(screen.getAllByText(/Early signal/)).toHaveLength(1);
  });

  it('lists results by error type with every raw count', async () => {
    serveResults(FIFTY_PERCENT);
    await openResults();
    const rows = within(screen.getByRole('table', { name: 'Results by error type' })).getAllByRole('row');
    const find = (name: string) => rows.find((r) => within(r).queryByRole('rowheader', { name }));
    const cells = (row: HTMLElement | undefined) => within(row as HTMLElement).getAllByRole('cell').map((c) => c.textContent);
    expect(cells(find('Swapped digits'))).toEqual(['1', '1', '0', '0', 'Caught']);
    expect(cells(find('Wrong date'))).toEqual(['1', '1', '0', '0', 'Caught']);
    expect(cells(find('Missing exclusion'))).toEqual(['1', '0', '0', '1', 'Missed']);
    expect(cells(find('Wrong patient detail'))).toEqual(['1', '0', '1', '0', 'Right alarm, wrong reason']);
  });

  it('shows each claim with its outcome as a word and a replay link', async () => {
    serveResults(FIFTY_PERCENT);
    await openResults();
    const claims = within(screen.getByRole('table', { name: 'Claim by claim' }));
    expect(claims.getAllByText('Caught')).toHaveLength(2);
    expect(claims.getAllByText('Approved, correctly')).toHaveLength(5);
    expect(claims.getByText('False alarm')).toBeInTheDocument();
    expect(claims.getByText('Right alarm, wrong reason')).toBeInTheDocument();
    expect(claims.getByText('Missed')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Watch replay of claim SAMPLE-1046' });
    expect(link).toHaveAttribute('href', '/replay/sess-1/item-5?round=1');
  });
});

describe('results: the main finding and the replay call-out', () => {
  it('starts with one sentence naming the biggest gap in the data', async () => {
    serveResults(FIFTY_PERCENT);
    await openResults();
    expect(screen.getByTestId('finding')).toHaveTextContent(
      'You caught 2 of 4 planted errors. Your biggest gap: Missing exclusion, where you approved 1 of 1 claim with this error.',
    );
    // It comes before the numbers.
    const finding = screen.getByTestId('finding');
    const catchRate = screen.getByTestId('metric-catch');
    expect(finding.compareDocumentPosition(catchRate) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('for a perfect score says no blind spot was found yet and invites the reader to Round 2', async () => {
    serveResults({
      ...FIFTY_PERCENT,
      catch_rate: { count: 4, total: 4, value: 1 },
      false_alarm_rate: { count: 0, total: 6, value: 0 },
      wrong_reason: 0,
      missed: 0,
      by_type: FIFTY_PERCENT.by_type.map((t) => ({ ...t, caught: 1, wrong_reason: 0, missed: 0 })),
      items: FIFTY_PERCENT.items.map((i) => (i.planted ? { ...i, decision: 'flag', flagged_field: i.planted.field, outcome: 'caught' } : { ...i, decision: 'approve', flagged_field: null, outcome: 'correct_approval' })),
    });
    await openResults();
    const finding = screen.getByTestId('finding');
    expect(finding).toHaveTextContent('You caught all 4 planted errors, so no blind spot was found yet. Round 2 looks harder.');
    expect(finding).toHaveClass('finding--perfect');
    expect(within(finding).getByRole('button', { name: 'Play Round 2' })).toBeEnabled();
    // Nothing was missed, so there is no "start here" replay call-out.
    expect(screen.queryByTestId('replay-callout')).not.toBeInTheDocument();
    expect(screen.queryByText('Watch replay')).not.toBeInTheDocument();
  });

  it('makes the replay stand out on a missed claim', async () => {
    serveResults(FIFTY_PERCENT);
    await openResults();
    const callout = screen.getByTestId('replay-callout');
    expect(callout).toHaveTextContent('Start here: claim SAMPLE-1046');
    expect(within(callout).getByRole('link', { name: 'Watch the replay of claim SAMPLE-1046' })).toHaveAttribute('href', '/replay/sess-1/item-5?round=1');
    const claims = within(screen.getByRole('table', { name: 'Claim by claim' }));
    expect(claims.getByRole('link', { name: 'Watch replay of claim SAMPLE-1046' })).toHaveTextContent('Watch replay');
    expect(claims.getByRole('link', { name: 'Replay claim SAMPLE-1044' })).toHaveTextContent('Replay');
    expect(claims.getByRole('link', { name: 'Replay claim SAMPLE-1044' })).not.toHaveClass('btn');
  });

  it('has no dead links', async () => {
    serveResults(FIFTY_PERCENT);
    const { container } = await openResults('?round=1', 'FIRE1');
    const { internalLinksThatDoNotExist } = await import('../test/helpers');
    expect(internalLinksThatDoNotExist(container)).toEqual([]);
  });

  it('on Round 1 results the Round 2 card says "adapts to you" without naming a target', async () => {
    serveResults(FIFTY_PERCENT);
    await openResults();
    expect(screen.getByText(/Round 2 adapts to you/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/blind spot|learned|Missing exclusion.*target/i);
  });
});

describe('a Round 2 row with planted: 0', () => {
  const zero: ResultsData = {
    ...FIFTY_PERCENT,
    round: 2,
    catch_rate: { count: 1, total: 1, value: 1 },
    false_alarm_rate: { count: 0, total: 4, value: 0 },
    wrong_reason: 0,
    missed: 0,
    targeted_types: ['missing_exclusion', 'wrong_date'],
    by_type: [
      { error_type: 'missing_exclusion', planted: 1, caught: 1, wrong_reason: 0, missed: 0 },
      { error_type: 'wrong_date', planted: 0, caught: 0, wrong_reason: 0, missed: 0 },
    ],
    items: FIFTY_PERCENT.items.slice(0, 2),
  };

  it('says "No planted errors in this round" in the reveal and in the by-type table, never "Caught 0 of 0"', async () => {
    serveResults(zero);
    saveSession({ sessionId: 'sess-1', token: 'tok', round: 2, nickname: 'Heron', teamCode: null });
    renderRoutes(routes, ['/results/sess-1?round=2']);
    await screen.findByTestId('round2-reveal');
    expect(within(screen.getByTestId('round2-reveal')).getByTestId('none-planted')).toHaveTextContent('No planted errors in this round');
    const row = within(screen.getByRole('table', { name: 'Results by error type' })).getByRole('row', { name: /Wrong date/ });
    expect(within(row).getByTestId('none-planted-row')).toHaveTextContent('No planted errors in this round');
    expect(within(row).queryByText('Caught')).not.toBeInTheDocument(); // no green "Caught" badge for 0 of 0
    expect(document.body.textContent).not.toContain('0 of 0');
  });

  it('does not name a "biggest gap" because of a type that had nothing planted', async () => {
    serveResults(zero);
    saveSession({ sessionId: 'sess-1', token: 'tok', round: 2, nickname: 'Heron', teamCode: null });
    renderRoutes(routes, ['/results/sess-1?round=2']);
    await screen.findByTestId('finding');
    expect(screen.getByTestId('finding')).toHaveTextContent('You caught all 1 planted error again, so no blind spot was found.');
  });
});

describe('results edge cases', () => {
  it('handles a null rate without showing NaN (failure case)', async () => {
    serveResults({
      ...FIFTY_PERCENT,
      catch_rate: { count: 0, total: 0, value: null },
      false_alarm_rate: { count: 0, total: 0, value: null },
      wrong_reason: 0,
      missed: 0,
      by_type: [],
      items: [],
    });
    await openResults();
    const m = within(screen.getByTestId('metric-catch'));
    expect(m.getByText('No data')).toBeInTheDocument();
    expect(m.getByText('0 of 0')).toBeInTheDocument();
    expect(screen.getByTestId('null-rate-note')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/NaN|undefined|null%/);
  });

  it('says to finish the round when results are requested early (409)', async () => {
    saveSession({ sessionId: 'sess-1', token: 'tok', round: 1, nickname: 'Heron', teamCode: null });
    serveResults(() => HttpResponse.json({ code: 'invalid_round_state', message: 'x' }, { status: 409 }));
    renderRoutes(routes, ['/results/sess-1?round=1']);
    expect(await screen.findByText('Finish the round to see results')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to your claims' })).toHaveAttribute('href', '/review/sess-1');
  });

  it('shows an error with retry when the server fails', async () => {
    saveSession({ sessionId: 'sess-1', token: 'tok', round: 1, nickname: 'Heron', teamCode: null });
    serveResults(() => HttpResponse.json({ code: 'x', message: 'x' }, { status: 500 }));
    renderRoutes(routes, ['/results/sess-1?round=1']);
    expect(await screen.findByTestId('error-state')).toBeInTheDocument();
  });

  it('asks the reader to start a session when there is none', async () => {
    renderRoutes(routes, ['/results/sess-1?round=1']);
    expect(await screen.findByText('No session found')).toBeInTheDocument();
  });

  it('shows the team pairing link when the server says there is a team_code', async () => {
    serveResults(FIFTY_PERCENT);
    await openResults('?round=1', null);
    // Even though the saved session has no team, the server's value wins.
    expect(screen.getByRole('link', { name: 'See team pairing' })).toHaveAttribute('href', '/team/FIRE1');
  });

  it('shows NO team link when team_code is null, even if the saved session still has one (failure case)', async () => {
    serveResults({ ...FIFTY_PERCENT, team_code: null });
    await openResults('?round=1', 'FIRE1');
    expect(screen.queryByRole('link', { name: 'See team pairing' })).not.toBeInTheDocument();
    expect(screen.queryByText('Who covers for whom?')).not.toBeInTheDocument();
    // The saved session is brought in line with the server, so the menu has no team link either.
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Team pairing' })).not.toBeInTheDocument());
  });

  it('does not add a page-level model note: "Sample values" labels sit next to the values on each replay', async () => {
    serveResults({ ...FIFTY_PERCENT, model_version: 'stub' });
    await openResults();
    expect(screen.queryByTestId('stub-note')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sample-values')).not.toBeInTheDocument();
  });
});

describe('results from the mock server', () => {
  it('offers Round 2 after Round 1 and moves to the review screen', async () => {
    const s = await startTestSession('Heron');
    // Finish round 1 through the API.
    const { api } = await import('../api/endpoints');
    for (let i = 0; i < 10; i++) {
      const next = await api.getNext(s.session_id);
      await api.recordDecision(s.session_id, next.item?.item_id ?? '', 'approve', 1000);
    }
    renderRoutes(routes, [`/results/${s.session_id}?round=1`]);
    const play = await screen.findByRole('button', { name: 'Play Round 2' });
    await userEvent.click(play);
    await waitFor(() => expect(screen.getByText('review page')).toBeInTheDocument());
  });
});

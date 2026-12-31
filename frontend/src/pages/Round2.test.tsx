import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '../api/endpoints';
import { getSessionById } from '../mocks/db';
import { ROUND1_PLAN } from '../mocks/data';
import { renderRoutes } from '../test/render';
import { startTestSession } from '../test/helpers';
import Results from './Results';
import Review from './Review';

const routes = [
  { path: '/results/:id', element: <Results /> },
  { path: '/review/:id', element: <Review /> },
  { path: '/team/:code', element: <p>team</p> },
];

/** Plays a round through the API: flag nothing, so every planted error is missed. */
async function approveAll(sessionId: string) {
  for (;;) {
    const next = await api.getNext(sessionId);
    if (next.done || !next.item) return;
    await api.recordDecision(sessionId, next.item.item_id, 'approve', 1000);
  }
}

describe('Round 2 end to end (mock server)', () => {
  it('hides the targeting during the round, then reveals it on the results page', async () => {
    const s = await startTestSession('Heron');
    await approveAll(s.session_id);
    await api.startRoundTwo(s.session_id);

    // During Round 2: the review screen shows no hint of targeting and no "round 2" wording.
    const during = renderRoutes(routes, [`/review/${s.session_id}`]);
    await screen.findByRole('heading', { name: 'Claim 1 of 5' });
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/blind spot|target|round 2|learned/i);
    // It says the round adapts, but not to what.
    expect(screen.getByTestId('adapts-note')).toHaveTextContent('This round adapts to you.');
    during.unmount();

    await approveAll(s.session_id);
    expect(getSessionById(s.session_id).round).toBe(2);

    renderRoutes(routes, [`/results/${s.session_id}?round=2`]);
    expect(await screen.findByRole('heading', { name: 'I learned your blind spot.' })).toBeInTheDocument();
    expect(screen.getByTestId('targeted-list').children).toHaveLength(3);
    // Round 1 results never show the reveal.
  });

  it('does not say "adapts to you" during Round 1', async () => {
    const s = await startTestSession('Heron');
    renderRoutes(routes, [`/review/${s.session_id}`]);
    await screen.findByRole('heading', { name: 'Claim 1 of 10' });
    expect(screen.queryByTestId('adapts-note')).not.toBeInTheDocument();
  });

  it('does not show the reveal on Round 1 results', async () => {
    const s = await startTestSession('Heron');
    await approveAll(s.session_id);
    renderRoutes(routes, [`/results/${s.session_id}?round=1`]);
    await screen.findByTestId('metric-catch');
    expect(screen.queryByTestId('round2-reveal')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/blind spot/i);
  });

  it('moves from Round 1 results to the Round 2 review screen with the Play Round 2 button', async () => {
    const s = await startTestSession('Heron');
    await approveAll(s.session_id);
    renderRoutes(routes, [`/results/${s.session_id}?round=1`]);
    await userEvent.click(await screen.findByRole('button', { name: 'Play Round 2' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Claim 1 of 5' })).toBeInTheDocument());
  });

  it('targets the types that were missed (sanity check on the mock plan)', () => {
    expect(ROUND1_PLAN.map((p) => p.type).sort()).toEqual(
      ['missing_exclusion', 'swapped_digits', 'wrong_date', 'wrong_patient_detail'],
    );
  });
});

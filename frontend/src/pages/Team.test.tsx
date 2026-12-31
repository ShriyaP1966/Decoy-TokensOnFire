import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import type { Pairs } from '../api/types';
import { server } from '../mocks/server';
import { PAIRS_FULL } from '../test/fixtures';
import { renderRoutes } from '../test/render';
import Team from './Team';

const base = 'http://api.test/api/v1';
const routes = [
  { path: '/team/:code', element: <Team /> },
  { path: '/start', element: <p>start page</p> },
];

function serve(data: Pairs | (() => Response)) {
  server.use(http.get(`${base}/teams/:code/pairs`, () => (typeof data === 'function' ? data() : HttpResponse.json(data))));
}

describe('team pairing', () => {
  it('shows the best pair, who covers what in words, and the joined shield', async () => {
    serve(PAIRS_FULL);
    renderRoutes(routes, ['/team/FIRE1']);
    expect(await screen.findByRole('heading', { name: 'Best pair: Heron and Teal' })).toBeInTheDocument();
    expect(screen.getByTestId('pair-coverage')).toHaveTextContent('Together they cover 4 of 4 error types (100%).');
    // Exactly two short sentences, one per person. Who is covered by both, or by only one, is in the shields.
    const words = within(screen.getByTestId('pair-words'));
    expect(words.getAllByRole('listitem')).toHaveLength(2);
    expect(words.getByText(/covers Swapped digits and Wrong date\./)).toBeInTheDocument();
    expect(words.getByText(/covers Wrong date, Missing exclusion and Wrong patient detail\./)).toBeInTheDocument();
    expect(screen.queryByText(/Both cover|Only Heron covers|relies on/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('uncovered')).not.toBeInTheDocument();
  });

  it('shows each person\'s own shield beside the combined one, and keeps them all', async () => {
    serve(PAIRS_FULL);
    renderRoutes(routes, ['/team/FIRE1']);
    await screen.findByTestId('pair-shields');
    const stage = within(screen.getByTestId('pair-shields'));
    expect(await stage.findByRole('img', { name: /Heron and Teal together/ })).toBeInTheDocument();
    expect(stage.getByRole('img', { name: /Heron's shield/ })).toBeInTheDocument();
    expect(stage.getByRole('img', { name: /Teal's shield/ })).toBeInTheDocument();
    expect(stage.getAllByRole('img')).toHaveLength(3);
    // The shields are still all there once the animation has run.
    await new Promise((r) => setTimeout(r, 900));
    expect(stage.getAllByRole('img')).toHaveLength(3);
  });

  it('describes every shield in words so colour is not the only signal', async () => {
    serve(PAIRS_FULL);
    renderRoutes(routes, ['/team/FIRE1']);
    await screen.findByTestId('pair-shields');
    expect(screen.getByRole('img', { name: /Heron's shield: covers swapped digits, wrong date\. Open: missing exclusion, wrong patient detail\./ })).toBeInTheDocument();
    // The joined shield is announced once the shields have joined.
    expect(await screen.findByRole('img', { name: /Heron and Teal together: covers .*Nothing is open\./ })).toBeInTheDocument();
  });

  it('lists who caught what as words', async () => {
    serve(PAIRS_FULL);
    renderRoutes(routes, ['/team/FIRE1']);
    const table = await screen.findByRole('table', { name: 'Who caught what' });
    const heron = within(table).getByRole('row', { name: /^Heron/ });
    expect(within(heron).getAllByRole('cell').map((c) => c.textContent)).toEqual([
      '✓ Caught',
      '✓ Caught',
      '— Not caught',
      '— Not caught',
    ]);
  });

  it('warns when an error type is covered by nobody in the pair (failure case)', async () => {
    serve({
      reviewers: PAIRS_FULL.reviewers,
      best_pair: {
        a: 'r1',
        b: 'r2',
        coverage: { count: 3, total: 4, value: 0.75 },
        by_type: [
          { error_type: 'swapped_digits', covered_by: ['a'] },
          { error_type: 'wrong_date', covered_by: ['a', 'b'] },
          { error_type: 'missing_exclusion', covered_by: [] },
          { error_type: 'wrong_patient_detail', covered_by: ['b'] },
        ],
      },
    });
    renderRoutes(routes, ['/team/FIRE1']);
    // The gap is in the pair's coverage line and in the combined shield's words (it stays open, hatched and listed).
    expect(await screen.findByTestId('pair-coverage')).toHaveTextContent('3 of 4 error types (75%)');
    expect(await screen.findByRole('img', { name: /Heron and Teal together: .*Open: missing exclusion\./ })).toBeInTheDocument();
    expect(within(screen.getByTestId('pair-words')).getAllByRole('listitem')).toHaveLength(2);
  });

  it('asks for a second reviewer when only one has finished', async () => {
    serve({ reviewers: [PAIRS_FULL.reviewers[0] as Pairs['reviewers'][number]], best_pair: null });
    renderRoutes(routes, ['/team/FIRE1']);
    const waiting = await screen.findByTestId('waiting');
    expect(waiting).toHaveTextContent('Waiting for a second reviewer');
    expect(waiting).toHaveTextContent('FIRE1');
    expect(waiting).toHaveTextContent('Heron caught: Swapped digits and Wrong date.');
    expect(screen.queryByTestId('pair-shields')).not.toBeInTheDocument();
  });

  it('explains that nobody has finished yet when there are no reviewers', async () => {
    serve({ reviewers: [], best_pair: null });
    renderRoutes(routes, ['/team/FIRE1']);
    expect(await screen.findByText('Nobody has finished Round 1 yet')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Play Round 1' })).toHaveAttribute('href', '/start');
  });

  it('says there is no team for an unknown code (404)', async () => {
    serve(() => HttpResponse.json({ code: 'not_found', message: 'x' }, { status: 404 }));
    renderRoutes(routes, ['/team/NOPE1']);
    expect(await screen.findByText('No team with that code')).toBeInTheDocument();
  });

  it('does not call the server for an invalid code (failure case)', async () => {
    let calls = 0;
    server.use(http.get(`${base}/teams/:code/pairs`, () => { calls++; return HttpResponse.json({}); }));
    renderRoutes(routes, ['/team/ab']);
    expect(await screen.findByText('That is not a team code')).toBeInTheDocument();
    expect(calls).toBe(0);
  });

  it('shows an error with retry when the server fails', async () => {
    serve(() => HttpResponse.json({ code: 'x', message: 'x' }, { status: 500 }));
    renderRoutes(routes, ['/team/FIRE1']);
    expect(await screen.findByTestId('error-state')).toBeInTheDocument();
  });

  it('slides the shields together and can play again', async () => {
    serve(PAIRS_FULL);
    renderRoutes(routes, ['/team/FIRE1']);
    const stage = await screen.findByTestId('pair-shields');
    await userEvent.click(screen.getByRole('button', { name: 'Play the animation again' }));
    // After the timer the shields are joined.
    await screen.findByTestId('pair-shields');
    await new Promise((r) => setTimeout(r, 450));
    expect(stage).toHaveAttribute('data-joined', 'true');
  });

  it('is a manager view: the main gap comes first, then the grid, then the best pair', async () => {
    serve(PAIRS_FULL);
    renderRoutes(routes, ['/team/FIRE1']);
    const gap = await screen.findByTestId('team-gap');
    expect(screen.getByText('Manager view')).toBeInTheDocument();
    expect(gap).toHaveTextContent('Main gap: only Heron caught Swapped digits');
    const grid = screen.getByRole('table', { name: 'Who caught what' });
    const pair = screen.getByRole('heading', { name: 'Best pair: Heron and Teal' });
    const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(before(gap, grid)).toBe(true);
    expect(before(grid, pair)).toBe(true);
  });

  it('the grid footer says how many reviewers cover each error type, or "Uncovered"', async () => {
    serve({
      reviewers: PAIRS_FULL.reviewers,
      best_pair: PAIRS_FULL.best_pair,
    });
    renderRoutes(routes, ['/team/FIRE1']);
    const table = await screen.findByRole('table', { name: 'Who caught what' });
    const foot = within(table).getByRole('row', { name: /^Team/ });
    expect(within(foot).getAllByRole('cell').map((c) => c.textContent)).toEqual(['Only Heron', '2 reviewers', 'Only Teal', 'Only Teal']);
  });

  it('an uncovered type: the gap comes first, the grid says "Uncovered", and a section lists it', async () => {
    serve({
      reviewers: [
        { reviewer_id: 'a', nickname: 'Heron', caught_types: ['swapped_digits'] },
        { reviewer_id: 'b', nickname: 'Teal', caught_types: ['wrong_date'] },
      ],
      best_pair: {
        a: 'a',
        b: 'b',
        coverage: { count: 2, total: 4, value: 0.5 },
        by_type: [
          { error_type: 'swapped_digits', covered_by: ['a'] },
          { error_type: 'wrong_date', covered_by: ['b'] },
          { error_type: 'missing_exclusion', covered_by: [] },
          { error_type: 'wrong_patient_detail', covered_by: [] },
        ],
      },
    });
    renderRoutes(routes, ['/team/FIRE1']);
    const gap = await screen.findByTestId('team-gap');
    expect(gap).toHaveAttribute('data-tone', 'gap');
    expect(gap).toHaveTextContent('Main gap: nobody on the team caught Missing exclusion and Wrong patient detail.');
    const foot = within(screen.getByRole('table', { name: 'Who caught what' })).getByRole('row', { name: /^Team/ });
    expect(within(foot).getAllByText('Uncovered')).toHaveLength(2);
    const section = screen.getByTestId('team-uncovered');
    expect(within(section).getAllByRole('listitem').map((l) => l.textContent)).toEqual(['Missing exclusion', 'Wrong patient detail']);
    expect(screen.getByTestId('pair-shields')).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: /Heron and Teal together: .*Open: missing exclusion, wrong patient detail\./ })).toBeInTheDocument();
  });

  it('with one reviewer: says the gap cannot be judged yet, still shows the grid and a waiting card', async () => {
    serve({ reviewers: [PAIRS_FULL.reviewers[0] as Pairs['reviewers'][number]], best_pair: null });
    renderRoutes(routes, ['/team/FIRE1']);
    const gap = await screen.findByTestId('team-gap');
    expect(gap).toHaveAttribute('data-tone', 'waiting');
    expect(gap).toHaveTextContent('Only Heron has finished, so the team gap cannot be judged yet.');
    expect(screen.getByRole('table', { name: 'Who caught what' })).toBeInTheDocument();
    expect(screen.getByTestId('waiting')).toBeInTheDocument();
    expect(screen.queryByTestId('team-uncovered')).not.toBeInTheDocument(); // not a team gap yet
  });

  it('with nobody finished (200, empty list, no best pair): says so and offers Round 1', async () => {
    serve({ reviewers: [], best_pair: null });
    renderRoutes(routes, ['/team/FIRE1']);
    expect(await screen.findByTestId('team-gap')).toHaveAttribute('data-tone', 'empty');
    expect(screen.getByText('Nobody has finished Round 1 yet')).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Who caught what' })).not.toBeInTheDocument();
  });

  it('has no dead links', async () => {
    serve({ reviewers: [], best_pair: null });
    const { container } = renderRoutes(routes, ['/team/FIRE1']);
    await screen.findByTestId('team-gap');
    const { internalLinksThatDoNotExist } = await import('../test/helpers');
    expect(internalLinksThatDoNotExist(container)).toEqual([]);
  });

  describe('two reviewers with the same nickname', () => {
    // Found in a real browser against the real backend: the page said "Best pair: Alex and Alex".
    const SAME: Pairs = {
      reviewers: [
        { reviewer_id: 'r1', nickname: 'Alex', caught_types: ['missing_exclusion'] },
        { reviewer_id: 'r2', nickname: 'Alex', caught_types: ['swapped_digits', 'wrong_date', 'wrong_patient_detail'] },
      ],
      best_pair: {
        a: 'r2',
        b: 'r1',
        coverage: { count: 4, total: 4, value: 1 },
        by_type: [
          { error_type: 'swapped_digits', covered_by: ['a'] },
          { error_type: 'wrong_date', covered_by: ['a'] },
          { error_type: 'missing_exclusion', covered_by: ['b'] },
          { error_type: 'wrong_patient_detail', covered_by: ['a'] },
        ],
      },
    };

    it('tells them apart in the table, the pair and the sentences, in the order the API listed them', async () => {
      serve(SAME);
      renderRoutes(routes, ['/team/FIRE1']);
      expect(await screen.findByRole('heading', { name: 'Best pair: Alex (2) and Alex (1)' })).toBeInTheDocument();
      const table = screen.getByRole('table', { name: 'Who caught what' });
      const first = within(table).getByRole('row', { name: /^Alex \(1\)/ });
      const second = within(table).getByRole('row', { name: /^Alex \(2\)/ });
      expect(within(first).getAllByRole('cell').map((c) => c.textContent)).toEqual(['— Not caught', '— Not caught', '✓ Caught', '— Not caught']);
      expect(within(second).getAllByRole('cell').map((c) => c.textContent)).toEqual(['✓ Caught', '✓ Caught', '— Not caught', '✓ Caught']);
      const words = within(screen.getByTestId('pair-words'));
      expect(words.getAllByRole('listitem').map((l) => l.textContent)).toEqual([
        'Alex (2) covers Swapped digits, Wrong date and Wrong patient detail.',
        'Alex (1) covers Missing exclusion.',
      ]);
      // The coverage is exactly what the API sent.
      expect(screen.getByTestId('pair-coverage')).toHaveTextContent('Together they cover 4 of 4 error types (100%).');
    });

    it('a nickname used once is shown exactly as sent, and the check ignores case (failure case for the rename)', async () => {
      serve({
        reviewers: [
          { reviewer_id: 'r1', nickname: 'Heron', caught_types: ['wrong_date'] },
          { reviewer_id: 'r2', nickname: 'alex', caught_types: ['wrong_date'] },
          { reviewer_id: 'r3', nickname: 'ALEX', caught_types: [] },
        ],
        best_pair: null,
      });
      renderRoutes(routes, ['/team/FIRE1']);
      const table = await screen.findByRole('table', { name: 'Who caught what' });
      const names = within(table)
        .getAllByRole('rowheader')
        .map((h) => h.textContent);
      expect(names).toEqual(['Heron', 'alex (1)', 'ALEX (2)', 'Team']);
    });
  });
});

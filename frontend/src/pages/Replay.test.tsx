import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it, vi } from 'vitest';
import type { Replay as ReplayData } from '../api/types';
import { server } from '../mocks/server';
import { saveSession } from '../session/sessionStore';
import { REPLAY_FALSE_ALARM, REPLAY_MISSED, REPLAY_WRONG_REASON } from '../test/fixtures';
import { renderRoutes } from '../test/render';
import Replay from './Replay';

const base = 'http://api.test/api/v1';
const routes = [
  { path: '/replay/:id/:itemId', element: <Replay /> },
  { path: '/results/:id', element: <p>results page</p> },
  { path: '/review/:id', element: <p>review page</p> },
  { path: '/start', element: <p>start page</p> },
];

function serve(data: ReplayData | (() => Response)) {
  server.use(http.get(`${base}/sessions/:id/items/:itemId/replay`, () => (typeof data === 'function' ? data() : HttpResponse.json(data))));
}

async function open(data: ReplayData | (() => Response) = REPLAY_MISSED, waitFor = 'replay-stage') {
  saveSession({ sessionId: 'sess-1', token: 'tok', round: 1, nickname: 'Heron', teamCode: null });
  serve(data);
  const utils = renderRoutes(routes, ['/replay/sess-1/item-5?round=1']);
  await screen.findByTestId(waitFor);
  return utils;
}

describe('replay page', () => {
  it('says it is a reconstruction from events, not a recording', async () => {
    await open();
    expect(screen.getByTestId('reconstruction-note')).toHaveTextContent(/reconstruction from the events recorded/i);
    expect(screen.getByTestId('reconstruction-note')).toHaveTextContent(/not a screen recording/i);
  });

  it('has ONE timeline: the slider with a marker for every recorded event, and no separate strip', async () => {
    const { container } = await open();
    const timeline = screen.getByTestId('timeline');
    expect(within(timeline).getByRole('slider', { name: 'Replay position' })).toBeInTheDocument();
    expect(timeline.querySelectorAll('.scrub__mark')).toHaveLength(3); // item_shown, summary_scrolled, decision_made
    expect(container.querySelector('.timeline')).toBeNull();
    expect(screen.queryByRole('img', { name: 'Timeline of recorded events' })).not.toBeInTheDocument();
    // The slider says how many events are marked, and the list below holds them.
    expect(screen.getByRole('slider', { name: 'Replay position' })).toHaveAccessibleDescription(/3 recorded events are marked/);
  });

  it('shows no markers when no events were recorded (failure case)', async () => {
    await open({ ...REPLAY_MISSED, events: [] });
    expect(screen.getByTestId('timeline').querySelectorAll('.scrub__mark')).toHaveLength(0);
    expect(screen.getByRole('slider', { name: 'Replay position' })).toBeInTheDocument();
  });

  it('shows the real events in a plain list, with times', async () => {
    await open();
    const list = screen.getByRole('list', { name: 'Recorded events' });
    const items = within(list).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual([
      '0.0 sThe claim appeared',
      '1.4 sScrolled the AI summary',
      '4.1 sDecided: approve',
    ]);
  });

  it('says the bill was not opened when no bill event exists, and shows the planted error', async () => {
    await open();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('The bill was not opened on claim SAMPLE-1046');
    expect(screen.getByText(/Original bill/)).toHaveTextContent('(not opened)');
    const detail = screen.getByTestId('planted-detail');
    expect(detail).toHaveTextContent('Planted error');
    expect(detail).toHaveTextContent('Missing exclusion in the exclusions section');
    expect(detail).toHaveTextContent('The AI left out "Physiotherapy after discharge".');
    expect(detail).not.toHaveTextContent('No exclusions listed');
  });

  it('shows the summary dates in long form and still highlights exactly the planted date', async () => {
    await open({
      ...REPLAY_MISSED,
      summary: { ...REPLAY_MISSED.summary, dates: '2026-11-04 to 2026-11-05' },
      planted: { field: 'dates', error_type: 'wrong_date', difficulty: 2, true_value: '2026-11-03', shown_value: '2026-11-04' },
    });
    const root = screen.getByTestId('replay-stage');
    const summaryPane = root.querySelector('.stage__summary') as HTMLElement;
    const row = within(summaryPane).getByText('Dates', { selector: '.stage__label' }).closest('li') as HTMLElement;
    expect(row).toHaveTextContent('4 November 2026 to 5 November 2026');
    expect(row.querySelector('mark')).toHaveTextContent('4 November 2026');
    expect(row.querySelectorAll('mark')).toHaveLength(1);
    expect(summaryPane.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    // The callout above the stage uses the same long form.
    expect(screen.getByTestId('planted-detail')).toHaveTextContent('The bill says 3 November 2026; the AI wrote 4 November 2026.');
  });

  it('highlights exactly the planted amount in the summary, with no trailing comma', async () => {
    await open({
      ...REPLAY_MISSED,
      summary: { ...REPLAY_MISSED.summary, amounts: 'Room and nursing: ₹9,000, X-ray and consultation: ₹6,500, Medicines: ₹3,000, Total: ₹81,500' },
      planted: { field: 'amounts', error_type: 'swapped_digits', difficulty: 1, true_value: '₹18,500', shown_value: '₹81,500' },
    });
    const marks = Array.from(screen.getByTestId('replay-stage').querySelectorAll('mark')).map((m) => m.textContent);
    expect(marks).toEqual(['₹81,500']);
  });

  it('words a missing exclusion as left out, from planted.true_value, not as a swap', async () => {
    await open({
      ...REPLAY_MISSED,
      planted: { field: 'exclusions', error_type: 'missing_exclusion', difficulty: 2, true_value: 'Experimental treatment', shown_value: 'Non-prescribed supplements' },
    });
    const detail = screen.getByTestId('planted-detail');
    expect(detail).toHaveTextContent('Missing exclusion in the exclusions section. The AI left out "Experimental treatment".');
    expect(detail).not.toHaveTextContent('The bill says');
    expect(detail).not.toHaveTextContent('the AI wrote');
    expect(detail).not.toHaveTextContent('Non-prescribed supplements');
  });

  it.each([
    ['wrong_date', 'dates', 'Wrong date in the dates section. The bill says 2 January 2026; the AI wrote 1 February 2026.', '2026-01-02', '2026-02-01'],
    ['swapped_digits', 'amounts', 'Swapped digits in the amounts section. The bill says ₹18,500; the AI wrote ₹81,500.', '₹18,500', '₹81,500'],
    ['wrong_patient_detail', 'patient', 'Wrong patient detail in the patient section. The bill says Asha Rao; the AI wrote Asha Rai.', 'Asha Rao', 'Asha Rai'],
  ] as const)('keeps "The bill says …; the AI wrote …" for %s', async (error_type, field, sentence, true_value, shown_value) => {
    await open({ ...REPLAY_MISSED, planted: { field, error_type, difficulty: 1, true_value, shown_value } });
    const detail = screen.getByTestId('planted-detail');
    expect(detail).toHaveTextContent(sentence);
    expect(detail).not.toHaveTextContent('left out');
  });

  it('shows reasons under "What was linked with this miss", as "linked with", never "caused"', async () => {
    await open();
    const panel = screen.getByRole('heading', { name: 'What was linked with this miss' }).closest('section') as HTMLElement;
    expect(within(panel).getByText('Bill not opened')).toBeInTheDocument();
    expect(within(panel).getByText('Faster than your usual time')).toBeInTheDocument();
    expect(within(panel).getAllByText(/Linked with missing this \(\+/)).toHaveLength(2);
    expect(within(panel).getByText(/Linked with catching this \(-0\.9\)/)).toBeInTheDocument();
    expect(within(panel).getByText('71%')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/caused|because of/i);
  });

  it('starts at the beginning and the scrubber moves the replay to a chosen time', async () => {
    await open();
    expect(screen.getByTestId('ghost-cursor')).toBeInTheDocument();
    const slider = screen.getByRole('slider', { name: 'Replay position' });
    expect(slider).toHaveValue('0');
    expect(screen.getByText('not decided yet')).toBeInTheDocument();
    fireEvent.change(slider, { target: { value: '4900' } });
    expect(screen.getByText('Approve', { selector: '.chip' })).toBeInTheDocument();
    expect(slider).toHaveAttribute('aria-valuetext', '4.9 s of 4.9 s');
  });

  it('plays and pauses', async () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    await open();
    const play = screen.getByRole('button', { name: 'Play' });
    await act(async () => {
      play.click();
    });
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    const value = Number((screen.getByRole('slider', { name: 'Replay position' }) as HTMLInputElement).value);
    expect(value).toBeGreaterThan(1000);
    await act(async () => {
      screen.getByRole('button', { name: 'Pause' }).click();
    });
    const paused = Number((screen.getByRole('slider', { name: 'Replay position' }) as HTMLInputElement).value);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(Number((screen.getByRole('slider', { name: 'Replay position' }) as HTMLInputElement).value)).toBe(paused);
  });

  it('shows opened bill sections as the replay passes them', async () => {
    const withBill: ReplayData = {
      ...REPLAY_MISSED,
      outcome: 'caught',
      events: [
        { type: 'item_shown', t_ms: 0 },
        { type: 'bill_opened', t_ms: 1000 },
        { type: 'section_opened', t_ms: 2000, target: 'exclusions' },
        { type: 'decision_made', t_ms: 3000 },
      ],
    };
    await open(withBill);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Replay: claim SAMPLE-1046');
    expect(screen.getAllByText(/Exclusions/, { selector: '.stage__label' })[0]).toHaveTextContent('(not opened)');
    fireEvent.change(screen.getByRole('slider'), { target: { value: '2500' } });
    expect(screen.getAllByText(/Exclusions/, { selector: '.stage__label' })[0]).toHaveTextContent('(opened)');
  });

  it('copes with a genuine claim: no planted error, no reasons (failure case)', async () => {
    await open({ ...REPLAY_MISSED, planted: null, outcome: 'correct_approval', miss_probability: null, reasons: [] });
    expect(screen.queryByTestId('planted-detail')).not.toBeInTheDocument();
    expect(screen.getByTestId('no-planted')).toHaveTextContent('There was no planted error in this claim, so there is no miss probability or reasons to show.');
    expect(screen.queryByText(/Model estimate/)).not.toBeInTheDocument();
  });

  it('copes with a planted claim that has no reasons or probability (failure case)', async () => {
    await open({ ...REPLAY_MISSED, miss_probability: null, reasons: [] });
    expect(screen.getByText('No reasons are available for this claim.')).toBeInTheDocument();
  });

  it('copes with no recorded events at all (failure case)', async () => {
    await open({ ...REPLAY_MISSED, events: [] });
    expect(screen.getByText('No events were recorded for this claim.')).toBeInTheDocument();
    expect(screen.queryByTestId('ghost-cursor')).not.toBeInTheDocument();
  });

  it('says to finish the round when the replay is requested early (409)', async () => {
    saveSession({ sessionId: 'sess-1', token: 'tok', round: 1, nickname: 'Heron', teamCode: null });
    serve(() => HttpResponse.json({ code: 'invalid_round_state', message: 'x' }, { status: 409 }));
    renderRoutes(routes, ['/replay/sess-1/item-5']);
    expect(await screen.findByText('Finish the round first')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to your claims' })).toHaveAttribute('href', '/review/sess-1');
  });

  it('shows a clear message for a claim that does not exist (404)', async () => {
    saveSession({ sessionId: 'sess-1', token: 'tok', round: 1, nickname: 'Heron', teamCode: null });
    serve(() => HttpResponse.json({ code: 'not_found', message: 'x' }, { status: 404 }));
    renderRoutes(routes, ['/replay/sess-1/nope']);
    expect(await screen.findByText('No replay for that claim')).toBeInTheDocument();
  });

  it('links back to the results of the right round', async () => {
    await open();
    await userEvent.click(screen.getByRole('link', { name: /Back to results/ }));
    expect(await screen.findByText('results page')).toBeInTheDocument();
  });

  it('for a wrong reason, says which section the reader flagged and where the error really was', async () => {
    await open(REPLAY_WRONG_REASON);
    const note = screen.getByTestId('flag-detail');
    expect(note).toHaveTextContent('You flagged the Amounts section.');
    expect(note).toHaveTextContent('The planted error was in the Exclusions section.');
    expect(screen.getByText('You flagged this')).toBeInTheDocument();
    // At the end of the replay the decision chip names the section too.
    fireEvent.change(screen.getByRole('slider', { name: 'Replay position' }), { target: { value: '3800' } });
    expect(screen.getByText('Flag a problem: Amounts', { selector: '.chip' })).toBeInTheDocument();
  });

  it('for a false alarm, says which section the reader flagged and that nothing was wrong', async () => {
    await open(REPLAY_FALSE_ALARM);
    const note = screen.getByTestId('flag-detail');
    expect(note).toHaveTextContent('You flagged the Dates section.');
    expect(note).toHaveTextContent('no planted error');
  });

  it('shows no flag note when the reader approved (a missed claim)', async () => {
    await open(REPLAY_MISSED);
    expect(screen.queryByTestId('flag-detail')).not.toBeInTheDocument();
  });

  it('does not call it a "miss" when the claim was not missed (failure case for the heading)', async () => {
    await open({ ...REPLAY_MISSED, outcome: 'caught' });
    expect(screen.getByRole('heading', { name: 'What was linked with this result' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /this miss/ })).not.toBeInTheDocument();
  });

  it('hides the miss-probability sentence when miss_probability is null (failure case)', async () => {
    await open({ ...REPLAY_MISSED, miss_probability: null });
    expect(screen.queryByText(/Model estimate/)).not.toBeInTheDocument();
    expect(screen.getByText('Bill not opened')).toBeInTheDocument(); // the reasons still show
  });

  it('with the "stub" model version: shows the numbers but labels them "Sample values", next to the reasons and the probability', async () => {
    await open({ ...REPLAY_MISSED, model_version: 'stub' });
    const labels = screen.getAllByTestId('sample-values');
    expect(labels).toHaveLength(2);
    expect(labels[0]).toHaveTextContent('Sample values');
    expect(screen.getByRole('heading', { name: /What was linked with this miss/ })).toContainElement(labels[0] as HTMLElement);
    expect(screen.getByTestId('miss-probability')).toContainElement(labels[1] as HTMLElement);
    expect(screen.getByTestId('miss-probability')).toHaveTextContent('71%');
    expect(screen.getByText('Bill not opened')).toBeInTheDocument();
  });

  it('with the "stub" model version: the wording says stand-in rule, never a trained or real model', async () => {
    await open({ ...REPLAY_MISSED, model_version: 'stub' });
    const estimate = screen.getByTestId('miss-probability');
    expect(estimate).toHaveTextContent(/Stand-in estimate \(not from a trained model\)/);
    expect(estimate).not.toHaveTextContent(/^Model estimate/);
    expect(document.body.textContent).toMatch(/stand-in rule, not a trained model/);
    expect(document.body.textContent).not.toMatch(/patterns linked with the outcome in a model/);
  });

  it('with a real model version there is no "Sample values" label and the usual model wording', async () => {
    await open({ ...REPLAY_MISSED, model_version: 'v1.0' });
    expect(screen.queryByTestId('sample-values')).not.toBeInTheDocument();
    expect(screen.getByTestId('miss-probability')).toHaveTextContent(/^Model estimate of how likely/);
    expect(screen.getByTestId('miss-probability')).toHaveTextContent('71%');
  });

  it('a miss probability of 0 is a real value and is shown (not treated as missing), as "under 1%", never "0%"', async () => {
    await open({ ...REPLAY_MISSED, miss_probability: 0, outcome: 'caught', decision: 'flag', flagged_field: 'exclusions' });
    const estimate = screen.getByTestId('miss-probability');
    expect(estimate).toHaveTextContent('under 1%');
    expect(estimate.textContent).not.toMatch(/(^|[^\d])0%/);
  });

  it('a miss probability of 1 is shown as "over 99%", never "100%"', async () => {
    await open({ ...REPLAY_MISSED, miss_probability: 1 });
    const estimate = screen.getByTestId('miss-probability');
    expect(estimate).toHaveTextContent('over 99%');
    expect(estimate.textContent).not.toContain('100%');
  });

  it.each([
    [0.004, 'under 1%'],
    [0.996, 'over 99%'],
    [0.01, '1%'],
    [0.99, '99%'],
  ])('a miss probability of %s reads "%s"', async (p, text) => {
    await open({ ...REPLAY_MISSED, miss_probability: p });
    expect(screen.getByTestId('miss-probability').querySelector('strong')?.textContent).toBe(text);
  });

  it('with a model version that starts with "sim": one short line says it was trained on simulated reviewers, not real people', async () => {
    await open({ ...REPLAY_MISSED, model_version: 'sim-v1' });
    const note = screen.getByTestId('simulated-note');
    expect(note).toHaveTextContent('This estimate comes from a model trained on simulated reviewers, not real people.');
    expect(note.querySelectorAll('p, br, li')).toHaveLength(0);
    expect(note.textContent!.length).toBeLessThan(100);
    // It is a real model: no stand-in wording or "Sample values".
    expect(screen.queryByTestId('sample-values')).not.toBeInTheDocument();
    expect(screen.getByTestId('miss-probability')).toHaveTextContent(/^Model estimate of how likely/);
  });

  it.each(['sim', 'simulated-2027'])('the simulated line shows for model version "%s"', async (version) => {
    await open({ ...REPLAY_MISSED, model_version: version });
    expect(screen.getByTestId('simulated-note')).toBeInTheDocument();
  });

  it.each(['stub', 'v1.0', 'mock-v1', 'my-sim-model', 'Sim-v1'])('there is no simulated line for model version "%s" (failure case)', async (version) => {
    await open({ ...REPLAY_MISSED, model_version: version });
    expect(screen.queryByTestId('simulated-note')).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/simulated reviewers/);
  });

  it('there is no simulated line when there is no estimate to explain (failure case)', async () => {
    await open({ ...REPLAY_MISSED, model_version: 'sim-v1', miss_probability: null });
    expect(screen.queryByTestId('simulated-note')).not.toBeInTheDocument();
  });

  it('for a genuine claim (null and []) hides the probability and reasons and says there was no planted error', async () => {
    await open({ ...REPLAY_MISSED, planted: null, outcome: 'correct_approval', miss_probability: null, reasons: [], model_version: 'stub' });
    expect(screen.getByTestId('no-planted')).toHaveTextContent('no planted error in this claim');
    expect(screen.queryByTestId('miss-probability')).not.toBeInTheDocument();
    expect(screen.queryByText('Bill not opened')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sample-values')).not.toBeInTheDocument();
  });
});

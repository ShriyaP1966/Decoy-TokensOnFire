import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { server } from '../../mocks/server';
import { mockSettings } from '../../mocks/handlers';
import { renderPage } from '../../test/render';
import Home from '../../pages/Home';

const base = 'http://api.test/api/v1';

function renderHome() {
  return renderPage(<Home />, '/');
}

afterEach(() => vi.useRealTimers());

describe('homepage challenge', () => {
  it('shows only blurred shapes, never the real bill or summary, until Start is pressed', async () => {
    renderHome();
    expect(await screen.findByRole('button', { name: 'Start' })).toBeInTheDocument();
    const cover = screen.getByTestId('challenge-cover');
    // Shapes, no values: none of the challenge's real figures or names are anywhere on the page.
    expect(cover.querySelectorAll('.ghost-line').length).toBeGreaterThan(8);
    expect(cover.querySelector('.challenge__panes--ghost')).toHaveAttribute('aria-hidden', 'true');
    for (const real of ['₹18,500', '₹81,500', 'Asha Rao', 'SAMPLE-1042', 'Knee injury']) {
      expect(document.body.textContent).not.toContain(real);
    }
    expect(screen.queryByRole('heading', { name: 'Hospital bill' })).not.toBeInTheDocument();
  });

  it('shows the bill and the AI summary from the API once started, with the timer running', async () => {
    renderHome();
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    expect(screen.getByRole('heading', { name: 'Hospital bill' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'AI summary' })).toBeInTheDocument();
    expect(screen.getByText('₹18,500')).toBeInTheDocument();
    expect(screen.getByText('₹81,500')).toBeInTheDocument();
    expect(screen.getByTestId('challenge-status')).toHaveTextContent(/you have 5 seconds/i);
  });

  it('says "Caught" and reveals the planted values when the reader flags it', async () => {
    renderHome();
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await userEvent.click(screen.getByRole('button', { name: 'Flag a problem' }));
    const result = await screen.findByTestId('challenge-result');
    expect(result).toHaveTextContent('Caught. The bill says ₹18,500 but the AI wrote ₹81,500.');
    expect(screen.getByText('Planted error')).toBeInTheDocument();
  });

  it('shows the money: "You just approved ₹63,000 too much." after a missed amount error', async () => {
    renderHome();
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByTestId('money-impact')).toHaveTextContent('You just approved ₹63,000 too much.');
  });

  it('shows no money line when the reader caught the error', async () => {
    renderHome();
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await userEvent.click(screen.getByRole('button', { name: 'Flag a problem' }));
    await screen.findByTestId('challenge-result');
    expect(screen.queryByTestId('money-impact')).not.toBeInTheDocument();
  });

  it('says "too little" when the AI wrote less than the bill', async () => {
    server.use(
      http.get(`${base}/challenge`, () =>
        HttpResponse.json({
          challenge_id: 'ch-2',
          bill: { claim_ref: 'SAMPLE-9', hospital: 'H', patient: { name: 'P', age: 40, gender: 'F' }, admission_date: '2026-01-01', discharge_date: '2026-01-02', diagnosis: 'D', line_items: [{ label: 'x', amount: 81500 }], total_amount: 81500, exclusions: [] },
          summary: { patient: 'P, 40, F', dates: 'a', amounts: 'Total claimed: ₹18,500', exclusions: 'none', recommendation: 'ok' },
        }),
      ),
      http.post(`${base}/challenge/answer`, () =>
        HttpResponse.json({ correct: false, planted: { field: 'amounts', error_type: 'swapped_digits', difficulty: 1, true_value: '₹81,500', shown_value: '₹18,500' } }),
      ),
    );
    renderHome();
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByTestId('money-impact')).toHaveTextContent('You just approved ₹63,000 too little.');
  });

  it('says a missing exclusion was left out, using the true value from the API, when it is missed', async () => {
    server.use(
      http.post(`${base}/challenge/answer`, () =>
        HttpResponse.json({ correct: false, planted: { field: 'exclusions', error_type: 'missing_exclusion', difficulty: 2, true_value: 'Experimental treatment', shown_value: 'Non-prescribed supplements' } }),
      ),
    );
    renderHome();
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const result = await screen.findByTestId('challenge-result');
    expect(result).toHaveTextContent('Missed. The AI left out "Experimental treatment".');
    expect(result).not.toHaveTextContent('The bill says');
    expect(result).not.toHaveTextContent('Non-prescribed supplements');
  });

  it('says the same for a caught missing exclusion, with a different value', async () => {
    server.use(
      http.post(`${base}/challenge/answer`, () =>
        HttpResponse.json({ correct: true, planted: { field: 'exclusions', error_type: 'missing_exclusion', difficulty: 2, true_value: 'Cosmetic surgery', shown_value: 'No exclusions listed' } }),
      ),
    );
    renderHome();
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await userEvent.click(screen.getByRole('button', { name: 'Flag a problem' }));
    const result = await screen.findByTestId('challenge-result');
    expect(result).toHaveTextContent('Caught. The AI left out "Cosmetic surgery".');
    expect(result).not.toHaveTextContent('the AI wrote');
  });

  it('keeps "The bill says … but the AI wrote …" for other error types (wrong date)', async () => {
    server.use(
      http.post(`${base}/challenge/answer`, () =>
        HttpResponse.json({ correct: false, planted: { field: 'dates', error_type: 'wrong_date', difficulty: 1, true_value: '2026-01-02', shown_value: '2026-02-01' } }),
      ),
    );
    renderHome();
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const result = await screen.findByTestId('challenge-result');
    expect(result).toHaveTextContent('Missed. The bill says 2 January 2026 but the AI wrote 1 February 2026.');
    expect(result).not.toHaveTextContent('left out');
  });

  it('hides the money line when the amount cannot be read exactly (failure case)', async () => {
    server.use(
      http.post(`${base}/challenge/answer`, () =>
        HttpResponse.json({ correct: false, planted: { field: 'amounts', error_type: 'swapped_digits', difficulty: 1, true_value: '₹18,500', shown_value: 'about 81,500 rupees' } }),
      ),
    );
    renderHome();
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByTestId('challenge-result')).toHaveTextContent('Missed.');
    expect(screen.queryByTestId('money-impact')).not.toBeInTheDocument();
  });

  it('says "Missed" when the reader approves', async () => {
    renderHome();
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByTestId('challenge-result')).toHaveTextContent(
      'Missed. The bill says ₹18,500 but the AI wrote ₹81,500.',
    );
  });

  it('starts the timer only when Start is pressed and still allows an answer after time runs out', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderHome();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(await screen.findByRole('button', { name: 'Start' }));
    expect(screen.getByTestId('challenge-status')).toHaveTextContent(/you have 5 seconds/i);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5600);
    });
    expect(screen.getByTestId('challenge-status')).toHaveTextContent(/time is up\. you can still answer/i);
    const approve = screen.getByRole('button', { name: 'Approve' });
    expect(approve).toBeEnabled();
    await user.click(approve);
    expect(await screen.findByTestId('challenge-result')).toBeInTheDocument();
  });

  it('sends the answer once even if the button is pressed twice (double submit)', async () => {
    let calls = 0;
    server.use(
      http.post(`${base}/challenge/answer`, async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 50));
        return HttpResponse.json({ correct: false, planted: null });
      }),
    );
    renderHome();
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    const approve = screen.getByRole('button', { name: 'Approve' });
    await userEvent.dblClick(approve);
    await screen.findByTestId('challenge-result');
    expect(calls).toBe(1);
  });

  it('lets the reader retry when saving the answer fails (failure case)', async () => {
    let fail = true;
    server.use(
      http.post(`${base}/challenge/answer`, () =>
        fail
          ? HttpResponse.json({ code: 'x', message: 'x' }, { status: 500 })
          : HttpResponse.json({ correct: true, planted: null }),
      ),
    );
    renderHome();
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/not saved/i);
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('challenge-result')).toHaveTextContent(/correct/i);
  });

  it('says the server is not reachable when saving the answer gets a 503, and the retry sends it again (failure case)', async () => {
    let up = false;
    let calls = 0;
    server.use(
      http.post(`${base}/challenge/answer`, () => {
        calls++;
        return up ? HttpResponse.json({ correct: true, planted: null }) : HttpResponse.json({ code: 'x', message: 'x' }, { status: 503 });
      }),
    );
    renderHome();
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('The server is not reachable or is still waking up.');
    expect(alert).not.toHaveTextContent(/something went wrong/i);
    up = true;
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByTestId('challenge-result')).toHaveTextContent(/correct/i);
    expect(calls).toBe(2);
  });

  it('shows an error with a retry button when the challenge cannot be loaded (failure case)', async () => {
    server.use(http.get(`${base}/challenge`, () => HttpResponse.json({ code: 'x', message: 'x' }, { status: 500 })));
    renderHome();
    expect(await screen.findByTestId('error-state')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('shows the "waking up the server" state after about 4 seconds of waiting', async () => {
    mockSettings.latencyMs = 4600;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderHome();
    expect(screen.getByTestId('loading')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4100);
    });
    expect(screen.getByTestId('waking-up')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument());
  });
});

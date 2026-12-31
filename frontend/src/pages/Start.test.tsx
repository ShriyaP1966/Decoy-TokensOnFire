import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '../mocks/server';
import { getSession, saveSession } from '../session/sessionStore';
import { renderRoutes } from '../test/render';
import Start from './Start';
import { normaliseTeamCode, validateStartForm } from '../lib/validation';

const base = 'http://api.test/api/v1';
const routes = [
  { path: '/start', element: <Start /> },
  { path: '/review/:id', element: <p>review page</p> },
];

describe('Start form', () => {
  it('asks people not to use their real name', () => {
    renderRoutes(routes, ['/start']);
    expect(screen.getByText(/do not use your real name/i)).toBeInTheDocument();
  });

  it('tells people who can see their results, and links that note to the team code field', () => {
    renderRoutes(routes, ['/start']);
    const note = screen.getByText('Anyone with this code can see your nickname and which errors you caught.');
    const field = screen.getByLabelText(/Team code/);
    expect(note).toBeVisible();
    expect(field).toHaveAccessibleDescription(expect.stringContaining(note.textContent ?? ''));
    expect(field.getAttribute('aria-describedby')?.split(' ')).toContain(note.id);
    // It sits below the field, not above it.
    expect(field.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('keeps the note linked to the field when the team code is refused (failure case)', async () => {
    renderRoutes(routes, ['/start']);
    await userEvent.type(screen.getByLabelText('Nickname'), 'Heron');
    await userEvent.type(screen.getByLabelText(/Team code/), 'AB');
    await userEvent.click(screen.getByRole('button', { name: 'Start Round 1' }));
    const description = screen.getByLabelText(/Team code/).getAttribute('aria-describedby')?.split(' ') ?? [];
    expect(description).toEqual(expect.arrayContaining(['team-note', 'team-error']));
    expect(screen.getByLabelText(/Team code/)).toHaveAccessibleDescription(/Anyone with this code can see your nickname/);
  });

  it('creates a session, keeps the token in sessionStorage only, and goes to the review page', async () => {
    renderRoutes(routes, ['/start']);
    await userEvent.type(screen.getByLabelText('Nickname'), 'Heron');
    await userEvent.type(screen.getByLabelText(/Team code/), 'fire1');
    await userEvent.click(screen.getByRole('button', { name: 'Start Round 1' }));
    expect(await screen.findByText('review page')).toBeInTheDocument();
    const s = getSession();
    expect(s).toMatchObject({ nickname: 'Heron', teamCode: 'FIRE1', round: 1 });
    expect(s?.token).toBeTruthy();
    expect(localStorage.getItem('decoy.session')).toBeNull();
  });

  it('upper-cases the team code as you type', async () => {
    renderRoutes(routes, ['/start']);
    await userEvent.type(screen.getByLabelText(/Team code/), 'ab-c d1');
    expect(screen.getByLabelText(/Team code/)).toHaveValue('ABCD1');
  });

  it('does not require a team code', async () => {
    renderRoutes(routes, ['/start']);
    await userEvent.type(screen.getByLabelText('Nickname'), 'Teal');
    await userEvent.click(screen.getByRole('button', { name: 'Start Round 1' }));
    expect(await screen.findByText('review page')).toBeInTheDocument();
    expect(getSession()?.teamCode).toBeNull();
  });

  it('refuses an empty nickname and puts focus on it (failure case)', async () => {
    renderRoutes(routes, ['/start']);
    await userEvent.click(screen.getByRole('button', { name: 'Start Round 1' }));
    expect(screen.getByText('Enter a nickname.')).toBeInTheDocument();
    expect(screen.getByLabelText('Nickname')).toHaveFocus();
    expect(getSession()).toBeNull();
  });

  it('refuses a team code that is too short (failure case)', async () => {
    renderRoutes(routes, ['/start']);
    await userEvent.type(screen.getByLabelText('Nickname'), 'Heron');
    await userEvent.type(screen.getByLabelText(/Team code/), 'AB');
    await userEvent.click(screen.getByRole('button', { name: 'Start Round 1' }));
    expect(screen.getByText(/4 to 12 letters or numbers/)).toBeInTheDocument();
    expect(getSession()).toBeNull();
  });

  it('shows a plain message when the server cannot be reached (failure case)', async () => {
    server.use(http.post(`${base}/sessions`, () => HttpResponse.error()));
    renderRoutes(routes, ['/start']);
    await userEvent.type(screen.getByLabelText('Nickname'), 'Heron');
    await userEvent.click(screen.getByRole('button', { name: 'Start Round 1' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/server is not reachable or is still waking up/i);
    expect(getSession()).toBeNull();
  });

  describe('when the server is unreachable or waking up (502, 503, 504)', () => {
    function failSessions(status: number) {
      let calls = 0;
      server.use(
        http.post(`${base}/sessions`, () => {
          calls++;
          return HttpResponse.json({ code: 'unavailable', message: 'x' }, { status });
        }),
      );
      return () => calls;
    }

    it.each([502, 503, 504])('a %i says the server is not reachable, not "Something went wrong" (failure case)', async (status) => {
      failSessions(status);
      renderRoutes(routes, ['/start']);
      await userEvent.type(screen.getByLabelText('Nickname'), 'Heron');
      await userEvent.click(screen.getByRole('button', { name: 'Start Round 1' }));
      const alert = await screen.findByTestId('start-error');
      expect(alert).toHaveTextContent('The server is not reachable or is still waking up.');
      expect(alert).not.toHaveTextContent(/something went wrong/i);
      expect(getSession()).toBeNull();
    });

    it('keeps the nickname and team code filled in and offers Try again (failure case)', async () => {
      failSessions(503);
      renderRoutes(routes, ['/start']);
      await userEvent.type(screen.getByLabelText('Nickname'), 'Heron');
      await userEvent.type(screen.getByLabelText(/Team code/), 'fire1');
      await userEvent.click(screen.getByRole('button', { name: 'Start Round 1' }));
      const alert = await screen.findByTestId('start-error');
      expect(screen.getByLabelText('Nickname')).toHaveValue('Heron');
      expect(screen.getByLabelText(/Team code/)).toHaveValue('FIRE1');
      expect(within(alert).getByRole('button', { name: 'Try again' })).toBeEnabled();
    });

    it('never tries again by itself: one request until the button is pressed', async () => {
      const calls = failSessions(503);
      renderRoutes(routes, ['/start']);
      await userEvent.type(screen.getByLabelText('Nickname'), 'Heron');
      await userEvent.click(screen.getByRole('button', { name: 'Start Round 1' }));
      await screen.findByTestId('start-error');
      await new Promise((r) => setTimeout(r, 400));
      expect(calls()).toBe(1);
    });

    it('Try again sends the same nickname and team code once more, and then goes to the review page', async () => {
      const bodies: unknown[] = [];
      let up = false;
      server.use(
        http.post(`${base}/sessions`, async ({ request }) => {
          bodies.push(await request.json());
          if (!up) return HttpResponse.json({ code: 'unavailable', message: 'x' }, { status: 503 });
          return HttpResponse.json({ session_id: 'sess-7', token: 't', round: 1, total: 10 }, { status: 201 });
        }),
      );
      renderRoutes(routes, ['/start']);
      await userEvent.type(screen.getByLabelText('Nickname'), 'Heron');
      await userEvent.type(screen.getByLabelText(/Team code/), 'fire1');
      await userEvent.click(screen.getByRole('button', { name: 'Start Round 1' }));
      await screen.findByTestId('start-error');
      up = true;
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('review page')).toBeInTheDocument();
      expect(bodies).toEqual([
        { nickname: 'Heron', team_code: 'FIRE1' },
        { nickname: 'Heron', team_code: 'FIRE1' },
      ]);
      expect(getSession()).toMatchObject({ sessionId: 'sess-7', nickname: 'Heron', teamCode: 'FIRE1' });
    });

    it('a 500 is still "Something went wrong", not "waking up" (failure case)', async () => {
      failSessions(500);
      renderRoutes(routes, ['/start']);
      await userEvent.type(screen.getByLabelText('Nickname'), 'Heron');
      await userEvent.click(screen.getByRole('button', { name: 'Start Round 1' }));
      const alert = await screen.findByTestId('start-error');
      expect(alert).toHaveTextContent(/something went wrong/i);
      expect(alert).not.toHaveTextContent(/waking up/i);
    });
  });

  it('only creates one session when the button is pressed twice quickly', async () => {
    let calls = 0;
    server.use(
      http.post(`${base}/sessions`, async () => {
        calls++;
        await new Promise((r) => setTimeout(r, 40));
        return HttpResponse.json({ session_id: 'sess-9', token: 't', round: 1, total: 10 }, { status: 201 });
      }),
    );
    renderRoutes(routes, ['/start']);
    await userEvent.type(screen.getByLabelText('Nickname'), 'Heron');
    await userEvent.dblClick(screen.getByRole('button', { name: 'Start Round 1' }));
    await waitFor(() => expect(screen.getByText('review page')).toBeInTheDocument());
    expect(calls).toBe(1);
  });

  it('offers to continue an existing session', () => {
    saveSession({ sessionId: 'sess-1', token: 't', round: 1, nickname: 'Heron', teamCode: null });
    renderRoutes(routes, ['/start']);
    expect(screen.getByTestId('existing-session')).toHaveTextContent('Heron');
    expect(screen.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/review/sess-1');
  });
});

describe('start form validation', () => {
  it('accepts valid input', () => {
    expect(validateStartForm('Heron', '')).toEqual({});
    expect(validateStartForm('Heron', 'FIRE1')).toEqual({});
  });
  it('rejects long nicknames and bad codes', () => {
    expect(validateStartForm('x'.repeat(21), '').nickname).toBeDefined();
    expect(validateStartForm('   ', '').nickname).toBeDefined();
    expect(validateStartForm('Heron', 'ABC').teamCode).toBeDefined();
  });
  it('normalises codes', () => {
    expect(normaliseTeamCode('ab c-1')).toBe('ABC1');
    expect(normaliseTeamCode('a'.repeat(20))).toHaveLength(12);
  });
});

describe('Start form sends what the contract expects', () => {
  function captureSessions() {
    const bodies: unknown[] = [];
    server.use(
      http.post(`${base}/sessions`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ session_id: 'sess-1', token: 't', round: 1, total: 10 }, { status: 201 });
      }),
    );
    return bodies;
  }

  it('sends team_code: null when the box is empty, and the nickname trimmed', async () => {
    const bodies = captureSessions();
    renderRoutes(routes, ['/start']);
    await userEvent.type(screen.getByLabelText('Nickname'), '  Heron  ');
    await userEvent.click(screen.getByRole('button', { name: 'Start Round 1' }));
    expect(await screen.findByText('review page')).toBeInTheDocument();
    expect(bodies).toEqual([{ nickname: 'Heron', team_code: null }]);
  });

  it('sends the team code when there is one', async () => {
    const bodies = captureSessions();
    renderRoutes(routes, ['/start']);
    await userEvent.type(screen.getByLabelText('Nickname'), 'Heron');
    await userEvent.type(screen.getByLabelText(/Team code/), 'fire1');
    await userEvent.click(screen.getByRole('button', { name: 'Start Round 1' }));
    await screen.findByText('review page');
    expect(bodies).toEqual([{ nickname: 'Heron', team_code: 'FIRE1' }]);
  });

  it('blocks a blank nickname made of spaces and sends nothing (failure case)', async () => {
    const bodies = captureSessions();
    renderRoutes(routes, ['/start']);
    await userEvent.type(screen.getByLabelText('Nickname'), '     ');
    await userEvent.click(screen.getByRole('button', { name: 'Start Round 1' }));
    expect(screen.getByText('Enter a nickname.')).toBeInTheDocument();
    expect(bodies).toEqual([]);
  });
});

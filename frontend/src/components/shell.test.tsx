import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderRoutes } from '../test/render';
import { routes } from '../App';
import { ErrorBoundary } from './ErrorBoundary';
import { BirdLogo } from './BirdLogo';
import { render } from '@testing-library/react';
import { saveSession } from '../session/sessionStore';

describe('app shell and routes', () => {
  it.each([
    ['/', 'Home'],
    ['/start', 'Start'],
    ['/review/sess-1', 'Review'],
    ['/results/sess-1', 'Results'],
    ['/replay/sess-1/item-1', 'Replay'],
    ['/team/FIRE1', 'Team'],
  ])('has the route %s', async (path) => {
    renderRoutes(routes, [path]);
    expect(await screen.findByRole('main')).toBeInTheDocument();
    // Pages load on demand; wait for the page itself to replace the router's blank state.
    await waitFor(() => expect(screen.getByRole('main').textContent).not.toBe(''));
    expect(screen.queryByTestId('not-found')).not.toBeInTheDocument();
  });

  it('shows the 404 page for an unknown address (failure case)', () => {
    renderRoutes(routes, ['/nope/at/all']);
    expect(screen.getByTestId('not-found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /back to the homepage/i })).toHaveAttribute('href', '/');
  });

  it('only links to pages that exist: no session means no Results or Team link', () => {
    renderRoutes(routes, ['/']);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).queryByRole('link', { name: /results/i })).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: /team/i })).not.toBeInTheDocument();
  });

  it('shows Results and Team links once a session with a team code exists', () => {
    saveSession({ sessionId: 'sess-1', token: 't', round: 1, nickname: 'Heron', teamCode: 'FIRE1' });
    renderRoutes(routes, ['/']);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Results' })).toHaveAttribute('href', '/results/sess-1?round=1');
    expect(within(nav).getByRole('link', { name: 'Team' })).toHaveAttribute('href', '/team/FIRE1');
  });

  it('does not show the Sample data label outside mock mode', () => {
    renderRoutes(routes, ['/']);
    expect(screen.queryByTestId('sample-label')).not.toBeInTheDocument();
  });
});

describe('theme switch', () => {
  it('switches between light and dark and remembers the choice', async () => {
    renderRoutes(routes, ['/']);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: /switch to dark mode/i }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem('decoy.theme')).toBe('dark');
    await user.click(screen.getByRole('button', { name: /switch to light mode/i }));
    expect(document.documentElement.dataset.theme).toBe('light');
  });
});

describe('error boundary', () => {
  it('shows a friendly message without printing the error (failure case)', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    function Boom(): never {
      throw new Error('secret payload planted amounts');
    }
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent(/something went wrong/i);
    expect(screen.queryByText(/secret payload/)).not.toBeInTheDocument();
    spy.mockRestore();
  });
});

describe('BirdLogo', () => {
  it('is decorative by default and named when a title is given', () => {
    const { container, rerender } = render(<BirdLogo />);
    expect(container.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    rerender(<BirdLogo title="Decoy" />);
    expect(screen.getByRole('img', { name: 'Decoy' })).toBeInTheDocument();
  });

  it('draws a different front view for the Round 2 reveal', () => {
    const side = render(<BirdLogo />).container.innerHTML;
    const front = render(<BirdLogo facing="front" />).container.innerHTML;
    expect(front).not.toEqual(side);
  });
});

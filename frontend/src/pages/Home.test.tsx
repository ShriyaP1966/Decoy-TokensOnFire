import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderRoutes } from '../test/render';
import { internalLinksThatDoNotExist } from '../test/helpers';
import { routes } from '../App';

describe('homepage', () => {
  it('says plainly what Decoy is for: companies rely on people to check AI, and Decoy tests whether they really do', async () => {
    renderRoutes(routes, ['/']);
    expect(await screen.findByText(/Companies rely on people to check what AI writes/)).toBeInTheDocument();
    expect(screen.getByText('Decoy tests whether they really do.')).toBeInTheDocument();
  });

  it('tells the story in four steps: Test, Replay, Adapt, Pair, each with a preview labelled "Example"', async () => {
    renderRoutes(routes, ['/']);
    const story = await screen.findByRole('region', { name: 'How Decoy works' });
    const steps = within(story).getAllByRole('listitem');
    expect(steps).toHaveLength(4);
    expect(steps.map((s) => within(s).getByRole('heading', { level: 3 }).textContent)).toEqual(['Test', 'Replay', 'Adapt', 'Pair']);
    for (const step of steps) expect(within(step).getByText('Example')).toBeInTheDocument();
    expect(within(steps[2] as HTMLElement).getByText(/Round 2 adapts to you/)).toBeInTheDocument();
    expect(within(steps[3] as HTMLElement).getByText(/which teammate catches what you miss/)).toBeInTheDocument();
  });

  it('makes Start the main button and "Review a full set of claims" the secondary one', async () => {
    renderRoutes(routes, ['/']);
    const start = await screen.findByRole('button', { name: 'Start' });
    const other = screen.getByRole('link', { name: 'Review a full set of claims' });
    expect(start).toHaveClass('btn--primary');
    expect(other).not.toHaveClass('btn--primary');
    expect(other).toHaveClass('btn');
  });

  it('puts the "Example" tag in its own row before the preview, so it can never cover it', async () => {
    const { container } = renderRoutes(routes, ['/']);
    await screen.findByRole('region', { name: 'How Decoy works' });
    for (const visual of container.querySelectorAll('.story__visual')) {
      expect(visual.firstElementChild).toHaveClass('example-tag');
      expect(visual.querySelector('.pv')).not.toBeNull();
    }
  });

  it('keeps the animated previews out of the accessibility tree (they are illustrations)', async () => {
    const { container } = renderRoutes(routes, ['/']);
    await screen.findByRole('region', { name: 'How Decoy works' });
    const previews = container.querySelectorAll('.story__visual .pv');
    expect(previews).toHaveLength(4);
    for (const p of previews) expect(p).toHaveAttribute('aria-hidden', 'true');
  });

  it('does not put the challenge answer in the example previews', async () => {
    const { container } = renderRoutes(routes, ['/']);
    await screen.findByRole('region', { name: 'How Decoy works' });
    expect(container.textContent).not.toContain('₹81,500');
    expect(container.textContent).not.toContain('₹18,500');
  });

  it('has no dead links', async () => {
    const { container } = renderRoutes(routes, ['/']);
    await screen.findByRole('region', { name: 'How Decoy works' });
    expect(internalLinksThatDoNotExist(container)).toEqual([]);
  });

  it('the dead-link check really catches a bad link (failure case)', () => {
    const div = document.createElement('div');
    div.innerHTML = '<a href="/reports">Reports</a><a href="/start">Play</a><a href="https://example.com">x</a>';
    expect(internalLinksThatDoNotExist(div)).toEqual(['/reports']);
  });
});

import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderPage } from '../../test/render';
import { PAIRS_FULL } from '../../test/fixtures';
import { PairShields } from './PairShields';
import { summarisePair } from './pairingModel';

vi.mock('motion/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('motion/react')>();
  return { ...actual, useReducedMotion: () => true };
});

describe('pairing with reduced motion', () => {
  it('shows both people\'s shields and the joined one straight away, with no replay button', () => {
    const best = PAIRS_FULL.best_pair;
    if (!best) throw new Error('fixture');
    renderPage(<PairShields summary={summarisePair(PAIRS_FULL, best)} />, '/');
    expect(screen.getByTestId('pair-shields')).toHaveAttribute('data-joined', 'true');
    expect(screen.getAllByRole('img')).toHaveLength(3);
    expect(screen.getByRole('img', { name: /together/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /again/i })).not.toBeInTheDocument();
  });
});

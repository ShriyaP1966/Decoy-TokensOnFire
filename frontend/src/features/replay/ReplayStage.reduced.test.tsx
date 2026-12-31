import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderPage } from '../../test/render';
import { REPLAY_MISSED } from '../../test/fixtures';
import { ReplayStage } from './ReplayStage';

// Pretend the visitor asked for reduced motion.
vi.mock('motion/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('motion/react')>();
  return { ...actual, useReducedMotion: () => true };
});

describe('replay with reduced motion', () => {
  it('shows the finished state straight away', () => {
    renderPage(<ReplayStage replay={REPLAY_MISSED} />, '/');
    expect(screen.getByRole('slider', { name: 'Replay position' })).toHaveValue('4900');
    expect(screen.getByText('Approve', { selector: '.chip' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Replay again' })).toBeInTheDocument();
  });
});

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { REPLAY_MISSED } from '../../test/fixtures';
import { BillPanel } from './BillPanel';

describe('BillPanel events', () => {
  it('records each bill and section opening exactly once, even in StrictMode (which runs updaters twice)', async () => {
    const onBill = vi.fn();
    const onSection = vi.fn();
    render(
      <StrictMode>
        <BillPanel bill={REPLAY_MISSED.bill} onBillOpened={onBill} onSectionOpened={onSection} />
      </StrictMode>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Open original bill' }));
    await userEvent.click(screen.getByRole('button', { name: 'Amounts' }));
    expect(onBill).toHaveBeenCalledTimes(1);
    expect(onSection).toHaveBeenCalledTimes(1);
    expect(onSection).toHaveBeenCalledWith('amounts');
  });

  it('does not record anything when a section is closed again', async () => {
    const onSection = vi.fn();
    render(<BillPanel bill={REPLAY_MISSED.bill} onBillOpened={() => undefined} onSectionOpened={onSection} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open original bill' }));
    await userEvent.click(screen.getByRole('button', { name: 'Dates' }));
    await userEvent.click(screen.getByRole('button', { name: 'Dates' }));
    expect(onSection).toHaveBeenCalledTimes(1);
  });

  it('keeps the bill closed until asked', () => {
    render(<BillPanel bill={REPLAY_MISSED.bill} onBillOpened={() => undefined} onSectionOpened={() => undefined} />);
    expect(screen.getByRole('button', { name: 'Open original bill' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Dates', { selector: 'span' })).not.toBeVisible();
  });
});

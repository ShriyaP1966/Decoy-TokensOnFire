import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AmountSwap } from './AmountSwap';

describe('AmountSwap', () => {
  it('shows the amount as one readable value, with the swapped digits animated once the truth is known', () => {
    const { container } = render(<AmountSwap shown="₹81,500" truth="₹18,500" />);
    // One readable copy for screen readers; the animated characters are hidden from them.
    expect(screen.getByText('₹81,500', { selector: '.sr-only' })).toBeInTheDocument();
    expect(container.querySelectorAll('[aria-hidden="true"]').length).toBeGreaterThan(0);
    // The two swapped digits are separate pieces so they can trade places.
    expect(container.querySelectorAll('.amount__digit')).toHaveLength(2);
  });

  it('is plain text before the truth is known', () => {
    const { container } = render(<AmountSwap shown="₹81,500" />);
    expect(container.querySelectorAll('.amount__digit')).toHaveLength(0);
    expect(container.textContent).toBe('₹81,500');
  });

  it('does not animate when the two amounts differ in some other way (failure case)', () => {
    const { container } = render(<AmountSwap shown="₹81,500" truth="₹19,600" />);
    expect(container.querySelectorAll('.amount__digit')).toHaveLength(0);
  });
});

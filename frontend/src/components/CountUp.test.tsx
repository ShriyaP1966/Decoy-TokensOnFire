import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { COUNT_UP_MS, CountUp } from './CountUp';

/** A tiny animation clock so the test controls every frame. */
function fakeFrames() {
  let now = 1000;
  let queued: FrameRequestCallback | null = null;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    queued = cb;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {
    queued = null;
  });
  return (advanceMs: number) => {
    now += advanceMs;
    const cb = queued;
    queued = null;
    act(() => cb?.(now));
  };
}

function setMotion(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduced && query.includes('reduce'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('CountUp', () => {
  it('counts up from zero and ends on the exact text, in under 300 ms', () => {
    setMotion(false);
    const frame = fakeFrames();
    const { container } = render(<CountUp text="50%" />);
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toBe('0%');
    frame(100);
    const mid = Number(container.querySelector('[aria-hidden="true"]')?.textContent?.replace('%', ''));
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(50);
    frame(COUNT_UP_MS);
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(COUNT_UP_MS).toBeLessThan(300);
  });

  it('keeps one decimal place while counting and ends on the exact number', () => {
    setMotion(false);
    const frame = fakeFrames();
    const { container } = render(<CountUp text="16.7%" />);
    frame(100);
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toMatch(/^\d+\.\d%$/);
    frame(COUNT_UP_MS);
    expect(screen.getByText('16.7%')).toBeInTheDocument();
  });

  it('gives screen readers the final text, not the numbers in between', () => {
    setMotion(false);
    fakeFrames();
    const { container } = render(<CountUp text="50%" />);
    expect(container.querySelector('.sr-only')?.textContent).toBe('50%');
  });

  it('shows the final value at once when the visitor asked for reduced motion', () => {
    setMotion(true);
    const { container } = render(<CountUp text="50%" />);
    expect(container.textContent).toBe('50%');
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it('shows text that is not a number as it is', () => {
    setMotion(false);
    const { container } = render(<CountUp text="No data" />);
    expect(container.textContent).toBe('No data');
  });

  it('does not animate zero', () => {
    setMotion(false);
    const { container } = render(<CountUp text="0%" />);
    expect(container.textContent).toBe('0%');
  });

  it('shows the final value when the browser cannot report motion preferences', () => {
    vi.stubGlobal('matchMedia', undefined);
    const { container } = render(<CountUp text="3" />);
    expect(container.textContent).toBe('3');
  });

  it('never shows a negative number when the first frame is earlier than the start', () => {
    setMotion(false);
    let queued = null as FrameRequestCallback | null;
    vi.spyOn(performance, 'now').mockImplementation(() => 1000);
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      queued = cb;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {
      queued = null;
    });
    const { container } = render(<CountUp text="50%" />);
    const shown = () => container.querySelector('[aria-hidden="true"]')?.textContent ?? '';
    const seen: string[] = [shown()];
    // Frame times: 44 ms and 1 ms before the start, then exactly at the start, then later.
    for (const time of [956, 999, 1000, 1100]) {
      const cb = queued;
      queued = null;
      act(() => cb?.(time));
      seen.push(shown());
    }
    for (const text of seen.filter((t) => t !== '')) {
      expect(text).not.toMatch(/-/);
      expect(Number.parseFloat(text)).toBeGreaterThanOrEqual(0);
    }
    expect(seen[1]).toBe('0%');
    expect(Number.parseFloat(seen[4])).toBeGreaterThan(0);
  });
});

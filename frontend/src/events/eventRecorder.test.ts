import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError } from '../api/errors';
import type { ReviewEvent } from '../api/types';
import { EventRecorder } from './eventRecorder';

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

describe('EventRecorder', () => {
  let clock = 1_000_000;
  const now = () => clock;
  beforeEach(() => {
    clock = 1_000_000;
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('records item_shown at 0 ms and later events relative to it', async () => {
    const sent: ReviewEvent[][] = [];
    const r = new EventRecorder('item-1', { send: async (e) => void sent.push(e), now });
    r.start();
    clock += 2200;
    r.record('section_opened', 'amounts');
    clock += 1900;
    r.record('decision_made');
    await r.flush();
    r.stop();
    expect(sent).toEqual([
      [
        { type: 'item_shown', t_ms: 0 },
        { type: 'section_opened', t_ms: 2200, target: 'amounts' },
        { type: 'decision_made', t_ms: 4100 },
      ],
    ]);
  });

  it('keeps counting after a refresh and does not send item_shown again', async () => {
    const storage = memoryStorage();
    const first = new EventRecorder('item-1', { send: async () => undefined, now, storage });
    first.start();
    first.stop();
    clock += 5000; // refresh
    const sent: ReviewEvent[][] = [];
    const second = new EventRecorder('item-1', { send: async (e) => void sent.push(e), now, storage });
    second.start();
    second.record('bill_opened');
    await second.flush();
    second.stop();
    expect(sent).toEqual([[{ type: 'bill_opened', t_ms: 5000 }]]);
    second.forget();
    expect(storage.getItem('decoy.item.item-1')).toBeNull();
  });

  it('sends at most 100 events per batch', async () => {
    const sent: ReviewEvent[][] = [];
    const r = new EventRecorder('item-1', { send: async (e) => void sent.push(e), now });
    for (let i = 0; i < 250; i++) r.record('summary_scrolled');
    await r.flush();
    expect(sent.map((b) => b.length)).toEqual([100, 100, 50]);
  });

  it('keeps events, in order, when an upload fails, and sends them next time (failure case)', async () => {
    let fail = true;
    const sent: ReviewEvent[][] = [];
    const r = new EventRecorder('item-1', {
      send: async (e) => {
        if (fail) throw new NetworkError();
        sent.push(e);
      },
      now,
    });
    r.record('bill_opened');
    clock += 100;
    r.record('section_opened', 'dates');
    await r.flush(); // fails
    expect(r.pending()).toBe(2);
    clock += 100;
    r.record('decision_made');
    fail = false;
    await r.flush();
    expect(r.pending()).toBe(0);
    expect(sent[0]?.map((e) => e.type)).toEqual(['bill_opened', 'section_opened', 'decision_made']);
  });

  it('never throws from flush, so a failed upload cannot block a decision (failure case)', async () => {
    const r = new EventRecorder('item-1', { send: async () => Promise.reject(new Error('boom')), now });
    r.record('bill_opened');
    await expect(r.flush()).resolves.toBeUndefined();
  });

  it('drops a batch the server will never accept instead of retrying forever (failure case)', async () => {
    const send = vi.fn(async () => {
      throw new ApiError(409, 'invalid_round_state', 'no');
    });
    const r = new EventRecorder('item-1', { send, now });
    r.record('bill_opened');
    await r.flush();
    await r.flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(r.pending()).toBe(0);
  });

  it('retries after a 429 or a 5xx rather than dropping', async () => {
    const send = vi.fn(async () => {
      throw new ApiError(503, 'x', 'x');
    });
    const r = new EventRecorder('item-1', { send, now });
    r.record('bill_opened');
    await r.flush();
    expect(r.pending()).toBe(1);
  });

  it('flushWithin gives up waiting when the server is slow', async () => {
    const r = new EventRecorder('item-1', { send: () => new Promise(() => undefined), now });
    r.record('bill_opened');
    const done = r.flushWithin(1500);
    await vi.advanceTimersByTimeAsync(1600);
    await expect(done).resolves.toBeUndefined();
  });

  it('does not send two batches at once', async () => {
    let active = 0;
    let max = 0;
    const r = new EventRecorder('item-1', {
      send: async () => {
        active++;
        max = Math.max(max, active);
        await new Promise((res) => setTimeout(res, 50));
        active--;
      },
      now,
    });
    r.record('bill_opened');
    const a = r.flush();
    r.record('decision_made');
    const b = r.flush();
    await vi.advanceTimersByTimeAsync(500);
    await Promise.all([a, b]);
    expect(max).toBe(1);
    expect(r.pending()).toBe(0);
  });

  it('uploads automatically on a timer', async () => {
    const send = vi.fn(async () => undefined);
    const r = new EventRecorder('item-1', { send, now, autoFlushMs: 3000 });
    r.start();
    await vi.advanceTimersByTimeAsync(3100);
    r.stop();
    expect(send).toHaveBeenCalledTimes(1);
  });
});

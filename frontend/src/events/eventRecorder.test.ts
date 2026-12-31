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
    await first.flush(); // item_shown reaches the server before the refresh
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

describe('EventRecorder: nothing is lost and nothing is saved twice', () => {
  let clock = 1_000_000;
  const now = () => clock;
  beforeEach(() => {
    clock = 1_000_000;
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  const down = async () => {
    throw new ApiError(503, 'x', 'x');
  };

  it('keeps events the server never confirmed through a refresh, and sends them afterwards', async () => {
    const storage = memoryStorage();
    const first = new EventRecorder('item-1', { send: down, now, storage });
    first.start();
    clock += 700;
    first.record('bill_opened');
    await first.flush(); // the server is down
    first.stop();
    clock += 4000; // refresh while the server is still down

    const sent: ReviewEvent[][] = [];
    const second = new EventRecorder('item-1', { send: async (e) => void sent.push(e), now, storage });
    second.start(); // item_shown is NOT recorded a second time
    clock += 100;
    second.record('section_opened', 'dates');
    await second.flush();
    expect(sent).toEqual([
      [
        { type: 'item_shown', t_ms: 0 },
        { type: 'bill_opened', t_ms: 700 },
        { type: 'section_opened', t_ms: 4800, target: 'dates' },
      ],
    ]);
  });

  it('keeps a batch that is on its way until the server confirms it, and sends it again with the same times', async () => {
    const storage = memoryStorage();
    const first = new EventRecorder('item-1', { send: () => new Promise(() => undefined), now, storage });
    first.start();
    clock += 300;
    first.record('bill_opened');
    void first.flush(); // never answers: the page is refreshed while the batch is in flight
    await vi.advanceTimersByTimeAsync(10);

    const sent: ReviewEvent[][] = [];
    const second = new EventRecorder('item-1', { send: async (e) => void sent.push(e), now, storage });
    await second.flush();
    // Exactly the same events with exactly the same times: the server ignores any it already has.
    expect(sent).toEqual([
      [
        { type: 'item_shown', t_ms: 0 },
        { type: 'bill_opened', t_ms: 300 },
      ],
    ]);
  });

  it('removes saved events once the server has confirmed them', async () => {
    const storage = memoryStorage();
    const r = new EventRecorder('item-1', { send: async () => undefined, now, storage });
    r.start();
    expect(storage.getItem('decoy.events.item-1')).not.toBeNull();
    await r.flush();
    expect(storage.getItem('decoy.events.item-1')).toBeNull();
  });

  it('records decision_made once, at a fixed time, however many times the decision is tried', async () => {
    const sent: ReviewEvent[][] = [];
    let fail = true;
    const r = new EventRecorder('item-1', {
      send: async (e) => {
        if (fail) throw new ApiError(502, 'x', 'x');
        sent.push(e);
      },
      now,
    });
    clock += 2000;
    const first = r.recordDecisionMade();
    await r.flush(); // fails
    clock += 9000; // the reader waits, then presses "Try again"
    const second = r.recordDecisionMade();
    expect(second).toBe(first);
    expect(r.pending()).toBe(1); // still one decision_made, not two
    fail = false;
    await r.flush();
    expect(sent.flat().filter((e) => e.type === 'decision_made')).toEqual([{ type: 'decision_made', t_ms: 2000 }]);
  });

  it('does not send decision_made again once the server has it', async () => {
    const send = vi.fn(async () => undefined);
    const r = new EventRecorder('item-1', { send, now });
    r.recordDecisionMade();
    await r.flush();
    r.recordDecisionMade(); // "Try again" after the decision itself failed
    await r.flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('after a refresh, "Try again" reuses the first decision_made time instead of making a new one', async () => {
    const storage = memoryStorage();
    const first = new EventRecorder('item-1', { send: down, now, storage });
    first.start();
    clock += 1500;
    const t = first.recordDecisionMade();
    await first.flush();
    first.stop();
    clock += 30_000; // refresh much later

    const sent: ReviewEvent[][] = [];
    const second = new EventRecorder('item-1', { send: async (e) => void sent.push(e), now, storage });
    second.start();
    expect(second.recordDecisionMade()).toBe(t);
    await second.flush();
    expect(sent.flat().filter((e) => e.type === 'decision_made')).toEqual([{ type: 'decision_made', t_ms: 1500 }]);
  });

  it('forget() removes everything saved for the claim and stops saving', async () => {
    const storage = memoryStorage();
    const r = new EventRecorder('item-1', { send: down, now, storage });
    r.start();
    r.recordDecisionMade();
    r.forget();
    r.record('bill_opened');
    for (const key of ['decoy.item.item-1', 'decoy.events.item-1', 'decoy.decided.item-1']) {
      expect(storage.getItem(key)).toBeNull();
    }
  });

  it('ignores saved events that do not look right instead of sending them (failure case)', async () => {
    const storage = memoryStorage();
    storage.setItem(
      'decoy.events.item-1',
      JSON.stringify([{ type: 'hack', t_ms: 1 }, { type: 'bill_opened' }, null, 'x', { type: 'bill_opened', t_ms: 40 }]),
    );
    const sent: ReviewEvent[][] = [];
    const r = new EventRecorder('item-1', { send: async (e) => void sent.push(e), now, storage });
    await r.flush();
    expect(sent).toEqual([[{ type: 'bill_opened', t_ms: 40 }]]);
    storage.setItem('decoy.events.item-2', '{not json');
    expect(() => new EventRecorder('item-2', { send: async () => undefined, now, storage })).not.toThrow();
  });

  it('knows when events are waiting because the server is unreachable, and not for other failures', async () => {
    const r = new EventRecorder('item-1', { send: down, now });
    r.record('bill_opened');
    await r.flush();
    expect(r.blockedByOutage()).toBe(true);

    const network = new EventRecorder('item-2', { send: async () => Promise.reject(new NetworkError()), now });
    network.record('bill_opened');
    await network.flush();
    expect(network.blockedByOutage()).toBe(true);

    const broken = new EventRecorder('item-3', { send: async () => Promise.reject(new ApiError(500, 'x', 'x')), now });
    broken.record('bill_opened');
    await broken.flush();
    expect(broken.pending()).toBe(1); // still kept for a retry
    expect(broken.blockedByOutage()).toBe(false); // but a 500 is not an outage

    let fail = true;
    const recovering = new EventRecorder('item-4', {
      send: async () => {
        if (fail) throw new NetworkError();
      },
      now,
    });
    recovering.record('bill_opened');
    await recovering.flush();
    fail = false;
    await recovering.flush();
    expect(recovering.blockedByOutage()).toBe(false);
  });
  it('sends nothing more for a claim once it is decided (the server only takes events for the current claim)', async () => {
    const sent: ReviewEvent[][] = [];
    const storage = memoryStorage();
    const r = new EventRecorder('item-5', { send: async (e) => void sent.push(e), now, storage });
    r.start();
    r.recordDecisionMade();
    await r.flush();
    expect(sent).toHaveLength(1);

    r.forget();
    // Things that happen while the old claim is still on screen, and the recorder being started or stopped again.
    r.record('bill_opened');
    r.record('summary_scrolled');
    r.start();
    r.stop();
    await r.flush();
    expect(sent).toHaveLength(1);
    expect(r.pending()).toBe(0);
    // A claim that comes back after it was decided does not announce itself as newly shown either.
    const again = new EventRecorder('item-5', { send: async (e) => void sent.push(e), now, storage });
    again.forget();
    again.start();
    await again.flush();
    expect(sent).toHaveLength(1);
  });
});

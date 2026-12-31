import { ApiError, LeakGuardError } from '../api/errors';
import type { EventType, ReviewEvent, Section } from '../api/types';

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface RecorderDeps {
  /** Sends one batch (max 100 events). Rejects on failure. */
  send: (events: ReviewEvent[]) => Promise<unknown>;
  now?: () => number;
  /** Keeps the time the claim first appeared, so a refresh keeps counting. */
  storage?: StorageLike | null;
  autoFlushMs?: number;
}

const MAX_BATCH = 100;

/** A failure that will never succeed on retry (the server said "no"). Such a batch is dropped. */
function isPermanent(error: unknown): boolean {
  if (error instanceof LeakGuardError) return true;
  return error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429;
}

/**
 * Collects the events for ONE claim and sends them in batches.
 * - times are milliseconds since the claim first appeared (survives a refresh)
 * - a failed upload keeps the events, in order, and tries again later
 * - flush() never throws, so a failed upload can never block a decision
 */
export class EventRecorder {
  private queue: ReviewEvent[] = [];
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private failures = 0;
  private retryAt = 0;
  private startedAt: number;
  private shown: boolean;
  private readonly now: () => number;
  private readonly storage: StorageLike | null;
  private readonly key: string;

  constructor(
    itemId: string,
    private readonly deps: RecorderDeps,
  ) {
    this.now = deps.now ?? Date.now;
    this.storage = deps.storage ?? null;
    this.key = `decoy.item.${itemId}`;
    const saved = this.load();
    this.shown = saved !== null;
    this.startedAt = saved ?? this.now();
  }

  private load(): number | null {
    try {
      const raw = this.storage?.getItem(this.key);
      const n = raw ? Number(raw) : NaN;
      return Number.isFinite(n) ? n : null;
    } catch {
      return null;
    }
  }

  /** Records item_shown (once per claim, even across refreshes) and starts automatic uploads. */
  start(): void {
    if (!this.shown) {
      this.shown = true;
      try {
        this.storage?.setItem(this.key, String(this.startedAt));
      } catch {
        /* time still counts for this page view */
      }
      this.queue.push({ type: 'item_shown', t_ms: 0 });
    }
    if (!this.timer) {
      this.timer = setInterval(() => {
        if (this.now() >= this.retryAt) void this.flush();
      }, this.deps.autoFlushMs ?? 3000);
    }
  }

  /** Milliseconds since the claim first appeared. */
  elapsedMs(): number {
    return Math.max(0, this.now() - this.startedAt);
  }

  record(type: EventType, target?: Section): void {
    this.queue.push({ type, t_ms: this.elapsedMs(), ...(target ? { target } : {}) });
  }

  pending(): number {
    return this.queue.length;
  }

  /** Sends everything queued. Resolves when done or when a batch failed. Never throws. */
  async flush(): Promise<void> {
    while (this.running) await this.running;
    if (this.queue.length === 0) return;
    this.running = this.drain().finally(() => {
      this.running = null;
    });
    await this.running;
  }

  /** flush(), but gives up waiting after `ms` so a slow upload cannot hold up a decision. */
  async flushWithin(ms: number): Promise<void> {
    await Promise.race([this.flush(), new Promise<void>((resolve) => setTimeout(resolve, ms))]);
  }

  private async drain(): Promise<void> {
    while (this.queue.length > 0) {
      const batch = this.queue.splice(0, MAX_BATCH);
      try {
        await this.deps.send(batch);
        this.failures = 0;
      } catch (e) {
        if (isPermanent(e)) continue; // drop: the server will never accept this batch
        this.queue.unshift(...batch); // keep the events, in order, for the next attempt
        this.failures += 1;
        this.retryAt = this.now() + Math.min(1000 * 2 ** this.failures, 15000);
        return;
      }
    }
  }

  /** Stops automatic uploads. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Forget the saved start time (call after the decision is recorded). */
  forget(): void {
    try {
      this.storage?.removeItem(this.key);
    } catch {
      /* ignore */
    }
  }
}

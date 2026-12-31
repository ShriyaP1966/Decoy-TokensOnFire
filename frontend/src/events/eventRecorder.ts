import { ApiError, isServerUnavailable, LeakGuardError } from '../api/errors';
import type { EventType, ReviewEvent, Section } from '../api/types';

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface RecorderDeps {
  /** Sends one batch (max 100 events). Rejects on failure. */
  send: (events: ReviewEvent[]) => Promise<unknown>;
  now?: () => number;
  /** Keeps the time the claim first appeared, and the events the server has not confirmed yet, across a refresh. */
  storage?: StorageLike | null;
  autoFlushMs?: number;
}

const MAX_BATCH = 100;
/** Every event type in the contract. Typed as a record so a new type added to the contract cannot be forgotten here. */
const EVENT_TYPES: Record<EventType, true> = {
  item_shown: true,
  bill_opened: true,
  section_opened: true,
  summary_scrolled: true,
  decision_made: true,
};

/** A failure that will never succeed on retry (the server said "no"). Such a batch is dropped. */
function isPermanent(error: unknown): boolean {
  if (error instanceof LeakGuardError) return true;
  return error instanceof ApiError && error.status >= 400 && error.status < 500 && error.status !== 429;
}

/**
 * Collects the events for ONE claim and sends them in batches.
 * - times are milliseconds since the claim first appeared (survives a refresh)
 * - a failed upload keeps the events, in order, and tries again later
 * - events the server has not confirmed are kept in sessionStorage, so a refresh cannot lose them
 * - nothing is saved twice: a batch is sent again with exactly the same times, and the server ignores an
 *   event it already has (same claim, type, time and target). decision_made is recorded once per claim.
 * - flush() never throws, so a failed upload can never stop a decision from being tried
 */
export class EventRecorder {
  private queue: ReviewEvent[] = [];
  /** The batch being sent right now. It stays saved until the server confirms it. */
  private inflight: ReviewEvent[] = [];
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private failures = 0;
  private retryAt = 0;
  private startedAt: number;
  private shown: boolean;
  private decisionAt: number | null;
  private decisionSent = false;
  private lastFailureUnavailable = false;
  /** The claim is decided: nothing more is recorded or sent for it (the server only takes events for the current claim). */
  private forgotten = false;
  private readonly now: () => number;
  private readonly storage: StorageLike | null;
  private readonly key: string;
  private readonly queueKey: string;
  private readonly decidedKey: string;

  constructor(
    itemId: string,
    private readonly deps: RecorderDeps,
  ) {
    this.now = deps.now ?? Date.now;
    this.storage = deps.storage ?? null;
    this.key = `decoy.item.${itemId}`;
    this.queueKey = `decoy.events.${itemId}`;
    this.decidedKey = `decoy.decided.${itemId}`;
    const saved = this.loadNumber(this.key);
    this.shown = saved !== null;
    this.startedAt = saved ?? this.now();
    this.decisionAt = this.loadNumber(this.decidedKey);
    this.queue = this.loadQueue();
  }

  private loadNumber(key: string): number | null {
    try {
      const raw = this.storage?.getItem(key);
      const n = raw ? Number(raw) : NaN;
      return Number.isFinite(n) ? n : null;
    } catch {
      return null;
    }
  }

  /** Events from before a refresh that the server never confirmed. Anything that does not look right is ignored. */
  private loadQueue(): ReviewEvent[] {
    try {
      const raw = this.storage?.getItem(this.queueKey);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (e): e is ReviewEvent =>
          typeof e === 'object' &&
          e !== null &&
          Object.prototype.hasOwnProperty.call(EVENT_TYPES, (e as ReviewEvent).type) &&
          Number.isFinite((e as ReviewEvent).t_ms),
      );
    } catch {
      return [];
    }
  }

  private persist(): void {
    if (this.forgotten || !this.storage) return;
    const all = [...this.inflight, ...this.queue];
    try {
      if (all.length === 0) this.storage.removeItem(this.queueKey);
      else this.storage.setItem(this.queueKey, JSON.stringify(all));
    } catch {
      /* the events are still in memory for this page view */
    }
  }

  /** Records item_shown (once per claim, even across refreshes) and starts automatic uploads. */
  start(): void {
    if (this.forgotten) return;
    if (!this.shown) {
      this.shown = true;
      try {
        this.storage?.setItem(this.key, String(this.startedAt));
      } catch {
        /* time still counts for this page view */
      }
      this.queue.push({ type: 'item_shown', t_ms: 0 });
      this.persist();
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
    if (this.forgotten) return;
    this.queue.push({ type, t_ms: this.elapsedMs(), ...(target ? { target } : {}) });
    this.persist();
  }

  /**
   * Records decision_made ONCE for this claim, at a fixed time, and returns that time.
   * Pressing "Try again" after a failure, or refreshing in between, sends the very same event again, so the
   * server (which ignores an event it already has) never ends up with two.
   */
  recordDecisionMade(): number {
    if (this.decisionAt === null) {
      this.decisionAt = this.elapsedMs();
      try {
        this.storage?.setItem(this.decidedKey, String(this.decisionAt));
      } catch {
        /* the time is still kept for this page view */
      }
    }
    const t = this.decisionAt;
    const waiting = [...this.inflight, ...this.queue].some((e) => e.type === 'decision_made' && e.t_ms === t);
    if (!waiting && !this.decisionSent) {
      this.queue.push({ type: 'decision_made', t_ms: t });
      this.persist();
    }
    return t;
  }

  pending(): number {
    return this.queue.length;
  }

  /** Events are waiting because the last upload failed with the server unreachable or waking up. */
  blockedByOutage(): boolean {
    return this.queue.length > 0 && this.lastFailureUnavailable;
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
      this.inflight = batch;
      this.persist(); // still saved while it is on its way
      try {
        await this.deps.send(batch);
        this.inflight = [];
        this.failures = 0;
        this.lastFailureUnavailable = false;
        if (batch.some((e) => e.type === 'decision_made')) this.decisionSent = true;
        this.persist();
      } catch (e) {
        this.inflight = [];
        if (isPermanent(e)) {
          this.persist();
          continue; // drop: the server will never accept this batch
        }
        this.queue.unshift(...batch); // keep the events, in order, for the next attempt
        this.failures += 1;
        this.lastFailureUnavailable = isServerUnavailable(e);
        this.retryAt = this.now() + Math.min(1000 * 2 ** this.failures, 15000);
        this.persist();
        return;
      }
    }
  }

  /** Stops automatic uploads. */
  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Forget everything saved for this claim (call after the decision is recorded). Nothing more is sent for it. */
  forget(): void {
    this.forgotten = true;
    this.queue = [];
    this.inflight = [];
    try {
      this.storage?.removeItem(this.key);
      this.storage?.removeItem(this.queueKey);
      this.storage?.removeItem(this.decidedKey);
    } catch {
      /* ignore */
    }
  }
}

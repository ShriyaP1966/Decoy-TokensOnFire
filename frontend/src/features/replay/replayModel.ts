import type { ReviewEvent, Section } from '../../api/types';
import { SECTION_LABEL, formatSeconds } from '../../lib/format';

/** Places on the replay stage a ghost cursor can point at. */
export type AnchorKey = 'summary-top' | 'summary-list' | 'bill' | 'decision' | `section:${Section}`;

export function anchorFor(e: ReviewEvent): AnchorKey {
  switch (e.type) {
    case 'item_shown':
      return 'summary-top';
    case 'summary_scrolled':
      return 'summary-list';
    case 'bill_opened':
      return 'bill';
    case 'section_opened':
      return e.target ? `section:${e.target}` : 'bill';
    case 'decision_made':
      return 'decision';
  }
}

/** A plain-words description for the event list. */
export function describeEvent(e: ReviewEvent, decision?: 'approve' | 'flag'): string {
  switch (e.type) {
    case 'item_shown':
      return 'The claim appeared';
    case 'summary_scrolled':
      return 'Scrolled the AI summary';
    case 'bill_opened':
      return 'Opened the original bill';
    case 'section_opened':
      return e.target ? `Opened the ${SECTION_LABEL[e.target]} section of the bill` : 'Opened a section of the bill';
    case 'decision_made':
      return decision === 'flag' ? 'Decided: flag a problem' : decision === 'approve' ? 'Decided: approve' : 'Made a decision';
  }
}

export function sortEvents(events: readonly ReviewEvent[]): ReviewEvent[] {
  return events.map((e, i) => ({ e, i })).sort((a, b) => a.e.t_ms - b.e.t_ms || a.i - b.i).map((x) => x.e);
}

/** How long the replay lasts: the last event plus a short pause so the end state is visible. */
export function replayDuration(events: readonly ReviewEvent[]): number {
  const last = events.reduce((max, e) => Math.max(max, e.t_ms), 0);
  return Math.max(last + 800, 1500);
}

export interface Point {
  t: number;
  x: number;
  y: number;
}

const MOVE_MS = 700;

function ease(p: number): number {
  return p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
}

/**
 * Where the ghost cursor is at time t. It rests on each place and travels to the next one,
 * arriving exactly when the next event happened. With `smooth` off (reduced motion) it jumps.
 */
export function cursorAt(points: readonly Point[], t: number, smooth: boolean): { x: number; y: number } | null {
  const first = points[0];
  if (!first) return null;
  if (t <= first.t) return { x: first.x, y: first.y };
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i] as Point;
    const b = points[i + 1] as Point;
    if (t < b.t) {
      if (!smooth) return { x: a.x, y: a.y };
      const moveStart = Math.max(a.t, b.t - MOVE_MS);
      if (t <= moveStart) return { x: a.x, y: a.y };
      const p = ease((t - moveStart) / (b.t - moveStart));
      return { x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p };
    }
  }
  const last = points[points.length - 1] as Point;
  return { x: last.x, y: last.y };
}

export interface ReplayState {
  billOpened: boolean;
  openedSections: Set<Section>;
  decided: boolean;
  /** Index of the latest event at or before t, or -1. */
  currentIndex: number;
}

export function stateAt(events: readonly ReviewEvent[], t: number): ReplayState {
  const state: ReplayState = { billOpened: false, openedSections: new Set(), decided: false, currentIndex: -1 };
  events.forEach((e, i) => {
    if (e.t_ms > t) return;
    state.currentIndex = i;
    if (e.type === 'bill_opened') state.billOpened = true;
    if (e.type === 'section_opened' && e.target) {
      state.billOpened = true;
      state.openedSections.add(e.target);
    }
    if (e.type === 'decision_made') state.decided = true;
  });
  return state;
}

/** Facts for the page headline, taken only from the recorded events. */
export function summariseEvents(events: readonly ReviewEvent[]) {
  const opened = new Set<Section>();
  for (const e of events) if (e.type === 'section_opened' && e.target) opened.add(e.target);
  const decisionAt = events.find((e) => e.type === 'decision_made')?.t_ms ?? null;
  return {
    billEverOpened: events.some((e) => e.type === 'bill_opened' || e.type === 'section_opened'),
    openedSections: opened,
    decisionAt,
    decisionText: decisionAt === null ? null : formatSeconds(decisionAt),
  };
}

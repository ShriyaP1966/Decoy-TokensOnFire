import { describe, expect, it } from 'vitest';
import type { ReviewEvent } from '../../api/types';
import {
  anchorFor,
  cursorAt,
  describeEvent,
  replayDuration,
  sortEvents,
  stateAt,
  summariseEvents,
} from './replayModel';

const events: ReviewEvent[] = [
  { type: 'item_shown', t_ms: 0 },
  { type: 'summary_scrolled', t_ms: 1400 },
  { type: 'bill_opened', t_ms: 2000 },
  { type: 'section_opened', t_ms: 2600, target: 'amounts' },
  { type: 'decision_made', t_ms: 4100 },
];

describe('replay model', () => {
  it('maps each event to a place on the stage, using the section the event names', () => {
    expect(anchorFor({ type: 'item_shown', t_ms: 0 })).toBe('summary-top');
    expect(anchorFor({ type: 'section_opened', t_ms: 1, target: 'dates' })).toBe('section:dates');
    expect(anchorFor({ type: 'decision_made', t_ms: 1 })).toBe('decision');
  });

  it('falls back to the bill when a section event names no section (failure case)', () => {
    expect(anchorFor({ type: 'section_opened', t_ms: 1 })).toBe('bill');
  });

  it('describes events in plain words', () => {
    expect(describeEvent(events[3] as ReviewEvent)).toBe('Opened the Amounts section of the bill');
    expect(describeEvent(events[4] as ReviewEvent, 'approve')).toBe('Decided: approve');
    expect(describeEvent(events[4] as ReviewEvent, 'flag')).toBe('Decided: flag a problem');
  });

  it('sorts events by time and keeps the original order for ties', () => {
    const sorted = sortEvents([
      { type: 'decision_made', t_ms: 5 },
      { type: 'bill_opened', t_ms: 1 },
      { type: 'section_opened', t_ms: 1, target: 'dates' },
    ]);
    expect(sorted.map((e) => e.type)).toEqual(['bill_opened', 'section_opened', 'decision_made']);
  });

  it('lasts a little longer than the last event, and never less than 1.5 s', () => {
    expect(replayDuration(events)).toBe(4900);
    expect(replayDuration([])).toBe(1500);
  });

  it('tracks what has happened by time t', () => {
    expect(stateAt(events, 0)).toMatchObject({ billOpened: false, decided: false, currentIndex: 0 });
    const mid = stateAt(events, 2700);
    expect(mid.billOpened).toBe(true);
    expect([...mid.openedSections]).toEqual(['amounts']);
    expect(mid.decided).toBe(false);
    expect(stateAt(events, 9999)).toMatchObject({ decided: true, currentIndex: 4 });
  });

  it('knows the bill was never opened when there is no bill event (failure case)', () => {
    const s = summariseEvents([
      { type: 'item_shown', t_ms: 0 },
      { type: 'decision_made', t_ms: 1500 },
    ]);
    expect(s.billEverOpened).toBe(false);
    expect(s.decisionText).toBe('1.5 s');
    expect(summariseEvents([]).decisionText).toBeNull();
  });
});

describe('cursorAt', () => {
  const pts = [
    { t: 0, x: 0, y: 0 },
    { t: 2000, x: 100, y: 50 },
    { t: 3000, x: 200, y: 0 },
  ];

  it('rests at the first place until the first move', () => {
    expect(cursorAt(pts, 0, true)).toEqual({ x: 0, y: 0 });
    expect(cursorAt(pts, 1000, true)).toEqual({ x: 0, y: 0 });
  });

  it('arrives exactly when the next event happened', () => {
    expect(cursorAt(pts, 2000, true)).toEqual({ x: 100, y: 50 });
    expect(cursorAt(pts, 3000, true)).toEqual({ x: 200, y: 0 });
    expect(cursorAt(pts, 99999, true)).toEqual({ x: 200, y: 0 });
  });

  it('is part-way between places while travelling', () => {
    const p = cursorAt(pts, 1650, true);
    expect(p?.x).toBeGreaterThan(0);
    expect(p?.x).toBeLessThan(100);
  });

  it('jumps instead of travelling when smooth movement is off (reduced motion)', () => {
    expect(cursorAt(pts, 1999, false)).toEqual({ x: 0, y: 0 });
    expect(cursorAt(pts, 2000, false)).toEqual({ x: 100, y: 50 });
  });

  it('returns null when there is nothing to point at (failure case)', () => {
    expect(cursorAt([], 100, true)).toBeNull();
  });
});

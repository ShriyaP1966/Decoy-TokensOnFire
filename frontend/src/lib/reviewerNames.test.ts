import { describe, expect, it } from 'vitest';
import { displayNames } from './reviewerNames';

const r = (reviewer_id: string, nickname: string) => ({ reviewer_id, nickname });

describe('displayNames', () => {
  it('leaves nicknames that are used once exactly as they are', () => {
    const names = displayNames([r('a', 'Heron'), r('b', 'Teal')]);
    expect([...names.values()]).toEqual(['Heron', 'Teal']);
  });

  it('numbers reviewers who share a nickname, in the order given, and no one else', () => {
    const names = displayNames([r('a', 'Alex'), r('b', 'Teal'), r('c', 'Alex')]);
    expect(names.get('a')).toBe('Alex (1)');
    expect(names.get('b')).toBe('Teal');
    expect(names.get('c')).toBe('Alex (2)');
  });

  it('ignores case and spaces around the nickname when looking for a match, and keeps the letters as sent', () => {
    const names = displayNames([r('a', 'Alex'), r('b', ' alex ')]);
    expect(names.get('a')).toBe('Alex (1)');
    expect(names.get('b')).toBe('alex (2)');
  });

  it('handles an empty list', () => {
    expect(displayNames([]).size).toBe(0);
  });
});

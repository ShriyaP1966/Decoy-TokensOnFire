import type { Reviewer } from '../api/types';

/**
 * The name to show for each reviewer on a team page. Nicknames are not unique, so when two reviewers on a team chose the
 * same one they are told apart by their place in the API's list: "Alex (1)" and "Alex (2)". A nickname used once is
 * shown exactly as it came from the API. Comparison ignores case and surrounding spaces.
 */
export function displayNames(reviewers: readonly Pick<Reviewer, 'reviewer_id' | 'nickname'>[]): Map<string, string> {
  const key = (n: string) => n.trim().toLowerCase();
  const total = new Map<string, number>();
  for (const r of reviewers) total.set(key(r.nickname), (total.get(key(r.nickname)) ?? 0) + 1);

  const seen = new Map<string, number>();
  const names = new Map<string, string>();
  for (const r of reviewers) {
    const k = key(r.nickname);
    const nth = (seen.get(k) ?? 0) + 1;
    seen.set(k, nth);
    names.set(r.reviewer_id, (total.get(k) ?? 0) > 1 ? `${r.nickname.trim()} (${nth})` : r.nickname);
  }
  return names;
}

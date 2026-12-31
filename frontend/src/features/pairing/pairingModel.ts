import type { BestPair, ErrorType, Pairs } from '../../api/types';
import { ERROR_TYPES } from '../../api/types';
import { displayNames } from '../../lib/reviewerNames';

export type Coverage = Record<ErrorType, boolean>;

function emptyCoverage(): Coverage {
  return Object.fromEntries(ERROR_TYPES.map((t) => [t, false])) as Coverage;
}

export interface PairSummary {
  nameA: string;
  nameB: string;
  /** Segments each reviewer fills on their own shield. */
  a: Coverage;
  b: Coverage;
  /** Segments filled once the two shields are joined. */
  joined: Coverage;
  onlyA: ErrorType[];
  onlyB: ErrorType[];
  both: ErrorType[];
  /** Error types nobody in the pair caught. */
  uncovered: ErrorType[];
}

function nameOf(names: Map<string, string>, id: string, fallback: string): string {
  return names.get(id) ?? fallback;
}

/** Turns the API's by_type coverage into everything the pairing screen shows. */
export function summarisePair(pairs: Pairs, best: BestPair): PairSummary {
  const a = emptyCoverage();
  const b = emptyCoverage();
  const joined = emptyCoverage();
  const onlyA: ErrorType[] = [];
  const onlyB: ErrorType[] = [];
  const both: ErrorType[] = [];
  const uncovered: ErrorType[] = [];

  for (const type of ERROR_TYPES) {
    const covered = best.by_type.find((t) => t.error_type === type)?.covered_by ?? [];
    const hasA = covered.includes('a');
    const hasB = covered.includes('b');
    a[type] = hasA;
    b[type] = hasB;
    joined[type] = hasA || hasB;
    if (hasA && hasB) both.push(type);
    else if (hasA) onlyA.push(type);
    else if (hasB) onlyB.push(type);
    else uncovered.push(type);
  }

  const names = displayNames(pairs.reviewers);
  return {
    nameA: nameOf(names, best.a, 'Reviewer A'),
    nameB: nameOf(names, best.b, 'Reviewer B'),
    a,
    b,
    joined,
    onlyA,
    onlyB,
    both,
    uncovered,
  };
}

export function coverageFromTypes(types: readonly ErrorType[]): Coverage {
  const c = emptyCoverage();
  for (const t of types) c[t] = true;
  return c;
}

/** "Wrong date and Swapped digits" style lists, using the given label function. */
export function listWords(items: readonly string[]): string {
  if (items.length === 0) return 'nothing';
  if (items.length === 1) return items[0] as string;
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

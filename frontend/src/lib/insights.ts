import type { Bill, ErrorType, Pairs, Planted, Results, TypeResult } from '../api/types';
import { ERROR_TYPES } from '../api/types';
import { ERROR_TYPE_LABEL, formatRupees } from './format';
import { displayNames } from './reviewerNames';

/* ------------------------------------------------------------------ money */

/**
 * Reads "₹63,000" or "₹1,25,000" exactly. Anything else (decimals, words, a missing symbol,
 * odd grouping) returns null, so the app never shows a money figure it is not sure about.
 */
export function parseRupees(text: string): number | null {
  const m = /^₹\s?(\d{1,3}(?:,\d{2,3})*|\d+)$/.exec(text.trim());
  if (!m) return null;
  const n = Number((m[1] as string).replace(/,/g, ''));
  return Number.isSafeInteger(n) ? n : null;
}

export interface MoneyImpact {
  direction: 'too_much' | 'too_little';
  amount: number;
}

/**
 * How much money a missed amount error would have moved: the amount the AI wrote
 * (planted.shown_value) against the bill's total (bill.total_amount).
 * Returns null unless the planted error is on the amounts and the figure can be read exactly.
 */
export function moneyImpact(bill: Bill, planted: Planted | null): MoneyImpact | null {
  if (!planted || planted.field !== 'amounts') return null;
  const shown = parseRupees(planted.shown_value);
  if (shown === null) return null;
  // If the stated true value can be read and disagrees with the bill, something is off: say nothing.
  const truth = parseRupees(planted.true_value);
  if (truth !== null && truth !== bill.total_amount) return null;
  const diff = shown - bill.total_amount;
  if (diff === 0) return null;
  return { direction: diff > 0 ? 'too_much' : 'too_little', amount: Math.abs(diff) };
}

export function moneySentence(impact: MoneyImpact): string {
  return `You just approved ${formatRupees(impact.amount)} too ${impact.direction === 'too_much' ? 'much' : 'little'}.`;
}

/* ---------------------------------------------------------------- results */

/** Worst first: approved (missed) beats wrong field, then the larger share, then the fixed type order. */
export function weakestType(byType: readonly TypeResult[]): TypeResult | null {
  const weak = byType
    .map((t, index) => ({ t, index }))
    .filter(({ t }) => t.missed + t.wrong_reason > 0);
  weak.sort(
    (a, b) =>
      b.t.missed - a.t.missed ||
      b.t.wrong_reason - a.t.wrong_reason ||
      (b.t.missed + b.t.wrong_reason) / Math.max(b.t.planted, 1) - (a.t.missed + a.t.wrong_reason) / Math.max(a.t.planted, 1) ||
      a.index - b.index,
  );
  return weak[0]?.t ?? null;
}

export interface Finding {
  kind: 'perfect' | 'gap' | 'none';
  text: string;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** One sentence: the main thing the data says. */
export function resultsFinding(results: Results): Finding {
  const planted = results.catch_rate.total;
  const caught = results.catch_rate.count;
  if (planted === 0) {
    return { kind: 'none', text: 'This round had no planted errors, so there is nothing to score yet.' };
  }
  const worst = weakestType(results.by_type);
  if (!worst && caught === planted) {
    return {
      kind: 'perfect',
      text:
        results.round === 1
          ? `You caught all ${planted} planted ${plural(planted, 'error', 'errors')}, so no blind spot was found yet. Round 2 looks harder.`
          : `You caught all ${planted} planted ${plural(planted, 'error', 'errors')} again, so no blind spot was found.`,
    };
  }
  const head = `You caught ${caught} of ${planted} planted ${plural(planted, 'error', 'errors')}.`;
  if (!worst) return { kind: 'gap', text: head };
  const label = ERROR_TYPE_LABEL[worst.error_type];
  const detail =
    worst.missed > 0
      ? `you approved ${worst.missed} of ${worst.planted} ${plural(worst.planted, 'claim', 'claims')} with this error`
      : `you flagged ${worst.wrong_reason} of ${worst.planted} ${plural(worst.planted, 'claim', 'claims')} with this error but picked the wrong part`;
  return { kind: 'gap', text: `${head} Your biggest gap: ${label}, where ${detail}.` };
}

/* ------------------------------------------------------------------- team */

export interface TeamInsight {
  tone: 'empty' | 'waiting' | 'gap' | 'single' | 'ok';
  text: string;
  /** Types nobody on the team caught. */
  uncovered: ErrorType[];
  /** Types caught by exactly one reviewer (with their nickname). */
  singles: { type: ErrorType; nickname: string }[];
  /** How many reviewers caught each type. */
  catchers: Record<ErrorType, string[]>;
}

const words = (items: readonly string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

/** The main gap in the team, from the pairs route only. */
export function teamInsight(pairs: Pairs): TeamInsight {
  const { reviewers } = pairs;
  const catchers = Object.fromEntries(ERROR_TYPES.map((t) => [t, [] as string[]])) as Record<ErrorType, string[]>;
  const names = displayNames(reviewers);
  for (const r of reviewers) for (const t of r.caught_types) catchers[t].push(names.get(r.reviewer_id) ?? r.nickname);

  const uncovered = ERROR_TYPES.filter((t) => catchers[t].length === 0);
  const singles = ERROR_TYPES.filter((t) => catchers[t].length === 1).map((t) => ({
    type: t,
    nickname: catchers[t][0] as string,
  }));
  const label = (types: readonly ErrorType[]) => words(types.map((t) => ERROR_TYPE_LABEL[t]));

  if (reviewers.length === 0) {
    return { tone: 'empty', text: 'Nobody on this team has finished Round 1 yet, so there is no gap to show.', uncovered, singles: [], catchers };
  }
  if (reviewers.length === 1) {
    const only = reviewers[0]?.nickname ?? 'The reviewer';
    return {
      tone: 'waiting',
      text:
        uncovered.length > 0
          ? `Only ${only} has finished, so the team gap cannot be judged yet. ${only} did not catch ${label(uncovered)}.`
          : `Only ${only} has finished, so the team gap cannot be judged yet.`,
      uncovered,
      singles: [],
      catchers,
    };
  }
  if (uncovered.length > 0) {
    return {
      tone: 'gap',
      text: `Main gap: nobody on the team caught ${label(uncovered)}.`,
      uncovered,
      singles,
      catchers,
    };
  }
  if (singles.length > 0) {
    const first = singles[0];
    return {
      tone: 'single',
      text: `Main gap: only ${first?.nickname} caught ${ERROR_TYPE_LABEL[first?.type as ErrorType]}${singles.length > 1 ? `, and ${singles.length - 1} more ${plural(singles.length - 1, 'type depends', 'types depend')} on one person` : ''}. Nobody else on the team caught ${singles.length > 1 ? 'them' : 'it'}.`,
      uncovered,
      singles,
      catchers,
    };
  }
  return {
    tone: 'ok',
    text: 'No gap found: every error type was caught by at least two reviewers.',
    uncovered,
    singles,
    catchers,
  };
}

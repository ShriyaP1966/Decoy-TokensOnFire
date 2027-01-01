import type { ErrorType, Outcome, Rate, Section } from '../api/types';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** 12000 -> "₹12,000" (Indian digit grouping). */
export function formatRupees(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}

/** "2026-11-03" -> "3 November 2026". No time zones involved. */
export function formatDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const month = MONTHS[(m ?? 1) - 1];
  if (!y || !d || !month) return iso;
  return `${d} ${month} ${y}`;
}

export const SECTION_LABEL: Record<Section, string> = {
  patient: 'Patient',
  dates: 'Dates',
  amounts: 'Amounts',
  exclusions: 'Exclusions',
};

export const ERROR_TYPE_LABEL: Record<ErrorType, string> = {
  swapped_digits: 'Swapped digits',
  wrong_date: 'Wrong date',
  missing_exclusion: 'Missing exclusion',
  wrong_patient_detail: 'Wrong patient detail',
};

export const OUTCOME_LABEL: Record<Outcome, string> = {
  caught: 'Caught',
  missed: 'Missed',
  wrong_reason: 'Right alarm, wrong reason',
  false_alarm: 'False alarm',
  correct_approval: 'Approved, correctly',
};

/** 0.1667 -> "16.7%", 0.5 -> "50%", null -> "No data". */
export function formatPercent(value: number | null): string {
  if (value === null) return 'No data';
  const pct = Math.round(value * 1000) / 10;
  return `${pct}%`;
}

/**
 * A model's estimate as a percentage that is never exactly 0% or 100%, because a model is never that sure:
 * 0.5 -> "50%", 0.003 or 0 -> "under 1%", 0.997 or 1 -> "over 99%".
 */
export function formatEstimate(value: number): string {
  const pct = Math.round(value * 100);
  if (pct <= 0) return 'under 1%';
  if (pct >= 100) return 'over 99%';
  return `${pct}%`;
}

/** { count: 2, total: 4, value: 0.5 } -> "2 of 4 (50%)". A rate with no total reads "0 of 0 (no data)". */
export function formatRate(rate: Rate): string {
  if (rate.value === null) return `${rate.count} of ${rate.total} (no data)`;
  return `${rate.count} of ${rate.total} (${formatPercent(rate.value)})`;
}

/** Splits "Total claimed: ₹81,500" into the label and the amount. */
export function splitAmount(text: string): { before: string; amount: string; after: string } {
  const match = /₹\s?[\d,]+(?:\.\d+)?/.exec(text);
  if (!match) return { before: text, amount: '', after: '' };
  return {
    before: text.slice(0, match.index).replace(/[:\s]+$/, ''),
    amount: match[0],
    after: text.slice(match.index + match[0].length),
  };
}

/** Milliseconds as "4.1 s". */
export function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)} s`;
}

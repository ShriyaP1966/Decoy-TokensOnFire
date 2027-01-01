import type { Planted } from '../api/types';
import { formatDate } from './format';

/*
 * Display helpers for the AI summary text. Everything here is for showing text only: the data that came from the
 * API is never changed, and every position is worked out on the original text first.
 */

const ISO_DATE = /\b(\d{4})-(\d{2})-(\d{2})\b/g;

function isRealDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, m - 1, d));
  return check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === d;
}

/** "2025-01-26 to 2025-02-02" -> "26 January 2025 to 2 February 2025". Anything that is not an ISO date stays as it is. */
export function showDates(text: string): string {
  return text.replace(ISO_DATE, (whole, y: string, m: string, d: string) =>
    isRealDate(Number(y), Number(m), Number(d)) ? formatDate(whole) : whole,
  );
}

/** One piece of a text, and whether it is the highlighted piece. */
export interface TextPart {
  text: string;
  marked: boolean;
}

/**
 * Where the planted value sits in a summary section's text, as [start, end) in the ORIGINAL text.
 * It looks for exactly planted.shown_value (nothing before it, no comma after it) and only in the section the error
 * was planted in. A changed total is looked for from the end (the total comes last); anything else from the start.
 * If the value is not in the text, there is nothing to highlight and this returns null.
 */
export function findPlanted(text: string, planted: Pick<Planted, 'error_type' | 'shown_value'> | null | undefined): [number, number] | null {
  if (!planted || !planted.shown_value) return null;
  const needle = planted.shown_value;
  const at = planted.error_type === 'swapped_digits' ? text.lastIndexOf(needle) : text.indexOf(needle);
  if (at === -1) return null;
  let start = at;
  let end = at + needle.length;
  // Never cut a date in half: if the range touches an ISO date, take all of it.
  for (const m of text.matchAll(ISO_DATE)) {
    const s = m.index ?? 0;
    const e = s + m[0].length;
    if (s < end && e > start) {
      start = Math.min(start, s);
      end = Math.max(end, e);
    }
  }
  return [start, end];
}

/** Splits the text around a range and shows each piece with long dates. Without a range the whole text is one piece. */
export function markedParts(text: string, range: [number, number] | null): TextPart[] {
  if (!range) return text === '' ? [] : [{ text: showDates(text), marked: false }];
  const [start, end] = range;
  const parts: TextPart[] = [
    { text: showDates(text.slice(0, start)), marked: false },
    { text: showDates(text.slice(start, end)), marked: true },
    { text: showDates(text.slice(end)), marked: false },
  ];
  return parts.filter((p) => p.text !== '');
}

/** One amount in a summary's amounts text, e.g. "Room charges: ₹12,126". */
export interface AmountEntry {
  label: string;
  amount: string;
  /** Position of the amount inside the original text, [start, end). */
  range: [number, number];
}

// ₹ then digits with Indian or plain grouping, never swallowing the comma that follows the amount.
const RUPEE_AMOUNT = /₹\s?\d+(?:,\d{2,3})*(?:\.\d+)?/g;

/** Reads "Room charges: ₹12,126, Surgery: ₹45,003, Total: ₹60,543" into its labelled amounts, in order. */
export function readAmounts(text: string): AmountEntry[] {
  const entries: AmountEntry[] = [];
  let previousEnd = 0;
  for (const m of text.matchAll(RUPEE_AMOUNT)) {
    const start = m.index ?? 0;
    const label = text
      .slice(previousEnd, start)
      .replace(/^[\s,;]+/, '')
      .replace(/[\s:]+$/, '');
    entries.push({ label, amount: m[0], range: [start, start + m[0].length] });
    previousEnd = start + m[0].length;
  }
  return entries;
}

/** The entry labelled "Total" or "Total amount" (any wording that starts with Total). */
export function findTotal(entries: AmountEntry[]): AmountEntry | null {
  return entries.find((e) => /^total\b/i.test(e.label)) ?? (entries.length === 1 ? (entries[0] ?? null) : null);
}

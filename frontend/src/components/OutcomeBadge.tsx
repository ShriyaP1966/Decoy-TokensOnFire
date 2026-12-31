import type { Outcome } from '../api/types';
import { OUTCOME_LABEL } from '../lib/format';

const ICONS: Record<Outcome, { path: string; cls: string }> = {
  caught: { path: 'M4 10.5l4 4 8-9', cls: 'badge--caught' },
  correct_approval: { path: 'M4 10.5l4 4 8-9', cls: 'badge--neutral' },
  missed: { path: 'M5 5l10 10M15 5L5 15', cls: 'badge--missed' },
  wrong_reason: { path: 'M10 4v7M10 15v.5', cls: 'badge--missed' },
  false_alarm: { path: 'M10 4v7M10 15v.5', cls: 'badge--neutral' },
};

/** An outcome is always shown as an icon AND a word, never colour alone. */
export function OutcomeBadge({ outcome }: { outcome: Outcome }) {
  const { path, cls } = ICONS[outcome];
  return (
    <span className={`badge ${cls}`} data-outcome={outcome}>
      <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
        <path d={path} />
      </svg>
      {OUTCOME_LABEL[outcome]}
    </span>
  );
}

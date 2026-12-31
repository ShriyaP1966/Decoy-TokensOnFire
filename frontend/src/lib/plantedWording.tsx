import type { ReactNode } from 'react';
import type { Planted } from '../api/types';
import { showDates } from './summaryText';

/**
 * What the AI got wrong, in words. Both the replay page and the homepage challenge use this so the sentence is the same everywhere.
 * - missing_exclusion: the AI did not swap one thing for another, it left one out: The AI left out "Experimental treatment".
 *   (planted.true_value is the exclusion the bill lists; shown_value is only what the summary says instead.)
 * - every other type: The bill says <true_value><joiner> the AI wrote <shown_value>.
 */
export function PlantedWording({
  planted,
  joiner,
  emphasise = false,
}: {
  planted: Pick<Planted, 'error_type' | 'true_value' | 'shown_value'>;
  /** What sits between the two halves: "; " on the replay page, " but " on the homepage. */
  joiner: string;
  /** Bold the values (the replay page does). */
  emphasise?: boolean;
}) {
  // Dates read in long form here too (display only).
  const value = (v: string): ReactNode => (emphasise ? <strong>{showDates(v)}</strong> : showDates(v));
  if (planted.error_type === 'missing_exclusion') {
    return (
      <>
        The AI left out &quot;{value(planted.true_value)}&quot;.
      </>
    );
  }
  return (
    <>
      The bill says {value(planted.true_value)}
      {joiner}the AI wrote {value(planted.shown_value)}.
    </>
  );
}

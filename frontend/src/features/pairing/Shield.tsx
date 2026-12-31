import { useId } from 'react';
import { ERROR_TYPES } from '../../api/types';
import { ERROR_TYPE_LABEL } from '../../lib/format';
import type { Coverage } from './pairingModel';

const SHORT: Record<(typeof ERROR_TYPES)[number], string> = {
  swapped_digits: 'Digits',
  wrong_date: 'Date',
  missing_exclusion: 'Missing',
  wrong_patient_detail: 'Patient',
};

// Shield outline in a 100 x 120 box, and the four quarters it is split into.
// The sides stay straight down to y=68 so the labels in the lower quarters have room.
// e2e/shield.spec.ts measures that every label sits inside the outline with a margin.
const OUTLINE = 'M50 4 L92 18 V68 C92 92 72 108 50 116 C28 108 8 92 8 68 V18 Z';
const LABEL_X = { left: 30, right: 70 } as const;
const LABEL_Y = { top: 38, bottom: 80 } as const;
const QUARTERS = [
  { x: 0, y: 0 }, // swapped_digits
  { x: 50, y: 0 }, // wrong_date
  { x: 0, y: 60 }, // missing_exclusion
  { x: 50, y: 60 }, // wrong_patient_detail
];

interface ShieldProps {
  coverage: Coverage;
  /** Spoken description, for example "Heron's shield". */
  name: string;
  /** Draws a heavier outline for the joined shield. */
  joined?: boolean;
}

/**
 * A shield in four quarters, one per error type. Filled quarters are covered; hatched quarters are open.
 * Open quarters are hatched AND the description lists them in words, so colour is never the only signal.
 */
export function Shield({ coverage, name, joined = false }: ShieldProps) {
  const uid = useId();
  const clip = `${uid}-clip`;
  const hatch = `${uid}-hatch`;
  const covered = ERROR_TYPES.filter((t) => coverage[t]).map((t) => ERROR_TYPE_LABEL[t].toLowerCase());
  const open = ERROR_TYPES.filter((t) => !coverage[t]).map((t) => ERROR_TYPE_LABEL[t].toLowerCase());
  const label = `${name}: covers ${covered.length ? covered.join(', ') : 'nothing yet'}. ${
    open.length ? `Open: ${open.join(', ')}.` : 'Nothing is open.'
  }`;

  return (
    <svg className={`shield${joined ? ' shield--joined' : ''}`} viewBox="0 0 100 120" role="img" aria-label={label}>
      <defs>
        <clipPath id={clip}>
          <path d={OUTLINE} />
        </clipPath>
        <pattern id={hatch} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="7" height="7" fill="var(--surface)" />
          <line x1="0" y1="0" x2="0" y2="7" stroke="var(--text-muted)" strokeWidth="1.6" />
        </pattern>
      </defs>
      <g clipPath={`url(#${clip})`}>
        {ERROR_TYPES.map((type, i) => {
          const q = QUARTERS[i] as { x: number; y: number };
          const on = coverage[type];
          return (
            <g key={type}>
              <rect x={q.x} y={q.y} width="50" height="60" fill={on ? 'var(--brand)' : `url(#${hatch})`} />
              <text
                x={q.x === 0 ? LABEL_X.left : LABEL_X.right}
                y={q.y === 0 ? LABEL_Y.top : LABEL_Y.bottom}
                textAnchor="middle"
                fontSize="8"
                fontWeight="700"
                fill={on ? 'var(--on-brand)' : 'var(--text)'}
                stroke={on ? 'none' : 'var(--surface)'}
                strokeWidth={on ? 0 : 3}
                paintOrder="stroke"
                aria-hidden="true"
              >
                {SHORT[type]}
              </text>
            </g>
          );
        })}
        <line x1="50" y1="0" x2="50" y2="120" stroke="var(--surface)" strokeWidth="2.5" />
        <line x1="0" y1="60" x2="100" y2="60" stroke="var(--surface)" strokeWidth="2.5" />
      </g>
      <path d={OUTLINE} fill="none" stroke="var(--text)" strokeWidth={joined ? 4 : 3} strokeLinejoin="round" />
    </svg>
  );
}

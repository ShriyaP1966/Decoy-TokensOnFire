import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import { Shield } from './Shield';
import type { PairSummary } from './pairingModel';

/**
 * Each person's own shield, side by side, and the combined shield they make together.
 * The combined shield fades in after a moment (transform and opacity only, well under a second); with reduced
 * motion everything is there straight away. A person's own shield is always visible, never replaced.
 */
export function PairShields({ summary }: { summary: PairSummary }) {
  const reduce = useReducedMotion() ?? false;
  const [run, setRun] = useState(0);
  const [joinedRun, setJoinedRun] = useState(-1);
  // Joined once this run's timer has fired; with reduced motion it is joined from the start.
  const joined = reduce || joinedRun === run;

  useEffect(() => {
    if (reduce) return;
    const t = setTimeout(() => setJoinedRun(run), 300);
    return () => clearTimeout(t);
  }, [run, reduce]);

  const fade = { duration: reduce ? 0 : 0.35, ease: 'easeOut' as const };

  return (
    <div className="pair" data-testid="pair-shields" data-joined={joined ? 'true' : 'false'}>
      <div className="pair__stage">
        <div className="pair__half pair__half--a">
          <Shield coverage={summary.a} name={`${summary.nameA}'s shield`} />
          <span className="pair__name">{summary.nameA}</span>
        </div>
        <motion.span className="pair__op" aria-hidden="true" initial={false} animate={{ opacity: joined ? 1 : 0 }} transition={fade}>
          +
        </motion.span>
        <div className="pair__half pair__half--b">
          <Shield coverage={summary.b} name={`${summary.nameB}'s shield`} />
          <span className="pair__name">{summary.nameB}</span>
        </div>
        <motion.span className="pair__op" aria-hidden="true" initial={false} animate={{ opacity: joined ? 1 : 0 }} transition={fade}>
          =
        </motion.span>
        <motion.div
          className="pair__whole"
          initial={false}
          animate={{ opacity: joined ? 1 : 0, scale: joined ? 1 : 0.92 }}
          transition={fade}
          aria-hidden={!joined}
        >
          <Shield coverage={summary.joined} name={`${summary.nameA} and ${summary.nameB} together`} joined />
          <span className="pair__name">Together</span>
        </motion.div>
      </div>
      {!reduce && (
        <button type="button" className="btn btn--ghost pair__again" onClick={() => setRun((n) => n + 1)}>
          Play the animation again
        </button>
      )}
    </div>
  );
}

import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import { Shield } from './Shield';
import type { PairSummary } from './pairingModel';

/**
 * Two incomplete shields slide together into one. Transform and opacity only, about 1.2 s.
 * With reduced motion the joined shield shows straight away.
 */
export function PairShields({ summary }: { summary: PairSummary }) {
  const reduce = useReducedMotion() ?? false;
  const [run, setRun] = useState(0);
  const [joinedRun, setJoinedRun] = useState(-1);
  // Joined once this run's timer has fired; with reduced motion it is joined from the start.
  const joined = reduce || joinedRun === run;

  useEffect(() => {
    if (reduce) return;
    const t = setTimeout(() => setJoinedRun(run), 350);
    return () => clearTimeout(t);
  }, [run, reduce]);

  const slide = { duration: 0.8, ease: 'easeInOut' as const };

  return (
    <div className="pair" data-testid="pair-shields" data-joined={joined ? 'true' : 'false'}>
      <div className="pair__stage">
        {!reduce && (
          <>
            <motion.div
              className="pair__half pair__half--a"
              initial={false}
              animate={{ x: joined ? '62%' : '0%', opacity: joined ? 0 : 1 }}
              transition={{ x: slide, opacity: { duration: 0.25, delay: joined ? 0.75 : 0 } }}
              aria-hidden={joined}
            >
              <Shield coverage={summary.a} name={`${summary.nameA}'s shield`} />
              <span className="pair__name">{summary.nameA}</span>
            </motion.div>
            <motion.div
              className="pair__half pair__half--b"
              initial={false}
              animate={{ x: joined ? '-62%' : '0%', opacity: joined ? 0 : 1 }}
              transition={{ x: slide, opacity: { duration: 0.25, delay: joined ? 0.75 : 0 } }}
              aria-hidden={joined}
            >
              <Shield coverage={summary.b} name={`${summary.nameB}'s shield`} />
              <span className="pair__name">{summary.nameB}</span>
            </motion.div>
          </>
        )}
        <motion.div
          className="pair__whole"
          initial={false}
          animate={{ opacity: joined ? 1 : 0 }}
          transition={{ duration: reduce ? 0 : 0.3, delay: reduce || !joined ? 0 : 0.75 }}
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

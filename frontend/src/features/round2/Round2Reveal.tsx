import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import type { ErrorType, Results } from '../../api/types';
import { BirdLogo } from '../../components/BirdLogo';
import { ERROR_TYPE_LABEL } from '../../lib/format';
import { isStubModel } from '../../lib/model';

/**
 * The strongest moment on the site. Shown only on the Round 2 results page, after the round has ended:
 * the bird turns to face the reader, says "I learned your blind spot", then shows the error types it
 * chose, in order, with how the reader did on each.
 * Total animation is under 1.5 s and uses transform and opacity only; with reduced motion it is all there at once.
 */
/** The picked kinds of mistake with how often each was picked, in the order they were first picked. */
export function targetedRows(types: readonly ErrorType[]): { type: ErrorType; times: number }[] {
  const rows: { type: ErrorType; times: number }[] = [];
  for (const type of types) {
    const row = rows.find((r) => r.type === type);
    if (row) row.times += 1;
    else rows.push({ type, times: 1 });
  }
  return rows;
}

export function Round2Reveal({ results }: { results: Results }) {
  const reduce = useReducedMotion() ?? false;
  const [turned, setTurned] = useState(false);
  const facing: 'side' | 'front' = reduce || turned ? 'front' : 'side';

  useEffect(() => {
    if (reduce) return;
    const t = setTimeout(() => setTurned(true), 450);
    return () => clearTimeout(t);
  }, [reduce]);

  // A kind of mistake can be picked more than once. It gets ONE row (in the order it was first picked) that says how
  // many times it was aimed at; the caught count is for that kind over the whole round, so it is never repeated.
  const targeted = targetedRows(results.targeted_types);
  // While the backend only has its stand-in rule, never say the bird "learned" anything.
  const standIn = isStubModel(results.model_version);

  return (
    <section className="reveal" aria-labelledby="reveal-title" data-testid="round2-reveal" data-facing={facing}>
      <div className="reveal__bird" aria-hidden="true">
        <AnimatePresence mode="wait" initial={false}>
          {facing === 'side' ? (
            <motion.div key="side" exit={{ rotateY: 90 }} transition={{ duration: 0.4, ease: 'easeIn' }}>
              <BirdLogo size={170} onDark />
            </motion.div>
          ) : (
            <motion.div
              key="front"
              initial={reduce ? false : { rotateY: -90 }}
              animate={{ rotateY: 0 }}
              transition={{ duration: 0.5, ease: 'easeOut' }}
            >
              <BirdLogo size={170} facing="front" onDark />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="reveal__text" aria-live="polite">
        <p className="reveal__kicker">Round 2 is done</p>
        <h2 className="reveal__title" id="reveal-title">
          {standIn ? 'Here is where I aimed Round 2.' : 'I learned your blind spot.'}
        </h2>
        {standIn && (
          <p className="reveal__lead" data-testid="stand-in-note">
            These picks come from a simple stand-in rule, not a trained model. <span className="sample-tag">Sample values</span>
          </p>
        )}
        {targeted.length === 0 ? (
          <p className="reveal__lead">
            {standIn
              ? 'The stand-in rule did not pick a kind of mistake to aim at, so Round 2 was a general check.'
              : 'This time I did not find a clear blind spot to aim at, so Round 2 was a general check.'}
          </p>
        ) : (
          <>
            <p className="reveal__lead">I aimed Round 2 at these kinds of mistake, in this order:</p>
            <ol className="reveal__chips" data-testid="targeted-list">
              {targeted.map(({ type, times }, i) => {
                const row = results.by_type.find((t) => t.error_type === type);
                // A row with planted 0 means nothing of this kind was planted: say so, never "Caught 0 of 0".
                const nonePlanted = row !== undefined && row.planted === 0;
                const caughtAll = row !== undefined && !nonePlanted && row.caught === row.planted;
                return (
                  <motion.li
                    key={type}
                    className="reveal__chip"
                    initial={reduce ? false : { opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.35, delay: reduce ? 0 : 0.8 + i * 0.12 }}
                  >
                    <span className="reveal__rank" aria-hidden="true">
                      {i + 1}
                    </span>
                    <span className="reveal__type">
                      {ERROR_TYPE_LABEL[type]}
                      {times > 1 && <span className="reveal__times">targeted {times} times</span>}
                    </span>
                    <span
                      className={`reveal__result${row && !nonePlanted ? (caughtAll ? ' reveal__result--ok' : ' reveal__result--bad') : ''}`}
                      data-testid={nonePlanted ? 'none-planted' : undefined}
                    >
                      {row && !nonePlanted ? (
                        <>
                          <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round">
                            <path d={caughtAll ? 'M4 10.5l4 4 8-9' : 'M5 5l10 10M15 5L5 15'} />
                          </svg>
                          {caughtAll ? 'Caught' : 'Not caught'} {row.caught} of {row.planted}
                        </>
                      ) : nonePlanted ? (
                        'No planted errors in this round'
                      ) : (
                        'None of this kind this time'
                      )}
                    </span>
                  </motion.li>
                );
              })}
            </ol>
          </>
        )}
      </div>
    </section>
  );
}

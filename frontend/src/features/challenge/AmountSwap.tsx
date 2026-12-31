import { motion, useReducedMotion } from 'motion/react';
import { useLayoutEffect, useRef, useState } from 'react';
import { findSwappedPair } from './swap';

interface AmountSwapProps {
  /** The amount as the AI wrote it, e.g. "₹81,500". */
  shown: string;
  /** The true amount, known only after answering. When given and two characters differ, they swap places. */
  truth?: string;
}

/**
 * Big amount. After the answer is known, the two swapped digits physically trade places
 * (transform only, about 1.1 s). With reduced motion the finished state shows straight away.
 */
export function AmountSwap({ shown, truth }: AmountSwapProps) {
  const reduce = useReducedMotion();
  const pair = truth ? findSwappedPair(truth, shown) : null;
  const refA = useRef<HTMLSpanElement>(null);
  const refB = useRef<HTMLSpanElement>(null);
  const [dx, setDx] = useState(0);

  useLayoutEffect(() => {
    if (!pair || !refA.current || !refB.current) return;
    setDx(refB.current.getBoundingClientRect().left - refA.current.getBoundingClientRect().left);
  }, [pair?.[0], pair?.[1], shown]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!pair || reduce) {
    return <span className="amount">{shown}</span>;
  }

  const [i, j] = pair;
  const hop = { duration: 1.1, ease: 'easeInOut' as const, delay: 0.15 };
  return (
    <span className="amount">
      {/* Screen readers get the whole amount once; the moving digits are decorative. */}
      <span className="sr-only">{shown}</span>
      {[...shown].map((ch, index) => {
        if (index === i) {
          return (
            <motion.span
              key={index}
              ref={refA}
              aria-hidden="true"
              className="amount__digit"
              initial={{ x: dx, y: 0 }}
              animate={{ x: [dx, dx / 2, 0], y: [0, -14, 0] }}
              transition={hop}
            >
              {ch}
            </motion.span>
          );
        }
        if (index === j) {
          return (
            <motion.span
              key={index}
              ref={refB}
              aria-hidden="true"
              className="amount__digit"
              initial={{ x: -dx, y: 0 }}
              animate={{ x: [-dx, -dx / 2, 0], y: [0, 14, 0] }}
              transition={hop}
            >
              {ch}
            </motion.span>
          );
        }
        return (
          <span key={index} aria-hidden="true">
            {ch}
          </span>
        );
      })}
    </span>
  );
}

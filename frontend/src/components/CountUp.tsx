import { useEffect, useState } from 'react';

/** Short enough to feel light, well under the 300 ms limit. */
export const COUNT_UP_MS = 280;

const NUMBER_FIRST = /^(-?\d+(?:\.\d+)?)(.*)$/;

/** True when the browser can tell us the visitor has not asked for less motion. */
function motionAllowed(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Shows a number such as "50%", "16.7%" or "3" counting up from zero.
 * Text that does not start with a number ("No data") is shown as it is.
 * Screen readers always get the final text, never the numbers in between.
 */
export function CountUp({ text }: { text: string }) {
  const parsed = NUMBER_FIRST.exec(text);
  const target = parsed ? Number(parsed[1]) : null;
  const suffix = parsed ? parsed[2] : '';
  const decimals = parsed && parsed[1].includes('.') ? parsed[1].split('.')[1].length : 0;

  const [frame, setFrame] = useState<number | null>(() => (target !== null && target > 0 && motionAllowed() ? 0 : null));

  useEffect(() => {
    if (target === null || target <= 0 || !motionAllowed()) return;
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      // The first frame can be stamped slightly before `start`, so keep t inside 0 to 1.
      const t = Math.min(1, Math.max(0, (now - start) / COUNT_UP_MS));
      if (t >= 1) {
        setFrame(null);
        return;
      }
      setFrame(target * (1 - (1 - t) * (1 - t)));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, text]);

  if (frame === null) return <>{text}</>;
  return (
    <>
      <span aria-hidden="true">{`${frame.toFixed(decimals)}${suffix}`}</span>
      <span className="sr-only">{text}</span>
    </>
  );
}

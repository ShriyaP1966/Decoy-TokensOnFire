import { useEffect, useState, useSyncExternalStore } from 'react';

function subscribeOnline(cb: () => void): () => void {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

/** Whether the browser thinks it has a connection. */
export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );
}

/** Becomes true after `active` has stayed true for `ms`. Used for the "waking up the server" state. */
export function useSlow(active: boolean, ms = 4000): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => setSlow(true), ms);
    return () => {
      clearTimeout(t);
      setSlow(false);
    };
  }, [active, ms]);
  return active && slow;
}

/** Counts down from `totalMs` once `running` is true. Updates every 100 ms. */
export function useCountdown(running: boolean, totalMs: number): { remainingMs: number; expired: boolean } {
  const [remainingMs, setRemaining] = useState(totalMs);
  useEffect(() => {
    if (!running) return;
    const startedAt = performance.now();
    const tick = setInterval(() => {
      const left = Math.max(0, totalMs - (performance.now() - startedAt));
      setRemaining(left);
      if (left === 0) clearInterval(tick);
    }, 100);
    return () => {
      clearInterval(tick);
      setRemaining(totalMs);
    };
  }, [running, totalMs]);
  return { remainingMs, expired: running && remainingMs === 0 };
}

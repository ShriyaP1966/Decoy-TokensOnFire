import { useEffect, useState } from 'react';
import { api } from '../../api/endpoints';
import { EventRecorder } from '../../events/eventRecorder';

function safeSessionStorage(): Storage | null {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
}

/** One recorder per claim. It starts when the claim appears and stops (after a last try to send) when it leaves. */
export function useEventRecorder(sessionId: string, itemId: string): EventRecorder {
  const [recorder] = useState(
    () =>
      new EventRecorder(itemId, {
        send: (events) => api.recordEvents(sessionId, itemId, events),
        storage: safeSessionStorage(),
      }),
  );
  useEffect(() => {
    recorder.start();
    return () => {
      recorder.stop();
      void recorder.flush();
    };
  }, [recorder]);
  return recorder;
}

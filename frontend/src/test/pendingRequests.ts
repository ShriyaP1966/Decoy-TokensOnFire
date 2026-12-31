/**
 * Keeps track of the requests the app has started but not yet finished.
 *
 * Why: unmounting a screen sends one last event upload. If that upload is still on its way when the next
 * test starts, it lands in the NEXT test's handlers and shows up as extra events there (seen as 7 events
 * where 4 were expected, on a busy machine). Instead of sleeping for a guessed number of milliseconds,
 * a test waits until no request is in flight.
 *
 * Requests are counted at the moment the app calls `fetch`, not when the mock server notices them, so the
 * count does not depend on how busy the machine is. Call trackRequests() after the mock server started.
 */
let inFlight = 0;
let installed = false;

export function trackRequests(): void {
  if (installed) return;
  installed = true;
  const mockedFetch = globalThis.fetch;
  globalThis.fetch = ((...args: Parameters<typeof fetch>) => {
    inFlight += 1;
    const done = () => {
      inFlight -= 1;
    };
    const result = mockedFetch(...args);
    result.then(done, done); // handled here, so a failed request never becomes an unhandled rejection
    return result;
  }) as typeof fetch;
}

export function pendingRequestCount(): number {
  return inFlight;
}

const turn = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/**
 * Resolves when no request is in flight. Two turns of the event loop come first, so that requests which an
 * unmount has only just queued have been issued. Gives up after `maxMs` so a broken test cannot hang the run.
 */
export async function waitForRequestsToFinish(maxMs = 5000): Promise<void> {
  const deadline = Date.now() + maxMs;
  await turn();
  await turn();
  while (inFlight > 0 && Date.now() < deadline) await turn();
}

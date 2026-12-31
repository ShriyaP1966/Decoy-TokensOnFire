import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';
import { server } from '../mocks/server';
import { resetMockDb } from '../mocks/db';
import { mockSettings } from '../mocks/handlers';
import { trackRequests, waitForRequestsToFinish } from './pendingRequests';

// findBy/waitFor wait up to 5 s (default 1 s) so a busy machine cannot make a correct test fail.
configure({ asyncUtilTimeout: 5000 });

beforeAll(() => {
  window.scrollTo = () => undefined; // jsdom does not implement scrolling
  server.listen({ onUnhandledFrame: 'error' });
  trackRequests();
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  cleanup();
  // Unmounting sends a last event upload. Wait until it has finished, still against THIS test's handlers,
  // so it can never land in the next test.
  await waitForRequestsToFinish();
  server.resetHandlers();
  resetMockDb();
  mockSettings.latencyMs = 0;
  sessionStorage.clear();
  localStorage.clear();
});
afterAll(() => server.close());

import { setupWorker } from 'msw/browser';
import { handlers } from './handlers';

/** Starts the in-browser mock API. Only imported in development with VITE_USE_MOCKS=true. */
export async function startMocks(): Promise<void> {
  const worker = setupWorker(...handlers);
  await worker.start({
    onUnhandledFrame: 'bypass',
    quiet: true,
    serviceWorker: { url: '/mockServiceWorker.js' },
  });
}

import react from '@vitejs/plugin-react';
import { msw } from 'msw/vite';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import { devProxy } from './vite.dev-proxy.ts';

// The mock service worker script is only served by the dev server.
// Production builds never include it (see scripts/check-no-mocks.mjs).
export default defineConfig(({ command, mode, isPreview }) => {
  // DEV_API_PROXY_TARGET lives in .env.local. It has no VITE_ prefix on purpose, so it can never reach the browser bundle.
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), { ...msw({ mode: 'worker-only' }), apply: 'serve' as const }],
    server: {
      // The backend's CORS allows only http://localhost:5173 in development, so never fall back to another port.
      port: 5173,
      strictPort: true,
      // Dev server only: never for a production build, and not for `vite preview` either.
      proxy: command === 'serve' && !isPreview ? devProxy(env.DEV_API_PROXY_TARGET) : undefined,
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      css: false,
      // Generous on purpose: a busy machine (browser tests running) made some files slow.
      testTimeout: 20_000,
      restoreMocks: true,
      env: {
        VITE_API_URL: 'http://api.test/api/v1',
      },
    },
  };
});

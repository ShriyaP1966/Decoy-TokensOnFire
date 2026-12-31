import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/hanken-grotesk/400.css';
import '@fontsource/hanken-grotesk/500.css';
import '@fontsource/hanken-grotesk/600.css';
import '@fontsource/hanken-grotesk/700.css';
import '@fontsource/hanken-grotesk/800.css';
import './styles/theme.css';
import './styles/base.css';
import './styles/pages.css';
import { App } from './App';
import { config } from './config';
import { createQueryClient } from './queryClient';

async function start(): Promise<void> {
  // The mock API is development-only. `import.meta.env.DEV` is replaced by `false` in
  // production builds, so this whole branch (and src/mocks) is removed from the bundle.
  if (import.meta.env.DEV && config.useMocks) {
    const { startMocks } = await import('./mocks/browser');
    await startMocks();
  }
  const el = document.getElementById('root');
  if (!el) throw new Error('Missing #root element');
  createRoot(el).render(
    <StrictMode>
      <App queryClient={createQueryClient()} />
    </StrictMode>,
  );
}

void start();

import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router-dom';
import { ThemeProvider } from '../theme/ThemeProvider';
import { createQueryClient } from '../queryClient';

/**
 * Renders routes in a memory router with the app's providers.
 * Retries are off for speed; a test of the retry behaviour passes its own options (for example short waits).
 */
export function renderRoutes(
  routes: RouteObject[],
  initialEntries: string[],
  queryOptions: Parameters<typeof createQueryClient>[0] = { retry: false },
) {
  const queryClient = createQueryClient(queryOptions);
  const router = createMemoryRouter(routes, { initialEntries });
  const utils = render(
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>,
  );
  return { ...utils, router, queryClient };
}

export function renderPage(element: ReactElement, path: string, entry = path) {
  return renderRoutes([{ path, element }], [entry]);
}

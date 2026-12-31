import { QueryClientProvider } from '@tanstack/react-query';
import type { ComponentType } from 'react';
import { RouterProvider, createBrowserRouter, type RouteObject } from 'react-router-dom';
import type { QueryClient } from '@tanstack/react-query';
import { DashboardLayout, SiteLayout } from './components/Layouts';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoadingState } from './components/QueryState';
import { ThemeProvider } from './theme/ThemeProvider';
import Home from './pages/Home';
import NotFound from './pages/NotFound';

/** Loads a page only when its route is visited, which keeps the first download small. */
function page(load: () => Promise<{ default: ComponentType }>) {
  return async () => ({ Component: (await load()).default });
}

export const routes: RouteObject[] = [
  {
    element: <SiteLayout />,
    HydrateFallback: LoadingState,
    children: [
      { path: '/', element: <Home /> },
      { path: '/start', lazy: page(() => import('./pages/Start')) },
      { path: '/review/:id', lazy: page(() => import('./pages/Review')) },
      { path: '*', element: <NotFound /> },
    ],
  },
  {
    element: <DashboardLayout />,
    HydrateFallback: LoadingState,
    children: [
      { path: '/results/:id', lazy: page(() => import('./pages/Results')) },
      { path: '/replay/:id/:itemId', lazy: page(() => import('./pages/Replay')) },
      { path: '/team/:code', lazy: page(() => import('./pages/Team')) },
    ],
  },
];

export function App({ queryClient, router }: { queryClient: QueryClient; router?: ReturnType<typeof createBrowserRouter> }) {
  const r = router ?? createBrowserRouter(routes);
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={r} />
        </QueryClientProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}

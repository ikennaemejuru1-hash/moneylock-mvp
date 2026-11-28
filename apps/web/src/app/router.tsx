import {
  createBrowserRouter,
  createMemoryRouter,
  type DataRouter,
  type RouteObject,
} from 'react-router';
import { SiteLayout } from '../components/layout/SiteLayout';
import { RouteErrorPage } from '../pages/RouteErrorPage';
import { HomePage } from '../pages/HomePage';
import { NotFoundPage } from '../pages/NotFoundPage';

export const routes: RouteObject[] = [
  {
    element: <SiteLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <HomePage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export function createAppRouter(): DataRouter {
  return createBrowserRouter(routes);
}

/** Used by tests to render a given URL without a browser history. */
export function createTestRouter(initialPath = '/'): DataRouter {
  return createMemoryRouter(routes, { initialEntries: [initialPath] });
}

import {
  createBrowserRouter,
  createMemoryRouter,
  type DataRouter,
  type RouteObject,
} from 'react-router';
import { RequireAuth } from '../auth/RequireAuth';
import { SiteLayout } from '../components/layout/SiteLayout';
import { RouteErrorPage } from '../pages/RouteErrorPage';
import { DisputePage } from '../pages/DisputePage';
import { DashboardPage } from '../pages/DashboardPage';
import { CourierPage } from '../pages/CourierPage';
import { HomePage } from '../pages/HomePage';
import { SignInPage } from '../pages/SignInPage';
import { SignUpPage } from '../pages/SignUpPage';
import { NewTransactionPage } from '../pages/NewTransactionPage';
import { NotFoundPage } from '../pages/NotFoundPage';
import { SharePage } from '../pages/SharePage';
import { TransactionPage } from '../pages/TransactionPage';

export const routes: RouteObject[] = [
  {
    element: <SiteLayout />,
    errorElement: <RouteErrorPage />,
    children: [
      { index: true, element: <HomePage /> },
      { path: 'sign-up', element: <SignUpPage /> },
      { path: 'sign-in', element: <SignInPage /> },
      {
        element: <RequireAuth />,
        children: [
          { path: 'dashboard', element: <DashboardPage /> },
          { path: 'app/buying', element: <DashboardPage /> },
          { path: 'app/selling', element: <DashboardPage /> },
          { path: 'app/transactions/new', element: <NewTransactionPage /> },
          { path: 'app/transactions/:id', element: <TransactionPage /> },
          { path: 'app/disputes/:id', element: <DisputePage /> },
        ],
      },
      { path: 't/:token', element: <SharePage /> },
      { path: 'd/:token', element: <CourierPage /> },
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

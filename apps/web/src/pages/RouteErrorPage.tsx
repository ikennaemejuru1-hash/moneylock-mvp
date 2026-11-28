import { isRouteErrorResponse, useRouteError } from 'react-router';

/** Shown when a route throws while rendering. Never displays raw error details to users. */
export function RouteErrorPage() {
  const error = useRouteError();
  if (import.meta.env.DEV) console.error(error);

  const title =
    isRouteErrorResponse(error) && error.status === 404 ? 'Page not found' : 'Something went wrong';

  return (
    <main className="mx-auto max-w-xl px-4 py-24 text-center">
      <h1 className="text-3xl font-bold text-ink-950">{title}</h1>
      <p className="mt-3 text-ink-500">Please refresh the page or go back to the home page.</p>
      <a href="/" className="mt-8 inline-block font-semibold text-brand-700 underline">
        Back to home
      </a>
    </main>
  );
}

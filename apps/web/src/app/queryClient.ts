import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '../lib/apiClient';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        // Retry network and server errors only; client errors (4xx) won't succeed on retry.
        retry: (failureCount, error) =>
          failureCount < 2 &&
          (!(error instanceof ApiError) || error.status === 0 || error.status >= 500),
      },
      mutations: {
        // Workflow mutations must never be silently repeated.
        retry: false,
      },
    },
  });
}

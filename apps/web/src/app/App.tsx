import { QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import type { DataRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { AuthProvider } from '../auth/AuthProvider';
import type { AuthService } from '../auth/authService';
import { createQueryClient } from './queryClient';

export function App({ router, authService }: { router: DataRouter; authService?: AuthService }) {
  const [queryClient] = useState(createQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider {...(authService ? { service: authService } : {})}>
        <RouterProvider router={router} />
      </AuthProvider>
    </QueryClientProvider>
  );
}

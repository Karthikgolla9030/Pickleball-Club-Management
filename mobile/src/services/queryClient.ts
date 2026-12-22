import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error: any) => {
        const status = error?.status ?? error?.response?.status;
        if (
          status === 401 ||
          status === 403 ||
          status === 404 ||
          status === 429 ||
          error?.type === 'RATE_LIMITED' ||
          error?.type === 'NETWORK_ERROR'
        ) {
          return false;
        }
        return failureCount < 1;
      },
      staleTime: 1000 * 60 * 5, // 5 minutes
      gcTime: 1000 * 60 * 10,   // 10 minutes
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
    },
    mutations: {
      retry: 0,
    },
  },
});


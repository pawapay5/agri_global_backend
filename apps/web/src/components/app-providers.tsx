"use client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { NuqsAdapter } from "nuqs/adapters/next/app";
import { useState, type ReactNode } from "react";
import { FeedbackProvider } from "@/components/feedback/feedback";
import { ApiError } from "@/lib/api/browser";
import { RealtimeProvider } from "@/lib/realtime";

/** `realtime`: open the live messaging socket (signed-in app area only). */
export function AppProviders({ children, realtime = false }: { children: ReactNode; realtime?: boolean }) {
  const [client] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        refetchOnWindowFocus: false,
        // Don't hammer the API on client errors; retry network/5xx twice.
        retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
      },
    },
  }));
  return (
    <QueryClientProvider client={client}>
      <NuqsAdapter><FeedbackProvider>{realtime ? <RealtimeProvider>{children}</RealtimeProvider> : children}</FeedbackProvider></NuqsAdapter>
    </QueryClientProvider>
  );
}

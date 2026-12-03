import { QueryClient } from "@tanstack/react-query";

// The server couldn't be reached or failed (5xx). Not: a refusal (4xx), or
// a request cancelled on purpose (no signed-in session).
const isTransient = (error) => {
  if (!error || error.__CANCEL__ || error.code === "ERR_CANCELED") return false;
  const status = error.response?.status;
  return !status || status >= 500;
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // A server that briefly can't be reached (or answers 5xx) is retried a
      // few times, so a page doesn't stay half-loaded (a game's settings or
      // options missing) until it is reloaded. Refusals (4xx) are final.
      retry: (failures, error) => failures < 4 && isTransient(error),
      retryDelay: (attempt) => Math.min(8000, 1000 * 2 ** attempt),
      // Still failing after those retries (a longer outage): keep trying every
      // few seconds, so the page recovers by itself once the server is back.
      refetchInterval: (query) => (query.state.status === "error" && isTransient(query.state.error) ? 5000 : false),
      staleTime: 10_000,
      refetchOnWindowFocus: true,
    },
    mutations: {
      retry: false,
    },
  },
});

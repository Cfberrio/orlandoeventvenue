import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { reportClientError } from "@/lib/errorReporter";

// ClickUp 1dfqjx6wzvp: the staff portal bug was a query that failed for every
// staff member while the page looked empty. Failed queries and mutations
// (after retries) now reach the daily health check.
export function createAppQueryClient(options?: ConstructorParameters<typeof QueryClient>[0]) {
  return new QueryClient({
    ...options,
    queryCache: new QueryCache({
      onError: (error, query) => reportClientError("query", error, String(query.queryKey[0] ?? "")),
    }),
    mutationCache: new MutationCache({
      onError: (error, _vars, _ctx, mutation) =>
        reportClientError("mutation", error, String(mutation.options.mutationKey?.[0] ?? "")),
    }),
  });
}

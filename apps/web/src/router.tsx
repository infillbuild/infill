import { MutationCache, QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { toast } from "sonner";
import { errorMessage } from "@/api/client";
import { ErrorState } from "@/components/ErrorState";
import { routeTree } from "./routeTree.gen";

/** One router and query client per request on the server, one per tab in the browser. */
export function getRouter() {
    const queryClient = new QueryClient({
        defaultOptions: {
            // The WebSocket says when something changed (api/events.ts), so cached data stays fresh until then.
            queries: { staleTime: Infinity, refetchOnWindowFocus: false, retry: 1 },
        },
        // Failed changes show a toast, unless the caller shows the error itself (meta.silent).
        // A 401 would send the user to sign-in here, once there is one.
        mutationCache: new MutationCache({
            onError: (err, _vars, _ctx, mutation) => {
                if (!mutation.meta?.silent) toast.error(errorMessage(err));
            },
        }),
    });
    const router = createRouter({
        routeTree,
        context: { queryClient },
        scrollRestoration: true,
        defaultPreload: "intent",
        // Loaders read from the query cache, which decides what is fresh.
        defaultPreloadStaleTime: 0,
        defaultErrorComponent: ErrorState,
    });
    setupRouterSsrQueryIntegration({ router, queryClient });
    return router;
}

declare module "@tanstack/react-router" {
    interface Register {
        router: ReturnType<typeof getRouter>;
    }
}

declare module "@tanstack/react-query" {
    interface Register {
        mutationMeta: { silent?: boolean };
    }
}

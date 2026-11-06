import { MutationCache, QueryClient } from "@tanstack/react-query";
import { createRouter, lazyRouteComponent } from "@tanstack/react-router";
import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
import { errorMessage } from "@/api/client";
import { routeTree } from "./routeTree.gen";

/**
 * One router and query client per request on the server, one per tab in the browser.
 * Start registers it for type-safe links and params in the generated routeTree.gen.ts.
 * This is in the bundle the public website loads too, so what only the app needs (toasts, its error page) loads on demand.
 */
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
                if (!mutation.meta?.silent) void import("sonner").then(({ toast }) => toast.error(errorMessage(err)));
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
        defaultErrorComponent: lazyRouteComponent(() => import("@/components/ErrorState"), "ErrorState"),
    });
    setupRouterSsrQueryIntegration({ router, queryClient });
    return router;
}

declare module "@tanstack/react-query" {
    interface Register {
        mutationMeta: { silent?: boolean };
    }
}

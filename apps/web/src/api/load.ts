import { isCancelledError } from "@tanstack/react-query";

/**
 * For route loaders: run a query fetch, waiting out cancellations. A live update that arrives mid-fetch invalidates
 * the query, which cancels the fetch and starts a fresh one; that is not an error for the route.
 */
export async function load<T>(fetch: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt++) {
        try {
            return await fetch();
        } catch (err) {
            if (!isCancelledError(err) || attempt >= 5) throw err;
        }
    }
}

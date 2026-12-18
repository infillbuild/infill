import { queryOptions } from "@tanstack/react-query";
import type { LimitState } from "@infill/schemas";
import { request } from "@/api/client";

/** What the account may use and what it keeps now. */
export const limitsQuery = queryOptions({
    queryKey: ["limits"],
    queryFn: () => request<LimitState>("GET", "/api/limits"),
});

/** Asks the people who run the server for higher limits; they reply by email. */
export function requestHigherLimits(note: string): Promise<void> {
    return request<void>("POST", "/api/limits/request", { note });
}

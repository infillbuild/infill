import { queryOptions } from "@tanstack/react-query";
import type { ServerConfig } from "@infill/schemas";
import { request } from "@/api/client";

/** How the server is set up (where agents connect, the slicer). It doesn't change while the app runs. */
export const configQuery = queryOptions({
    queryKey: ["config"],
    queryFn: () => request<ServerConfig>("GET", "/api/config"),
    staleTime: "static",
});

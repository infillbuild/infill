import { z } from "zod";

/** What's on screen, in the URL so back/forward and shared URLs work: the version (latest if absent) and the inspector tab. */
export const workbenchSearch = z.object({
    v: z.number().int().positive().optional().catch(undefined),
    tab: z.enum(["model", "code", "history"]).optional().catch(undefined),
});

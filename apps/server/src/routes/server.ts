import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { ServerConfigSchema } from "@infill/schemas";
import { signInProviders } from "../auth.ts";
import { config } from "../config.ts";
import { replies } from "./replies.ts";

/** How this server is set up, for the app before anyone has signed in. */
export const serverRoutes: FastifyPluginAsyncZod = async (app) => {
    app.get(
        "/api/config",
        {
            schema: {
                tags: ["server"],
                summary: "Where agents connect, how exports reach the slicer, and how people sign in",
                response: replies({ 200: ServerConfigSchema }),
            },
        },
        () => ({
            mcpUrl: `${config.publicUrl}/mcp`,
            slicerApp: config.slicerApp,
            opensSlicer: config.opensSlicer,
            signIn: { required: config.signIn, providers: signInProviders },
        }),
    );
};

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
                summary: "Where agents connect, how people sign in, and whether there is a public site",
                response: replies({ 200: ServerConfigSchema }),
            },
        },
        () => ({
            mcpUrl: `${config.publicUrl}/mcp`,
            site: config.site,
            analytics: config.analytics,
            signIn: { required: config.signIn, email: config.emailSignIn, providers: signInProviders },
        }),
    );

    // OpenAI's portal reads the token as plain text from this exact path on the MCP server's host.
    const challenge = config.openaiAppsChallenge;
    if (challenge) app.get("/.well-known/openai-apps-challenge", { schema: { hide: true } }, (_req, reply) => reply.type("text/plain").send(challenge));
};

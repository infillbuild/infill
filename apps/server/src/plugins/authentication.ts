import type { FastifyRequest } from "fastify";
import fp from "fastify-plugin";
import { sessionUser } from "../auth.ts";
import { config } from "../config.ts";
import { webHeaders } from "../fetch.ts";
import type { User } from "../users.ts";

/** Sign-in is required and the request carries no session: answered with 401. */
export class SignInRequired extends Error {}

declare module "fastify" {
    interface FastifyInstance {
        /** An onRequest hook that sets `req.user` (or answers 401), for the routes that act for someone. */
        authenticate: (req: FastifyRequest) => Promise<void>;
        /** Whom a request acts for, for a route that needs it only some of the time (see /l/:id). */
        callerOf: (req: FastifyRequest) => Promise<User>;
    }
    interface FastifyRequest {
        /** Whom the request acts for; set by `app.authenticate`. */
        user: User;
    }
}

/**
 * Who is calling: the local user while sign-in is off, else the user signed in to this browser (Better Auth's session
 * cookie). Pages are never gated; the API behind them is.
 */
export const authentication = fp(
    async (app) => {
        app.decorateRequest("user", null as never);
        const callerOf = async (req: FastifyRequest): Promise<User> => {
            if (!config.signIn) return app.localUser;
            const user = await sessionUser(app.betterAuth, webHeaders(req));
            if (!user) throw new SignInRequired("Sign in to use Infill.");
            return user;
        };
        app.decorate("callerOf", callerOf);
        app.decorate("authenticate", async (req: FastifyRequest) => {
            req.user = await callerOf(req);
        });
    },
    { name: "authentication", dependencies: ["services"] },
);

import fp from "fastify-plugin";
import type { Auth } from "../auth.ts";
import type { AgentRenderer } from "../renderer.ts";
import type { User } from "../users.ts";
import type { Workspace } from "../workspace.ts";

export type Services = {
    workspace: Workspace;
    /** Better Auth: users and sessions. */
    betterAuth: Auth;
    /** The built-in user that owns everything while sign-in is off. */
    localUser: User;
    renderer: AgentRenderer;
};

declare module "fastify" {
    interface FastifyInstance {
        workspace: Workspace;
        betterAuth: Auth;
        localUser: User;
        renderer: AgentRenderer;
    }
}

/** The server's services as instance decorators, so every plugin reaches them as `app.workspace`, `app.betterAuth`, … */
export const services = fp<Services>(
    async (app, s) => {
        app.decorate("workspace", s.workspace);
        app.decorate("betterAuth", s.betterAuth);
        app.decorate("localUser", s.localUser);
        app.decorate("renderer", s.renderer);
    },
    { name: "services" },
);

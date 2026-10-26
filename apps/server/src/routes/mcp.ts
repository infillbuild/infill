import type { FastifyPluginAsync } from "fastify";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { config } from "../config.ts";
import type { Deps } from "../http.ts";
import { createMcpServer } from "../mcp.ts";

/**
 * MCP (2026-07-28, stateless: a fresh McpServer per request). Nothing lives in the connection: tools take the project as
 * an argument, and since_last keeps its cursor per user and project in the store. 2025-era clients are answered the
 * same way, per request without a session (the SDK's "stateless" legacy mode), so GET and DELETE, their session
 * operations, get a 405 from the SDK.
 *
 * MCP clients act for the local user. With sign-in required they're refused until they can sign in (OAuth, step 4 in
 * docs/hosting.md).
 */
export const mcpRoutes: FastifyPluginAsync<Deps> = async (app, { workspace, renderer, localUser }) => {
    const mcp = createMcpHandler(() => createMcpServer(workspace, renderer, localUser), {
        onerror: (err) => app.log.warn(`[mcp] ${err.message}`),
    });
    const handle = toNodeHandler(mcp);
    app.addHook("onClose", () => mcp.close());

    app.all("/mcp", async (req, reply) => {
        if (config.signIn) {
            return reply
                .code(401)
                .send({ jsonrpc: "2.0", error: { code: -32001, message: "This Infill requires sign-in, and MCP clients can't sign in yet." }, id: null });
        }
        reply.hijack();
        await handle(req.raw, reply.raw, req.body);
    });
};

// The web app, on the same origin as the API: from Vite with HMR in development, otherwise from the build.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { NodeRequest, sendNodeResponse } from "srvx/node";
import { config } from "./config.ts";
import { problem, sendProblem } from "./plugins/errors.ts";

/** Renders a page of the web app into the reply. */
export type ServePage = (req: FastifyRequest, reply: FastifyReply) => Promise<void>;

/**
 * Serves every GET that isn't the API or MCP as a page of the web app (TanStack Start renders it), and the client build's
 * files. Returns null when there is no web app to serve (`enabled` false, or not built yet). Anything else that matches no
 * route is a 404 problem.
 */
export async function serveWebApp(app: FastifyInstance, enabled: boolean): Promise<ServePage | null> {
    const isApi = (url: string) => url.startsWith("/api/") || url.startsWith("/mcp");
    // The public site's own files, which Start's routes draw rather than the client build holding them.
    const isSiteFile = (pathname: string) => /^\/(robots\.txt|sitemap\.xml|llms\.txt|llms-full\.txt|og\/[a-z0-9-]+\.png|docs\/[a-z0-9-]+\.md)$/.test(pathname);
    const nothingAt = (req: FastifyRequest) => problem(404, "not_found", `Nothing at ${req.method} ${req.url.split("?")[0]}.`);
    const notFound = (req: FastifyRequest, reply: FastifyReply) => sendProblem(reply, nothingAt(req));
    if (!enabled) {
        app.setNotFoundHandler(notFound);
        return null;
    }

    if (config.dev) {
        // Start's request handler runs inside Vite's middleware stack. HMR's WebSocket gets a port of its own, derived from
        // ours, so two dev servers don't share Vite's default one.
        const vite = await (
            await import("vite")
        ).createServer({
            root: config.webRoot,
            configFile: path.join(config.webRoot, "vite.config.ts"),
            server: { middlewareMode: true, hmr: { port: config.port + 10000 } },
            appType: "custom",
        });
        app.addHook("onClose", () => vite.close());
        const servePage: ServePage = async (req, reply) => {
            reply.hijack();
            vite.middlewares(req.raw, reply.raw, () => {
                reply.raw.writeHead(404, { "content-type": "application/problem+json" }).end(JSON.stringify(nothingAt(req)));
            });
        };
        app.setNotFoundHandler((req, reply) => (isApi(req.url) ? notFound(req, reply) : servePage(req, reply)));
        return servePage;
    }

    if (!fs.existsSync(config.webServerEntry)) {
        app.setNotFoundHandler(notFound);
        return null;
    }
    // The built Start server renders the pages; the client build is static files, and its hashed assets never change.
    const start = ((await import(pathToFileURL(config.webServerEntry).href)) as { default: { fetch: (req: Request) => Promise<Response> } }).default;
    const servePage: ServePage = async (req, reply) => {
        reply.hijack();
        await sendNodeResponse(reply.raw, await start.fetch(new NodeRequest({ req: req.raw, res: reply.raw })));
    };
    await app.register(fastifyStatic, {
        root: config.webClientDir,
        wildcard: false,
        setHeaders: (reply, file) => {
            if (file.includes(`${path.sep}assets${path.sep}`)) reply.header("cache-control", "public, max-age=31536000, immutable");
        },
    });
    app.setNotFoundHandler((req, reply) => {
        const pathname = req.url.split("?")[0] ?? "";
        const isPage = req.method === "GET" && !/\.[a-z0-9]+$/i.test(pathname);
        // Link checkers and previews may ask with HEAD first.
        const isFile = (req.method === "GET" || req.method === "HEAD") && isSiteFile(pathname);
        if (!isApi(pathname) && (isPage || isFile)) return servePage(req, reply);
        return notFound(req, reply);
    });
    return servePage;
}

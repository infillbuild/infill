import type { FastifyPluginAsync } from "fastify";
import { events } from "../events.ts";

/** Proxies close a connection with no traffic (Cloudflare after 100 s), and a project can sit quiet for much longer. */
const PING_EVERY_MS = 30_000;

/** Live events over a WebSocket: each socket hears what its user may see. */
export const liveRoutes: FastifyPluginAsync = async (app) => {
    app.get("/ws", { websocket: true, schema: { hide: true }, onRequest: app.authenticate }, (socket, req) => {
        const unsubscribe = events.subscribe(req.user.id, (event) => {
            if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
        });
        const ping = setInterval(() => {
            if (socket.readyState === socket.OPEN) socket.ping();
        }, PING_EVERY_MS).unref();
        socket.on("close", () => {
            clearInterval(ping);
            unsubscribe();
        });
    });
};

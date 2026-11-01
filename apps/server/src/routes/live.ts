import type { FastifyPluginAsync } from "fastify";
import { events } from "../events.ts";

/** Live events over a WebSocket: each socket hears what its user may see. */
export const liveRoutes: FastifyPluginAsync = async (app) => {
    app.get("/ws", { websocket: true, schema: { hide: true }, onRequest: app.authenticate }, (socket, req) => {
        const unsubscribe = events.subscribe(req.user.id, (event) => {
            if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
        });
        socket.on("close", unsubscribe);
    });
};

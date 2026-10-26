import type { FastifyPluginAsync } from "fastify";
import { events } from "../events.ts";
import { authenticate, type Deps } from "../http.ts";

/** Live events over a WebSocket: each socket hears what its user may see. */
export const liveRoutes: FastifyPluginAsync<Deps> = async (app, deps) => {
    app.get("/ws", { websocket: true, preHandler: authenticate(deps) }, (socket, req) => {
        const unsubscribe = events.subscribe(req.user.id, (event) => {
            if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
        });
        socket.on("close", unsubscribe);
    });
};

import fp from "fastify-plugin";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/** Rejects requests whose Host or Origin isn't this machine (protects the MCP endpoint and API against DNS rebinding). */
export const localOnly = fp(
    async (app) => {
        app.addHook("onRequest", async (req, reply) => {
            const host = (req.headers.host ?? "").replace(/:\d+$/, "");
            if (!LOCAL_HOSTS.has(host)) return reply.code(403).send({ error: `Forbidden host "${host}"` });
            const origin = req.headers.origin;
            if (!origin) return;
            let ok = false;
            try {
                ok = LOCAL_HOSTS.has(new URL(origin).hostname);
            } catch {
                ok = false;
            }
            if (!ok) return reply.code(403).send({ error: `Forbidden origin "${origin}"` });
        });
    },
    { name: "local-only" },
);

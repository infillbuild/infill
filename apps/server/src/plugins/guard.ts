import fp from "fastify-plugin";
import { config } from "../config.ts";
import { problem, sendProblem } from "./errors.ts";

/**
 * Refuses requests whose Host names a host this server doesn't answer to (`config.allowedHosts`), which is how another
 * site would point its own name at this server (DNS rebinding, the risk on localhost), and requests from a page on
 * another origin (an Origin that is neither the request's own Host nor the public URL's).
 */
export const allowedHosts = fp(
    async (app) => {
        app.addHook("onRequest", async (req, reply) => {
            const host = (req.headers.host ?? "").toLowerCase();
            const hostname = host.replace(/:\d+$/, "");
            if (!config.allowedHosts.has(hostname)) return sendProblem(reply, problem(403, "forbidden", `Forbidden host "${hostname}"`));
            const origin = req.headers.origin;
            if (!origin) return;
            let ok = false;
            try {
                const from = new URL(origin);
                ok = withPort(from.host, from.protocol) === withPort(host, from.protocol) || from.origin === config.publicOrigin;
            } catch {
                ok = false;
            }
            if (!ok) return sendProblem(reply, problem(403, "forbidden", `Forbidden origin "${origin}"`));
        });
    },
    { name: "allowed-hosts" },
);

/** "host:port", with the scheme's default port when there is none. */
function withPort(host: string, protocol: string): string {
    return /:\d+$/.test(host) ? host : `${host}:${protocol === "https:" ? 443 : 80}`;
}

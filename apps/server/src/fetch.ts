// Turning a Fastify request into a web Request, for the handlers that speak fetch (Better Auth).
import type { FastifyRequest } from "fastify";
import { config } from "./config.ts";

export function webHeaders(req: FastifyRequest): Headers {
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
        if (value === undefined || name === "content-length") continue;
        for (const v of Array.isArray(value) ? value : [value]) headers.append(name, v);
    }
    return headers;
}

export function webRequest(req: FastifyRequest, body?: BodyInit): Request {
    return new Request(new URL(req.url, config.publicUrl), { method: req.method, headers: webHeaders(req), body });
}

import fastifySwagger from "@fastify/swagger";
import type { FastifyInstance } from "fastify";
import { jsonSchemaTransform } from "fastify-type-provider-zod";

/**
 * The browser API described as OpenAPI 3.1, from the routes' zod schemas, at GET /api/openapi.json. Registered before the
 * routes, so it sees them all; the ones that aren't the browser API (MCP, pages, the WebSocket, Better Auth) set
 * `schema.hide`.
 */
export async function serveOpenApi(app: FastifyInstance): Promise<void> {
    await app.register(fastifySwagger, {
        openapi: {
            openapi: "3.1.0",
            info: {
                title: "Infill browser API",
                version: "0.1.0",
                description: "Errors are RFC 9457 problem details (application/problem+json) with a machine-readable `code`.",
            },
            tags: [
                { name: "server", description: "How this server is set up" },
                { name: "user", description: "What belongs to the caller as a whole" },
                { name: "projects", description: "The caller's projects, and one project under /api/projects/{id}" },
                { name: "links", description: "Links to picked geometry" },
            ],
        },
        transform: jsonSchemaTransform,
    });
    app.get("/api/openapi.json", { schema: { hide: true } }, () => app.swagger());
}

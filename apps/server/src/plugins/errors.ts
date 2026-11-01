import fp from "fastify-plugin";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import { ConflictError, LockedError, UserFacingError } from "../workspace.ts";
import { SignInRequired } from "./authentication.ts";

/** Every error becomes `{ error }` with the matching status; the conflict and lock answers carry what the UI needs. */
export const errors = fp(
    async (app) => {
        app.setErrorHandler((err, req, reply) => {
            if (err instanceof SignInRequired) return reply.code(401).send({ error: err.message });
            if (err instanceof ConflictError) return reply.code(409).send({ error: err.message, conflict: { path: err.path, current: err.current } });
            if (err instanceof LockedError) return reply.code(423).send({ error: err.message, locked: true });
            if (err instanceof UserFacingError) return reply.code(400).send({ error: err.message });
            if (hasZodFastifySchemaValidationErrors(err)) {
                const where = err.validationContext ?? "request";
                const issues = err.validation.map((v) => `${where}${v.instancePath.replaceAll("/", ".")} ${v.message ?? "is invalid"}`);
                return reply.code(400).send({ error: `Bad request: ${issues.join("; ")}` });
            }
            req.log.error(err);
            return reply.code(500).send({ error: err instanceof Error ? err.message : String(err) });
        });
    },
    { name: "errors" },
);

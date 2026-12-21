import { STATUS_CODES } from "node:http";
import type { FastifyReply } from "fastify";
import fp from "fastify-plugin";
import { hasZodFastifySchemaValidationErrors } from "fastify-type-provider-zod";
import type { Problem, ProblemCode } from "@infill/schemas";
import { RevisionConflictError, ConflictError, ForbiddenError, LimitError, NotFoundError, UserFacingError } from "../workspace.ts";
import { SignInRequired } from "./authentication.ts";

/** An RFC 9457 problem: `title` is the status phrase (as `about:blank` asks), `detail` the message to show. */
export function problem(status: number, code: ProblemCode, detail: string, extra: Pick<Problem, "conflict"> = {}): Problem {
    return { type: "about:blank", title: STATUS_CODES[status] ?? "Error", status, detail, code, ...extra };
}

export function sendProblem(reply: FastifyReply, p: Problem): FastifyReply {
    return reply.code(p.status).type("application/problem+json").send(p);
}

/** Every error becomes problem details with the matching status (see ProblemSchema in @infill/schemas). */
export const errors = fp(
    async (app) => {
        app.setErrorHandler((err, req, reply) => {
            if (err instanceof SignInRequired) return sendProblem(reply, problem(401, "sign_in_required", err.message));
            if (err instanceof NotFoundError) return sendProblem(reply, problem(404, "not_found", err.message));
            if (err instanceof ForbiddenError) return sendProblem(reply, problem(403, "forbidden", err.message));
            if (err instanceof RevisionConflictError) return sendProblem(reply, problem(409, "conflict", err.message));
            if (err instanceof ConflictError)
                return sendProblem(reply, problem(409, "conflict", err.message, { conflict: { path: err.path, current: err.current } }));
            if (err instanceof LimitError) return sendProblem(reply, problem(429, "limited", err.message));
            if (err instanceof UserFacingError) return sendProblem(reply, problem(400, "bad_request", err.message));
            if (hasZodFastifySchemaValidationErrors(err)) {
                const where = err.validationContext ?? "request";
                const issues = err.validation.map((v) => `${where}${v.instancePath.replaceAll("/", ".")} ${v.message ?? "is invalid"}`);
                return sendProblem(reply, problem(400, "invalid_request", `Bad request: ${issues.join("; ")}`));
            }
            req.log.error(err);
            return sendProblem(reply, problem(500, "internal", err instanceof Error ? err.message : String(err)));
        });
    },
    { name: "errors" },
);

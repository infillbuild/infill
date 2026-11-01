import type { z } from "zod";
import { ProblemSchema } from "@infill/schemas";

/**
 * A route's response schemas: its own replies, and problem details for every error (plugins/errors.ts). The serializer
 * checks each reply against them and drops fields they don't name.
 */
export const replies = <T extends Record<number, z.ZodType>>(own: T) => ({ ...own, default: ProblemSchema });

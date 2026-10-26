/**
 * Whom a request acts for: a user of Better Auth's `user` table, by id. An object rather than a bare id, so it can't be
 * swapped with a project id by mistake. While sign-in is off every request is the local user (see auth.ts).
 */
export type User = { readonly id: string };

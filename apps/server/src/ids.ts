// Every id Infill makes, for its own rows (projects, links, changes) and Better Auth's (users, sessions, OAuth records):
// a UUIDv7, stored as text. Made here rather than by the database, so the schema needs nothing database-specific, and
// ordered by time, so "after this id" means "newer" (the since_last cursor relies on that).
import { v7 } from "uuid";

export function newId(): string {
    return v7();
}

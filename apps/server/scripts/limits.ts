// Which accounts the limits on what one user may use (config.limits) don't apply to, in this server's database
// (INFILL_HOME, as the server reads it). The server asks the database each time, so a change counts from the next build;
// a sandbox that is already running stays counted until it stops.
//   npx tsx apps/server/scripts/limits.ts                    the accounts without limits
//   npx tsx apps/server/scripts/limits.ts lift <email>       no limits for that account
//   npx tsx apps/server/scripts/limits.ts restore <email>    the limits apply to it again
import type { Kysely } from "kysely";
import { FsBlobStore } from "../src/blobs.ts";
import { config } from "../src/config.ts";
import { openDatabase } from "../src/db.ts";
import { Store } from "../src/store.ts";

const [action, email] = process.argv.slice(2);
if (action !== undefined && ((action !== "lift" && action !== "restore") || !email)) {
    throw new Error("Usage: limits.ts [lift <email> | restore <email>]");
}

const db = await openDatabase(config.dbPath);
const store = new Store(db, new FsBlobStore(config.blobDir, 0));
// Better Auth's table: only read here, to find an account by its address and to name the ones listed.
const users: { id: string; email: string }[] = await (db as Kysely<any>).selectFrom("user").select(["id", "email"]).execute();

if (action && email) {
    const user = users.find((u) => u.email.toLowerCase() === email.toLowerCase());
    if (!user) {
        await db.destroy();
        throw new Error(`No account with the email ${email}.`);
    }
    await store.setExempt(user.id, action === "lift");
    console.log(action === "lift" ? `No limits apply to ${user.email} now.\n` : `The limits apply to ${user.email} again.\n`);
}

const exempt = await store.exemptions();
await db.destroy();
if (!exempt.length) console.log("The limits apply to every account.");
else {
    console.log("Accounts without limits:");
    for (const { userId, since } of exempt) console.log(`  ${users.find((u) => u.id === userId)?.email ?? userId}  (since ${since.slice(0, 10)})`);
}

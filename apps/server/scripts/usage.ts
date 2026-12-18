// What each user used and what they keep here, from this server's database (INFILL_HOME, as the server reads it): worker
// jobs and their time, how long hosted sandboxes ran for them, and their projects, versions and stored bytes. It only
// reads, so it can run beside the server.
//   npx tsx apps/server/scripts/usage.ts [--days 30]
import type { Kysely } from "kysely";
import { FsBlobStore } from "../src/blobs.ts";
import { config } from "../src/config.ts";
import { openDatabase } from "../src/db.ts";
import { Store, usageDay } from "../src/store.ts";

const args = process.argv.slice(2);
const daysFlag = args.indexOf("--days");
const days = daysFlag >= 0 ? Number(args[daysFlag + 1]) : 30;
if (!Number.isInteger(days) || days < 1) throw new Error("--days takes a whole number of days, 1 or more.");

const db = await openDatabase(config.dbPath);
const store = new Store(db, new FsBlobStore(config.blobDir, 0));
const from = usageDay(new Date(Date.now() - (days - 1) * 86_400_000));
const used = await store.usageSince(from);
const stored = await store.storageByUser();
// Better Auth's table: only read here, to put a name to an id.
const users: { id: string; email: string }[] = await (db as Kysely<any>).selectFrom("user").select(["id", "email"]).execute();
await db.destroy();

type Row = { user: string; builds: number; previews: number; other: number; workerS: number; sandboxS: number; projects: number; versions: number; mb: number };
const rows: Row[] = users.map(({ id, email }) => {
    const mine = used.filter((u) => u.userId === id);
    const jobs = mine.filter((u) => u.kind !== "sandbox");
    const count = (kind: string) => mine.find((u) => u.kind === kind)?.count ?? 0;
    const keeps = stored.get(id) ?? { projects: 0, versions: 0, bytes: 0 };
    return {
        user: email,
        builds: count("build"),
        previews: count("preview"),
        other: jobs.reduce((sum, u) => sum + u.count, 0) - count("build") - count("preview"),
        workerS: Math.round(jobs.reduce((sum, u) => sum + u.ms, 0) / 1000),
        sandboxS: Math.round((mine.find((u) => u.kind === "sandbox")?.ms ?? 0) / 1000),
        projects: keeps.projects,
        versions: keeps.versions,
        mb: Math.round((keeps.bytes / 1024 ** 2) * 10) / 10,
    };
});
rows.sort((a, b) => b.workerS + b.sandboxS - (a.workerS + a.sandboxS) || b.mb - a.mb);

const columns: [keyof Row, string][] = [
    ["user", "user"],
    ["builds", "builds"],
    ["previews", "previews"],
    ["other", "other jobs"],
    ["workerS", "worker s"],
    ["sandboxS", "sandbox s"],
    ["projects", "projects"],
    ["versions", "versions"],
    ["mb", "stored MB"],
];
const total: Row = { user: "all", builds: 0, previews: 0, other: 0, workerS: 0, sandboxS: 0, projects: 0, versions: 0, mb: 0 };
for (const row of rows) for (const [key] of columns) if (key !== "user") total[key] = Math.round((total[key] + row[key]) * 10) / 10;
const table = [...rows, total].map((row) => columns.map(([key]) => String(row[key])));
const widths = columns.map(([, title], i) => Math.max(title.length, ...table.map((cells) => cells[i]?.length ?? 0)));
const line = (cells: string[]) => cells.map((cell, i) => (i === 0 ? cell.padEnd(widths[i] ?? 0) : cell.padStart(widths[i] ?? 0))).join("  ");

console.log(`Usage since ${from} (${days} day${days === 1 ? "" : "s"}, UTC); stored is what's there now.\n`);
console.log(line(columns.map(([, title]) => title)));
for (const cells of table) console.log(line(cells));

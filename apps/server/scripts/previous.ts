// Whether the version before still runs on the data this one leaves behind, so that a deploy can be rolled back
// (docs/architecture.md, under Store). `npm run owners -- --previous <git ref>` runs this on the database it made: real
// builds, print settings, shares and links, so nothing is built here. The ref's own code opens it, reads every project
// and saves to them, and then this checkout's code opens it again.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 1024 ** 3 }).trim();

export type Pass = { root: string; home: string; step: "save" | "read" };
export type Outcome = { error?: string; projects: number; versions: number; saved?: Saved };
/** What the version before saved, for this one to find again. */
export type Saved = { made: string; deleted: string; edited: string; versions: number };

/** A `data` folder (it changes) that `ref`'s code should be able to use. Calls `check` with what came of it. */
export function checkPrevious(data: string, ref: string, check: (label: string, ok: boolean, detail?: unknown) => void): void {
    const started = Date.now();
    const commit = git("rev-parse", "--short=12", `${ref}^{commit}`);
    // What decides the data: the server, the schemas, the worker's results, and the libraries.
    const paths = ["apps/server/src", "packages/schemas", "worker/src", "package-lock.json"];
    if (!git("status", "--porcelain", "--", ...paths) && !git("diff", "--name-only", commit, "--", ...paths)) {
        console.log(`── the version before (${commit}) has the same server: nothing to check`);
        return;
    }

    // Everything belongs to the local user, whom a server without sign-in acts for.
    const db = new DatabaseSync(path.join(data, "infill.db"));
    db.exec("UPDATE projects SET owner_id = (SELECT id FROM user WHERE email = 'local@infill.invalid')");
    db.close();

    const previous = path.join(data, "previous-version");
    checkout(commit, previous);
    const old = run({ root: previous, home: data, step: "save" });
    check(`the version before (${commit}) reads what this one saved, and saves to it`, !old.error && old.projects > 0 && old.versions > 0, old.error ?? old);
    if (!old.error) {
        const now = run({ root, home: data, step: "read" }, old.saved);
        check("and this version reads that again", !now.error, now.error);
        console.log(`   ${old.projects} projects, ${old.versions} versions, ${((Date.now() - started) / 1000).toFixed(1)} s`);
    }
}

/** The commit's files, with this checkout's node_modules when the lockfile is the same. */
function checkout(commit: string, to: string): void {
    fs.mkdirSync(to);
    const archive = execFileSync("git", ["archive", commit], { cwd: root, maxBuffer: 1024 ** 3 });
    execFileSync("tar", ["-x", "-C", to], { input: archive });
    const lock = "package-lock.json";
    if (fs.readFileSync(path.join(to, lock), "utf8") !== fs.readFileSync(path.join(root, lock), "utf8")) {
        execFileSync("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--prefer-offline"], { cwd: to, stdio: "ignore" });
        return;
    }
    const link = (from: string) => {
        const modules = path.join(from, "node_modules");
        if (!fs.existsSync(path.join(root, modules))) return;
        fs.mkdirSync(path.join(to, modules));
        // The workspaces' own packages are links into the checkout, so they have to lead to the commit's.
        for (const name of fs.readdirSync(path.join(root, modules)))
            if (name !== "@infill") fs.symlinkSync(path.join(root, modules, name), path.join(to, modules, name));
    };
    for (const dir of [".", "apps/server", ...fs.readdirSync(path.join(root, "packages")).map((p) => path.join("packages", p))]) link(dir);
    fs.mkdirSync(path.join(to, "node_modules/@infill"));
    for (const dir of [...fs.readdirSync(path.join(to, "packages")).map((p) => `packages/${p}`), "apps/server"])
        fs.symlinkSync(path.join(to, dir), path.join(to, "node_modules/@infill", path.basename(dir)));
}

/** In a process of its own: a version's settings and modules are fixed once loaded. */
function run(pass: Pass, saved?: Saved): Outcome {
    const answer = path.join(pass.home, `previous-${pass.step}.json`);
    const child = spawnSync(process.execPath, ["--import", "tsx", path.join(here, "previous-pass.ts"), JSON.stringify({ ...pass, saved, answer })], {
        cwd: root,
        encoding: "utf8",
        timeout: 60_000,
        env: { ...process.env, INFILL_HOME: pass.home, INFILL_SIGN_IN: "0", INFILL_SANDBOX: "off", INFILL_LOG: "warn" },
    });
    if (fs.existsSync(answer)) return JSON.parse(fs.readFileSync(answer, "utf8")) as Outcome;
    return { projects: 0, versions: 0, error: `it stopped: ${(child.stderr || child.stdout || String(child.error)).slice(-1500)}` };
}

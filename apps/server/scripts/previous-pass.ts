// One version's turn on the data, for previous.ts: loads the server from a checkout, reads every project and, for the
// version before, saves to them. What it calls has to exist in both versions, so it stays with the browser API and a few
// methods of the store; a pull request that renames one of those has to call either name here.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Outcome, Pass, Saved } from "./previous.ts";

const { root, step, saved, answer } = JSON.parse(process.argv[2]!) as Pass & { saved?: Saved; answer: string };

async function pass(): Promise<Outcome> {
    const { createApp } = (await import(pathToFileURL(path.join(root, "apps/server/src/app.ts")).href)) as typeof import("../src/app.ts");
    const { app, workspace, localUser, close } = await createApp({ web: false });
    const { store } = workspace;

    async function call<T>(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object): Promise<T> {
        const res = await app.inject({ method, url, payload });
        if (res.statusCode >= 300) throw new Error(`${method} ${url}: ${res.statusCode} ${res.body.slice(0, 600)}`);
        return (res.body ? JSON.parse(res.body) : null) as T;
    }
    type Listed = { id: string; name: string };
    type Detail = Listed & { revision: number; files: Record<string, string> };
    const versionsOf = (id: string) => call<{ seq: number }[]>("GET", `/api/projects/${id}/versions`);

    const projects = await call<Listed[]>("GET", "/api/projects");
    let versions = 0;
    let built: string | undefined;
    for (const { id } of projects) {
        await call("GET", `/api/projects/${id}`);
        const seqs = (await versionsOf(id)).map((v) => v.seq);
        versions += seqs.length;
        if (seqs.length) built ??= id;
        for (const seq of seqs) {
            await call("GET", `/api/projects/${id}/versions/${seq}`);
            await call("GET", `/api/projects/${id}/versions/${seq}/files`);
            await call("GET", `/api/projects/${id}/versions/${seq}/mesh`);
        }
        if (seqs.length > 1) await call("GET", `/api/projects/${id}/compare?from=${seqs.at(-1)}&to=${seqs[0]}`);
    }
    if (!built) throw new Error("no project has a version, so this checks nothing");
    const outcome: Outcome = { projects: projects.length, versions };

    if (step === "save") {
        const before = await call<Detail>("GET", `/api/projects/${built}`);
        const [file, content] = Object.entries(await workspace.files(built))[0]!;
        const files = [{ path: file, base: content, content: `${content}\n# edited\n` }];
        await call("PATCH", `/api/projects/${built}/files`, { revision: before.revision, files });
        await call("PATCH", `/api/projects/${built}`, { name: "Renamed by the version before" });
        await store.setProjectPrinter(built, (await store.projectPrinter(built))!);
        // The latest version saved once more, since a build would take a worker.
        const seq = await store.latestSeq(built);
        const mesh = JSON.parse((await store.getMesh(built, seq))!) as unknown;
        await store.addVersion({ ...(await store.getVersion(built, seq))!, summary: "Saved by the version before", mesh });
        const made = (await workspace.createProject(localUser, "Made by the version before")).id;
        const deleted = (projects.find((p) => p.id !== built) ?? (await workspace.createProject(localUser, "To delete"))).id;
        await call("DELETE", `/api/projects/${deleted}`);
        outcome.saved = { made, deleted, edited: built, versions: (await versionsOf(built)).length };
    }
    if (saved) {
        const edited = projects.find((p) => p.id === saved.edited);
        const wrong = [
            edited?.name !== "Renamed by the version before" && "the new name",
            !Object.values(await workspace.files(saved.edited)).some((f) => f.endsWith("# edited\n")) && "the edited file",
            (await versionsOf(saved.edited)).length !== saved.versions && "the saved version",
            !projects.some((p) => p.id === saved.made) && "the new project",
            projects.some((p) => p.id === saved.deleted) && "the deletion",
        ].filter(Boolean);
        if (wrong.length) throw new Error(`lost: ${wrong.join(", ")}`);
    }
    await close();
    return outcome;
}

const outcome = await pass().catch((err: unknown): Outcome => ({ projects: 0, versions: 0, error: err instanceof Error ? err.message : String(err) }));
fs.writeFileSync(answer, JSON.stringify(outcome));
process.exit(0);

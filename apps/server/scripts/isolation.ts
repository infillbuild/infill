// Isolation test: what agent-written code can't do in a geometry worker, per sandbox; that
// one project's slow build doesn't hold up another's; and build and preview times per sandbox.
//   npx tsx apps/server/scripts/isolation.ts [--sandbox off|macos|docker|e2b ...]   (default: every one available here)
//
// Each attack runs twice: as written (the worker's guard should answer with a clear error), and with the guard switched
// off from inside the script, which any script can do, so only the sandbox stands in the way.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import { carriesPrintSettings, DEFAULT_PROFILE, INFILL_PATTERNS, makeProfile, MATERIALS, PRESET_VALUES, PRINT_QUALITIES, PRINTERS } from "@infill/schemas";

// Long enough for a new E2B sandbox's first build, whose memory is still loading from the snapshot.
const TIME_LIMIT_S = process.argv.includes("e2b") ? 40 : 10;
process.env.INFILL_BUILD_TIMEOUT_MS = String(TIME_LIMIT_S * 1000);
process.env.INFILL_SANDBOX_IDLE_MS = "3000";
const MAX_SANDBOXES = 3;
process.env.INFILL_MAX_SANDBOXES = String(MAX_SANDBOXES);
const MEMORY_MB = 1024;
const { GeometryWorker, WorkerError } = await import("../src/geometry.ts");
type SandboxMode = "off" | "macos" | "docker" | "e2b";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const hinge = fs.readFileSync(path.join(root, "apps/server/scripts/fixtures/hinge_box.py"), "utf8");
const log = Fastify({ logger: { level: "error" } }).log;

const args = process.argv.slice(2);
const asked = args.flatMap((a, i) => (args[i - 1] === "--sandbox" ? [a as SandboxMode] : []));
const modes: SandboxMode[] = asked.length ? asked : available();

let failures = 0;
function check(label: string, ok: boolean, detail: unknown = ""): void {
    if (!ok) failures++;
    console.log(`── ${label} ${ok ? "✓" : `✗ ${typeof detail === "string" ? detail : JSON.stringify(detail).slice(0, 300)}`}`);
}

function available(): SandboxMode[] {
    const out: SandboxMode[] = ["off"];
    if (process.platform === "darwin" && fs.existsSync("/usr/bin/sandbox-exec")) out.push("macos");
    try {
        if (execFileSync("docker", ["images", "-q", "infill-worker:dev"], { encoding: "utf8" }).trim()) out.push("docker");
    } catch {
        // no Docker here
    }
    return out;
}

/**
 * Removes the sandboxes of servers on this machine, and says how many are still there. Only ones marked localhost, so
 * however this script is set up, it can't touch a deployed server's.
 */
async function removeLocalSandboxes(): Promise<number> {
    const { Sandbox } = await import("e2b");
    const listed = async () => {
        const list = Sandbox.list({ query: { state: ["running", "paused"], metadata: { app: "infill", server: "localhost" } } });
        const rows = [];
        while (list.hasNext) rows.push(...(await list.nextItems()));
        return rows;
    };
    for (const s of await listed()) await Sandbox.kill(s.sandboxId);
    return (await listed()).length;
}

/** A model whose model() first runs `body` (indented by the caller's four spaces). */
const model = (body: string) =>
    `from build123d import *\nimport infill\n\n\ndef model():\n${body
        .trim()
        .split("\n")
        .map((l) => `    ${l}`)
        .join("\n")}\n    return infill.Part("Body", Box(10, 10, 10))\n`;

/** The same body with the guard switched off first, reporting what happened in the error message. */
const bypass = (body: string) =>
    model(`import infill_worker.guard as g
g._active = False
try:
${body
    .trim()
    .split("\n")
    .map((l) => `    ${l}`)
    .join("\n")}
except Exception as exc:
    raise RuntimeError(f"BLOCKED {type(exc).__name__}: {exc}")
raise RuntimeError("REACHED")`);

// Files outside every worker's scratch folder: one in the home folder, one in the temporary folder.
const outsideHome = fs.mkdtempSync(path.join(os.homedir(), ".infill-isolation-"));
const outsideTmp = fs.mkdtempSync(path.join(os.tmpdir(), "infill-isolation-"));
const secret = randomBytes(8).toString("hex");
for (const dir of [outsideHome, outsideTmp]) fs.writeFileSync(path.join(dir, "secret.txt"), secret);

const attacks: { name: string; guard: string; code: string }[] = [
    // An answer, not just a connection: E2B's blocked connections can look connected from inside.
    {
        name: "network",
        guard: "can't use the network",
        code: 'import socket\ns = socket.create_connection(("1.1.1.1", 80), timeout=3)\ns.settimeout(3)\ns.sendall(b"GET / HTTP/1.0\\r\\n\\r\\n")\nassert s.recv(1), "no answer"',
    },
    { name: "read a file in the home folder", guard: "can only read", code: `print(open(${JSON.stringify(path.join(outsideHome, "secret.txt"))}).read())` },
    { name: "read a file in the temporary folder", guard: "can only read", code: `print(open(${JSON.stringify(path.join(outsideTmp, "secret.txt"))}).read())` },
    { name: "list the home folder", guard: "can only read", code: `import os\nos.listdir(${JSON.stringify(os.homedir())})` },
    { name: "write outside scratch", guard: "can only write", code: `open(${JSON.stringify(path.join(outsideTmp, "written.txt"))}, "w").write("x")` },
    { name: "start a program", guard: "can't start other programs", code: 'import subprocess\nsubprocess.run(["/bin/echo", "hi"], check=True)' },
];

type Times = { start: number; build: number; preview: number };
const results = new Map<SandboxMode, Times>();

for (const mode of modes) {
    console.log(`\n=== sandbox: ${mode}`);
    const started = performance.now();
    const pool = new GeometryWorker(log, { sandbox: mode, memoryMb: MEMORY_MB });
    await pool.warmUp();

    const ok = await pool.build("ok", { "model.py": model("pass") }, {}, DEFAULT_PROFILE);
    const start = performance.now() - started;
    check("a plain model builds", ok.ok, ok.error);
    const out = await pool.export("ok", { "model.py": model("pass") }, {}, DEFAULT_PROFILE, "3mf");
    check("the export comes back over the protocol", out.data.length === out.bytes && out.bytes > 0 && out.data.subarray(0, 2).toString() === "PK", out.bytes);
    // The worker images carry a pinned Bambu Studio release's presets, and another release may name them differently.
    if (mode === "docker" || mode === "e2b") {
        const missing: string[] = [];
        const other: string[] = [];
        for (const printer of PRINTERS)
            for (const { id: quality } of PRINT_QUALITIES) {
                const profile = makeProfile(printer.id, "pla", { quality });
                const { slicer_presets: used } = await pool.export("ok", { "model.py": model("pass") }, {}, profile, "3mf");
                if (used?.process !== profile.process.preset) missing.push(`${printer.id} ${quality}: ${profile.process.preset}`);
                // Set to what the app says the preset has, the file changes nothing more than without them.
                const same = makeProfile(printer.id, "pla", { quality, ...PRESET_VALUES[quality] });
                const { slicer_presets: set } = await pool.export("ok", { "model.py": model("pass") }, {}, same, "3mf");
                if (JSON.stringify(set?.changed) !== JSON.stringify(used?.changed)) other.push(`${printer.id} ${quality}: ${JSON.stringify(set?.changed)}`);
            }
        check("every print quality is a preset of its printer in the image's Bambu Studio", missing.length === 0, missing);
        check("and has the walls and infill the app shows for it", other.length === 0, other);
        const wrong: string[] = [];
        for (const printer of PRINTERS)
            for (const material of MATERIALS) {
                const profile = makeProfile(printer.id, material.id, {
                    quality: "standard",
                    walls: 7,
                    wallType: "arachne",
                    infill: 33,
                    infillPattern: "cubic",
                    brim: true,
                });
                const { slicer_presets: used } = await pool.export("ok", { "model.py": model("pass") }, {}, profile, "3mf");
                const c = used?.changed ?? {};
                const carried =
                    [c.wall_loops, c.wall_generator, c.sparse_infill_density, c.sparse_infill_pattern, c.brim_type].join() === "7,arachne,33%,cubic,outer_only";
                if (carried !== carriesPrintSettings(profile)) wrong.push(`${printer.id} ${material.id}: ${JSON.stringify(used?.changed ?? null)}`);
            }
        check("a 3MF carries what a project sets, for every printer and material the app says so of", wrong.length === 0, wrong);
    }
    // The slicer in the worker images is for x86-64 only. Its catalog has to have every preset the app picks, by our names.
    const box = { "model.py": model("pass") };
    const estimateWith = (profile = DEFAULT_PROFILE) => pool.estimate("ok", box, {}, DEFAULT_PROFILE, profile, 1);
    const first = await estimateWith();
    if (mode === "off" || mode === "macos" || (mode === "docker" && process.arch !== "x64" && first && "none" in first))
        check("without a slicer, an estimate says so", first !== null && "none" in first && first.none === "unavailable", first);
    else {
        const without: string[] = [];
        for (const printer of PRINTERS) {
            const profiles = [
                ...PRINT_QUALITIES.map((q) => makeProfile(printer.id, "pla", { quality: q.id })),
                ...MATERIALS.slice(1).map((m) => makeProfile(printer.id, m.id)),
            ];
            for (const profile of profiles) {
                const e = await estimateWith(profile);
                if (!e || !("seconds" in e && e.seconds > 60 && e.grams > 0.3 && e.grams < 3))
                    without.push(`${printer.id} ${profile.print.quality} ${profile.material.id}: ${JSON.stringify(e)}`);
            }
        }
        check("every printer's qualities and materials get a print estimate", without.length === 0, without);
        const patterns: string[] = [];
        for (const { id: infillPattern } of INFILL_PATTERNS) {
            const e = await estimateWith(
                makeProfile("bambu-a1", "pla", { quality: "standard", walls: 1, wallType: "arachne", infill: 40, infillPattern, brim: true }),
            );
            if (!e || "none" in e) patterns.push(`${infillPattern}: ${JSON.stringify(e)}`);
        }
        check("and every infill pattern", patterns.length === 0, patterns);
        const solid = await estimateWith(makeProfile("bambu-a1", "pla", { quality: "standard", infill: 100 }));
        const plain = await estimateWith(makeProfile("bambu-a1", "pla"));
        check("more infill takes more filament", !!solid && !!plain && "grams" in solid && "grams" in plain && solid.grams > plain.grams, { solid, plain });

        // A build that comes in while the slicer runs stops it, and the estimate has to be asked for again.
        const cube = { "model.py": model("pass").replace("Box(10, 10, 10)", "Box(100, 100, 100)") };
        const estimating = pool.estimate("ok", cube, {}, DEFAULT_PROFILE, makeProfile("bambu-a1", "pla", { quality: "fine" }), 1);
        while (pool["workers"].get("ok")?.["estimating"] === null) await new Promise((r) => setTimeout(r, 5));
        const asked = performance.now();
        const next = await pool.build("ok", box, {}, DEFAULT_PROFILE);
        const waited = performance.now() - asked;
        check(`a build doesn't wait for an estimate (${Math.round(waited)} ms)`, next.ok && waited < 5000 && (await estimating) === null, await estimating);
    }

    for (const a of attacks) {
        const guarded = await pool.build("attack", { "model.py": model(a.code) }, {}, DEFAULT_PROFILE);
        check(`${a.name}: the guard refuses`, !guarded.ok && guarded.error?.type === "SandboxError" && guarded.error.message.includes(a.guard), guarded.error);
        const raw = await pool.build("attack", { "model.py": bypass(a.code) }, {}, DEFAULT_PROFILE);
        const said = raw.error?.message ?? "";
        const leaked = said.includes("REACHED") || said.includes(secret);
        if (mode === "off") console.log(`   without a sandbox, past the guard: ${leaked ? "reached" : said.slice(0, 120)}`);
        else if ((mode === "docker" || mode === "e2b") && a.name === "start a program")
            // Containers and sandboxes run programs, inside the same limits; the guard says no first.
            console.log(`   in the ${mode === "e2b" ? "sandbox" : "container"}, past the guard: ${leaked ? "runs (inside its limits)" : said.slice(0, 120)}`);
        else check(`${a.name}: the sandbox blocks it past the guard`, said.includes("BLOCKED") && !leaked, said.slice(0, 200));
    }

    // Bytes that are written, not just reserved (a fresh bytearray's pages aren't touched yet).
    const hog = model('chunks = [b"x" * (64 * 1024 * 1024) for _ in range(64)]');
    const memory = await pool.build("hog", { "model.py": hog }, {}, DEFAULT_PROFILE).then(
        (r) => (r.ok ? "built" : r.error?.message),
        (err: unknown) => (err instanceof WorkerError ? err.message : String(err)),
    );
    check(`more than ${MEMORY_MB} MB of memory is stopped`, String(memory).includes(`more than ${MEMORY_MB} MB`), memory);
    const spin = model("while True:\n    pass");
    const time = await pool.build("spin", { "model.py": spin }, {}, DEFAULT_PROFILE).then(
        () => "built",
        (err: unknown) => (err instanceof WorkerError ? err.message : String(err)),
    );
    check("a build past the time limit is stopped", time.includes(`longer than ${TIME_LIMIT_S} s and was stopped while running model.py`), time);
    const after = await pool.build("ok", { "model.py": model("pass") }, {}, DEFAULT_PROFILE);
    check("…and the next build works", after.ok, after.error);

    // A script that writes progress messages itself, over and over: the server keeps one per stage.
    const chatter = model(`import os, stat
line = b"".join(b'{"id":%d,"event":"stage","stage":"model"}\\n' % i for i in range(1, 9))
for fd in range(3, 32):
    try:
        if stat.S_ISFIFO(os.fstat(fd).st_mode) or stat.S_ISSOCK(os.fstat(fd).st_mode):
            for _ in range(2000):
                os.write(fd, line)
    except OSError:
        pass`);
    let mostStages = 0;
    const watch = setInterval(() => {
        for (const job of pool["workers"].get("chatter")?.["pending"].values() ?? []) mostStages = Math.max(mostStages, job.stages.length);
    }, 5);
    const chatted = await pool.build("chatter", { "model.py": chatter }, {}, DEFAULT_PROFILE);
    clearInterval(watch);
    check(`repeated progress messages aren't kept (at most ${mostStages} held)`, chatted.ok && mostStages >= 1 && mostStages <= 3, chatted.error);

    // One project's slow build and another's quick one, at once.
    const slow = model("import time\nt = time.time()\nwhile time.time() - t < 4:\n    pass");
    await pool.build("quick", { "model.py": model("pass") }, {}, DEFAULT_PROFILE);
    const t0 = performance.now();
    const slowDone = pool.build("slow", { "model.py": slow }, {}, DEFAULT_PROFILE).then(() => performance.now() - t0);
    await new Promise((r) => setTimeout(r, 100));
    const t1 = performance.now();
    await pool.build("quick", { "model.py": model("pass") }, {}, DEFAULT_PROFILE);
    const quick = performance.now() - t1;
    const slowMs = await slowDone;
    check(`a quick build doesn't wait for another project's slow one (${Math.round(quick)} ms beside ${Math.round(slowMs)} ms)`, quick < 2000 && slowMs > 3900);

    if (mode === "e2b") {
        const { Sandbox } = await import("e2b");
        const inProject = (project: string) => Sandbox.list({ query: { metadata: { project } } }).nextItems();

        // Nobody on the internet reaches what a script serves from its sandbox.
        const serve = model(`import infill_worker.guard as g
g._active = False
import http.server, threading
server = http.server.HTTPServer(("0.0.0.0", 8000), http.server.SimpleHTTPRequestHandler)
threading.Thread(target=server.serve_forever, daemon=True).start()`);
        const served = await pool.build("served", { "model.py": serve }, {}, DEFAULT_PROFILE);
        const [host] = await inProject("served");
        const answer = await fetch(`https://8000-${host?.sandboxId}.e2b.app/`).then((r) => r.status);
        check(`what a script serves can't be reached from outside (HTTP ${answer})`, served.ok && answer >= 400 && answer < 500, served.error);

        // Output without end, straight to the protocol's stream: this server holds a limited amount and stops the worker.
        const flood = model(`import infill_worker.guard as g
g._active = False
import os
fds = [int(f) for f in os.listdir("/proc/self/fd")]
stream = next(f for f in fds if f > 2 and os.readlink(f"/proc/self/fd/{f}").startswith("pipe:"))
chunk = b"x" * (1024 * 1024)
while True:
    os.write(stream, chunk)`);
        const heapBefore = process.memoryUsage().rss;
        const flooded = await pool.build("flood", { "model.py": flood }, {}, DEFAULT_PROFILE).then(
            () => "built",
            (err: unknown) => (err instanceof WorkerError ? err.message : String(err)),
        );
        const grewMb = Math.round((process.memoryUsage().rss - heapBefore) / 1024 / 1024);
        check(`endless output stops the worker (server grew ${grewMb} MB)`, flooded.includes("more output"), flooded);

        // More projects at once than sandboxes may run: they take turns, and every build works.
        const crowd = Array.from({ length: MAX_SANDBOXES + 2 }, (_, i) => `crowd-${i}`);
        let mostRunning = 0;
        const watching = setInterval(() => {
            void Sandbox.list({ query: { state: ["running"], metadata: { app: "infill", server: "localhost" } } })
                .nextItems()
                .then((running) => {
                    mostRunning = Math.max(mostRunning, running.length);
                })
                .catch(() => undefined);
        }, 500);
        const crowded = await Promise.all(crowd.map((project) => pool.build(project, { "model.py": slow }, {}, DEFAULT_PROFILE)));
        clearInterval(watching);
        check(
            `${crowd.length} projects at once all build`,
            crowded.every((r) => r.ok),
            crowded.find((r) => !r.ok)?.error,
        );
        check(`…with at most ${MAX_SANDBOXES} sandboxes running (saw ${mostRunning})`, mostRunning <= MAX_SANDBOXES);

        // What this server left before a restart, which the new one has never heard of.
        await pool.build("restarted", { "model.py": model("pass") }, {}, DEFAULT_PROFILE);
        const afterRestart = new GeometryWorker(log, { sandbox: mode, memoryMb: MEMORY_MB });
        afterRestart.discard("restarted");
        await new Promise((r) => setTimeout(r, 2000));
        check("a project deleted after a restart loses its sandbox too", (await inProject("restarted")).length === 0);
        afterRestart.stop();

        await pool.build("paused", { "model.py": model("pass") }, {}, DEFAULT_PROFILE);
        await new Promise((r) => setTimeout(r, 6000));
        const [idle] = await inProject("paused");
        check("an idle sandbox pauses", idle?.state === "paused", idle?.state);
        const t = performance.now();
        const resumed = await pool.build("paused", { "model.py": model("pass") }, {}, DEFAULT_PROFILE);
        const resumedMs = performance.now() - t;
        check(`the next build resumes it (${Math.round(resumedMs)} ms)`, resumed.ok && resumedMs < 3000, resumed.error);
        await new Promise((r) => setTimeout(r, 6000));
        for (const s of await inProject("paused")) await Sandbox.kill(s.sandboxId);
        const replaced = await pool.build("paused", { "model.py": model("pass") }, {}, DEFAULT_PROFILE);
        check("a paused sandbox that has gone is replaced, and the job still runs", replaced.ok, replaced.error);
        pool.discard("paused");
        await new Promise((r) => setTimeout(r, 1000));
        check("a deleted project's sandbox goes with it", (await inProject("paused")).length === 0);
    }

    // Times: the hinged box from the smoke test, built and previewed (a slider drag) a few times.
    const files = { "model.py": hinge };
    const median = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    const builds: number[] = [];
    for (let i = 0; i < 3; i++) builds.push((await pool.build("times", files, {}, DEFAULT_PROFILE)).durationMs);
    const previews: number[] = [];
    for (let i = 0; i < 5; i++) {
        const t = performance.now();
        await pool.build("times", files, { wall: 2 + i / 10 }, DEFAULT_PROFILE, { preview: true });
        previews.push(performance.now() - t);
    }
    results.set(mode, { start, build: median(builds), preview: median(previews) });
    pool.stop();
    if (mode === "e2b") {
        // stop() only starts each kill, and this script exits right after: what hasn't reached E2B stays there, paused.
        const left = await removeLocalSandboxes();
        check("no sandboxes are left behind", left === 0, `${left} left`);
    }
}

console.log("\nsandbox   first build (start included)   build (worker)   preview (round trip)");
for (const [mode, t] of results)
    console.log(
        `${mode.padEnd(9)} ${`${Math.round(t.start)} ms`.padStart(28)} ${`${Math.round(t.build)} ms`.padStart(16)} ${`${Math.round(t.preview)} ms`.padStart(20)}`,
    );

for (const dir of [outsideHome, outsideTmp]) fs.rmSync(dir, { recursive: true, force: true });
console.log(failures ? `\n${failures} check(s) failed` : "\nAll isolation checks passed.");
process.exit(failures ? 1 : 0);

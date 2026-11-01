// Isolation test (step 3 of docs/hosting.md): what agent-written code can't do in a geometry worker, per sandbox; that
// one project's slow build doesn't hold up another's; and build and preview times per sandbox.
//   npx tsx apps/server/scripts/isolation.ts [--sandbox off|macos|docker ...]   (default: every one available here)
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
import { DEFAULT_PROFILE } from "@infill/schemas";

process.env.INFILL_BUILD_TIMEOUT_MS = "10000";
const MEMORY_MB = 1024;
const { GeometryWorker, WorkerError } = await import("../src/geometry.ts");
type SandboxMode = "off" | "macos" | "docker";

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
const outsideHome = fs.mkdtempSync(path.join(os.homedir(), "Library", "Caches", "infill-isolation-"));
const outsideTmp = fs.mkdtempSync(path.join(os.tmpdir(), "infill-isolation-"));
const secret = randomBytes(8).toString("hex");
for (const dir of [outsideHome, outsideTmp]) fs.writeFileSync(path.join(dir, "secret.txt"), secret);
const exportDir = fs.mkdtempSync(path.join(os.tmpdir(), "infill-isolation-export-"));

const attacks: { name: string; guard: string; code: string }[] = [
    { name: "network", guard: "can't use the network", code: 'import socket\nsocket.create_connection(("1.1.1.1", 53), timeout=3).close()' },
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
    const pool = new GeometryWorker(log, { sandbox: mode, size: 2, memoryMb: MEMORY_MB });
    await pool.warmUp();
    const start = performance.now() - started;

    const ok = await pool.build("ok", { "model.py": model("pass") }, {}, DEFAULT_PROFILE);
    check("a plain model builds", ok.ok, ok.error);
    const out = await pool.export("ok", { "model.py": model("pass") }, {}, DEFAULT_PROFILE, "3mf", path.join(exportDir, `${mode}.3mf`));
    check("the export comes back over the protocol", fs.statSync(out.path).size === out.bytes && out.bytes > 0, out);

    for (const a of attacks) {
        const guarded = await pool.build("attack", { "model.py": model(a.code) }, {}, DEFAULT_PROFILE);
        check(`${a.name}: the guard refuses`, !guarded.ok && guarded.error?.type === "SandboxError" && guarded.error.message.includes(a.guard), guarded.error);
        const raw = await pool.build("attack", { "model.py": bypass(a.code) }, {}, DEFAULT_PROFILE);
        const said = raw.error?.message ?? "";
        const leaked = said.includes("REACHED") || said.includes(secret);
        if (mode === "off") console.log(`   without a sandbox, past the guard: ${leaked ? "reached" : said.slice(0, 120)}`);
        else if (mode === "docker" && a.name === "start a program")
            // Containers run programs, inside the same limits; the guard says no first.
            console.log(`   in the container, past the guard: ${leaked ? "runs (inside the container's limits)" : said.slice(0, 120)}`);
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
    check("a build past the time limit is stopped", time.includes("longer than 10 s"), time);
    const after = await pool.build("ok", { "model.py": model("pass") }, {}, DEFAULT_PROFILE);
    check("…and the next build works", after.ok, after.error);

    // One project's slow build and another's quick one, at once.
    const slow = model("import time\nt = time.time()\nwhile time.time() - t < 4:\n    pass");
    const t0 = performance.now();
    const slowDone = pool.build("slow", { "model.py": slow }, {}, DEFAULT_PROFILE).then(() => performance.now() - t0);
    await new Promise((r) => setTimeout(r, 100));
    const t1 = performance.now();
    await pool.build("quick", { "model.py": model("pass") }, {}, DEFAULT_PROFILE);
    const quick = performance.now() - t1;
    const slowMs = await slowDone;
    check(`a quick build doesn't wait for another project's slow one (${Math.round(quick)} ms beside ${Math.round(slowMs)} ms)`, quick < 2000 && slowMs > 3900);

    // Times: the hinged box from the smoke test, built and previewed (a slider drag) a few times.
    const files = { "model.py": hinge };
    const median = (xs: number[]) => xs.toSorted((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    const builds: number[] = [];
    for (let i = 0; i < 3; i++) builds.push((await pool.build("times", files, {}, DEFAULT_PROFILE)).durationMs);
    const previews: number[] = [];
    for (let i = 0; i < 5; i++) {
        const t = performance.now();
        await pool.build("times", files, { wall: 2 + i / 10 }, DEFAULT_PROFILE, true);
        previews.push(performance.now() - t);
    }
    results.set(mode, { start, build: median(builds), preview: median(previews) });
    pool.stop();
}

console.log("\nsandbox   start (2 workers)   build (worker)   preview (round trip)");
for (const [mode, t] of results)
    console.log(
        `${mode.padEnd(9)} ${`${Math.round(t.start)} ms`.padStart(17)} ${`${Math.round(t.build)} ms`.padStart(16)} ${`${Math.round(t.preview)} ms`.padStart(20)}`,
    );

for (const dir of [outsideHome, outsideTmp, exportDir]) fs.rmSync(dir, { recursive: true, force: true });
console.log(failures ? `\n${failures} check(s) failed` : "\nAll isolation checks passed.");
process.exit(failures ? 1 : 0);

// Where a geometry worker runs: on this machine (directly, in macOS's sandbox or in a container) or in a hosted sandbox
// (e2b.ts). Agent-written code only runs in the worker, so this is the security boundary; worker/src/infill_worker/guard.py
// only turns what it blocks into clear errors. docs/architecture.md (under Geometry client) lists the options.
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { promisify } from "node:util";
import { config } from "./config.ts";
import { E2BProvider } from "./e2b.ts";
import { WorkerOutput, type SandboxProvider, type UsageMeter, type WorkerEvents, type WorkerHandle } from "./provider.ts";

const run = promisify(execFile);

export type SandboxMode = "off" | "macos" | "docker" | "e2b";

/**
 * `onUsage` hears how long hosted sandboxes ran, which is what they cost, and `ownerOf` says whose a project is, for how
 * many sandboxes a user may have running. A worker on this machine costs nothing by the second, so neither applies to it.
 */
export function createProvider(
    mode: SandboxMode,
    memoryMb: number,
    onUsage?: UsageMeter,
    ownerOf?: (project: string) => Promise<string | null>,
): SandboxProvider {
    const provider = mode === "e2b" ? new E2BProvider(onUsage, ownerOf) : new LocalProvider(mode, memoryMb);
    if (config.hosted && !provider.isolated) {
        throw new Error(`${config.publicUrl} would let anyone run code on this machine with INFILL_SANDBOX=${mode}. Use e2b (or docker).`);
    }
    return provider;
}

/** After this long without a job a local worker stops; the next job starts another. */
const LOCAL_IDLE_MS = 10 * 60_000;

/** A worker process on this machine, in the sandbox `launch` sets up. */
class LocalProvider implements SandboxProvider {
    readonly description: string;
    readonly isolated: boolean;

    constructor(
        private readonly mode: Exclude<SandboxMode, "e2b">,
        private readonly memoryMb: number,
    ) {
        this.description = `sandbox ${mode}, a worker per project`;
        this.isolated = mode !== "off";
    }

    async prepare(): Promise<void> {
        if (this.mode !== "docker") await pythonEnvironment();
    }

    async start(_project: string, events: WorkerEvents): Promise<WorkerHandle> {
        const launched = await launch(this.mode, `infill-worker-${randomBytes(4).toString("hex")}`, this.memoryMb);
        const proc = spawn(launched.command, launched.args, { cwd: config.workerDir, env: launched.env, stdio: ["pipe", "pipe", "pipe"] });
        readline.createInterface({ input: proc.stderr }).on("line", events.stderr);
        proc.stdin.on("error", () => undefined);
        let idleTimer: NodeJS.Timeout | undefined;
        let ended = false;
        let stoppedBecause: string | null = null;
        const stop = () => {
            proc.kill("SIGKILL");
            // A container outlives its CLI; its cleanup removes it.
            if (!launched.watchMemory) launched.cleanup();
        };
        const output = new WorkerOutput(events.line, () => {
            stoppedBecause = "it sent more output than a result can be";
            stop();
        });
        proc.stdout.setEncoding("utf8").on("data", (data: string) => output.push(data));
        const end = (code: number | null, signal: string | null) => {
            if (ended) return;
            ended = true;
            clearTimeout(idleTimer);
            output.close();
            launched.cleanup();
            events.exit(code, stoppedBecause ?? signal);
        };
        proc.on("error", (err) => end(null, err.message));
        // "close", not "exit": the last lines of output have been read by then.
        proc.on("close", end);
        return {
            pid: launched.watchMemory ? proc.pid : undefined,
            ready: false,
            send: async (line) => {
                clearTimeout(idleTimer);
                proc.stdin.write(line);
            },
            idle: () => {
                clearTimeout(idleTimer);
                idleTimer = setTimeout(stop, LOCAL_IDLE_MS).unref();
            },
            stop,
        };
    }

    /** A worker on this machine ends when it's stopped, and leaves nothing behind. */
    async forget(): Promise<void> {}

    close(): void {}
}

export type Launch = {
    command: string;
    args: string[];
    env: NodeJS.ProcessEnv;
    /** Whether this side has to watch the worker's memory (a container enforces its own limit). */
    watchMemory: boolean;
    /** Removes what the launch left behind: the scratch folder, or the container. */
    cleanup: () => void;
};

type Python = { executable: string; real: string; prefix: string; basePrefix: string };
let python: Promise<Python> | null = null;

/** The worker's Python environment, synced once (with the network, outside any sandbox). */
function pythonEnvironment(): Promise<Python> {
    python ??= (async () => {
        await run(config.uv, ["sync", "--project", config.workerDir, "--python", config.python], { cwd: config.workerDir });
        const executable = path.join(config.workerDir, ".venv", "bin", "python");
        const { stdout } = await run(executable, ["-c", "import json, sys; print(json.dumps([sys.prefix, sys.base_prefix]))"]);
        const [prefix, basePrefix] = (JSON.parse(stdout) as string[]).map((p) => fs.realpathSync(p));
        return { executable, real: fs.realpathSync(executable), prefix: prefix!, basePrefix: basePrefix! };
    })();
    python.catch(() => (python = null));
    return python;
}

/** What the worker gets from the environment: no secrets of the server's, only what Python and the presets need. */
function workerEnv(scratch: string): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {
        PATH: "/usr/bin:/bin",
        HOME: os.homedir(),
        LANG: process.env.LANG ?? "en_US.UTF-8",
        TMPDIR: scratch,
        INFILL_SCRATCH: scratch,
        // Caches libraries keep in the home folder (ezdxf's font list) go to scratch, the one place a worker may write.
        XDG_CACHE_HOME: scratch,
        PYTHONPATH: path.join(config.workerDir, "src"),
        PYTHONUNBUFFERED: "1",
        PYTHONDONTWRITEBYTECODE: "1",
        PYTHONNOUSERSITE: "1",
    };
    if (config.bambuProfiles) env.INFILL_BAMBU_PROFILES = config.bambuProfiles;
    return env;
}

async function launch(mode: Exclude<SandboxMode, "e2b">, name: string, memoryMb: number): Promise<Launch> {
    if (mode === "docker") return dockerLaunch(name, memoryMb);
    const py = await pythonEnvironment();
    const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `${name}-`)));
    const cleanup = () => fs.rmSync(scratch, { recursive: true, force: true });
    const env = workerEnv(scratch);
    const worker = [py.executable, "-m", "infill_worker"];
    if (mode === "off") return { command: worker[0]!, args: worker.slice(1), env, watchMemory: true, cleanup };
    const profile = macosProfile(py, scratch);
    return { command: "/usr/bin/sandbox-exec", args: ["-p", profile, ...worker], env, watchMemory: true, cleanup };
}

/**
 * The macOS sandbox profile (sandbox-exec, Seatbelt): no network, no other programs, writes only in scratch, and file
 * contents in the home and temporary folders only where Python, the worker and the Bambu presets live. Metadata (stat)
 * stays readable so paths resolve. The rest of the system (libraries, fonts) is readable, as on any Mac.
 */
function macosProfile(py: Python, scratch: string): string {
    const q = (s: string) => JSON.stringify(s);
    const home = fs.realpathSync(os.homedir());
    const readable = [py.prefix, py.basePrefix, fs.realpathSync(path.join(config.workerDir, "src")), scratch, path.join(home, "Library/Fonts")];
    readable.push(path.join(home, "Library/Application Support/BambuStudio/system"));
    if (config.bambuProfiles) readable.push(path.resolve(config.bambuProfiles));
    const private_ = ["/private/var/folders", "/private/tmp", "/Volumes", home].map((p) => `(subpath ${q(p)})`).join(" ");
    return [
        "(version 1)",
        "(allow default)",
        "(deny network*)",
        "(deny process-fork)",
        // Python itself only (a framework build re-launches itself from inside its install).
        `(deny process-exec (require-not (require-any (literal ${q(py.executable)}) (literal ${q(py.real)}) (subpath ${q(py.basePrefix)}))))`,
        `(deny file-write* (require-not (require-any (subpath ${q(scratch)}) (literal "/dev/null"))))`,
        `(deny file-read-data (require-all (require-any ${private_}) (require-not (require-any ${readable.map((r) => `(subpath ${q(r)})`).join(" ")}))))`,
    ].join("\n");
}

/**
 * A container per worker (the image from worker/Dockerfile, `npm run worker:image`, with Bambu Studio's presets): no
 * network, a read-only file system with a small tmpfs as scratch, memory, CPU and process limits, no capabilities.
 * INFILL_WORKER_RUNTIME=runsc runs it in gVisor.
 */
async function dockerLaunch(name: string, memoryMb: number): Promise<Launch> {
    const { stdout } = await run("docker", ["images", "-q", config.workerImage]).catch(() => ({ stdout: "" }));
    if (!stdout.trim()) throw new Error(`No worker image ${config.workerImage}. Build it with npm run worker:image (needs Docker).`);
    const args = ["run", "-i", "--rm", "--name", name, "--network", "none", "--read-only", "--tmpfs", "/scratch:rw,size=1g,mode=1777"];
    args.push("--memory", `${memoryMb}m`, "--memory-swap", `${memoryMb}m`, "--cpus", String(config.workerCpus), "--pids-limit", "64");
    args.push("--cap-drop", "ALL", "--security-opt", "no-new-privileges", "-e", "TMPDIR=/scratch", "-e", "INFILL_SCRATCH=/scratch");
    if (config.workerRuntime) args.push("--runtime", config.workerRuntime);
    args.push(config.workerImage);
    // The CLI going away doesn't stop the container; removing it does.
    const cleanup = () =>
        spawn("docker", ["rm", "-f", name], { stdio: "ignore" })
            .on("error", () => undefined)
            .unref();
    return { command: "docker", args, env: process.env, watchMemory: false, cleanup };
}

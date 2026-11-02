// How a geometry worker process starts: directly, in macOS's sandbox, or in a container. Agent-written code only runs in
// the worker, so this is the security boundary; worker/src/infill_worker/guard.py only turns what it blocks into clear
// errors. docs/hosting.md (step 3) compares the options.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { config } from "./config.ts";

const run = promisify(execFile);

export type SandboxMode = "off" | "macos" | "docker";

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
    for (const key of ["INFILL_BAMBU_PROFILES", "INFILL_DEBUG_WORKER"]) if (process.env[key]) env[key] = process.env[key];
    return env;
}

export async function launch(mode: SandboxMode, name: string, memoryMb: number): Promise<Launch> {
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
    if (process.env.INFILL_BAMBU_PROFILES) readable.push(path.resolve(process.env.INFILL_BAMBU_PROFILES));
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
 * A container per worker (the image from worker/Dockerfile, `npm run worker:image`): no network, a read-only file
 * system with a small tmpfs as scratch, memory, CPU and process limits, no capabilities. INFILL_WORKER_RUNTIME=runsc
 * runs it in gVisor.
 */
async function dockerLaunch(name: string, memoryMb: number): Promise<Launch> {
    const { stdout } = await run("docker", ["images", "-q", config.workerImage]).catch(() => ({ stdout: "" }));
    if (!stdout.trim()) throw new Error(`No worker image ${config.workerImage}. Build it with npm run worker:image (needs Docker).`);
    const args = ["run", "-i", "--rm", "--name", name, "--network", "none", "--read-only", "--tmpfs", "/scratch:rw,size=1g,mode=1777"];
    args.push("--memory", `${memoryMb}m`, "--memory-swap", `${memoryMb}m`, "--cpus", String(config.workerCpus), "--pids-limit", "64");
    args.push("--cap-drop", "ALL", "--security-opt", "no-new-privileges", "-e", "TMPDIR=/scratch", "-e", "INFILL_SCRATCH=/scratch");
    if (config.workerRuntime) args.push("--runtime", config.workerRuntime);
    if (process.env.INFILL_BAMBU_PROFILES) {
        const presets = path.resolve(process.env.INFILL_BAMBU_PROFILES, "..");
        args.push("-v", `${presets}:/presets:ro`, "-e", `INFILL_BAMBU_PROFILES=/presets/${path.basename(process.env.INFILL_BAMBU_PROFILES)}`);
    }
    args.push(config.workerImage);
    // The CLI going away doesn't stop the container; removing it does.
    const cleanup = () =>
        spawn("docker", ["rm", "-f", name], { stdio: "ignore" })
            .on("error", () => undefined)
            .unref();
    return { command: "docker", args, env: process.env, watchMemory: false, cleanup };
}

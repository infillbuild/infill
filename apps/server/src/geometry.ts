import { execFile, spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import readline from "node:readline";
import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import {
    EntityDescriptorSchema,
    EntityMatchSchema,
    WorkerBuildResultSchema,
    type EntityDescriptor,
    type EntityMatch,
    type EntityRef,
    type PrinterProfile,
    type WorkerBuildResult,
} from "@infill/schemas";
import { config } from "./config.ts";
import { launch, type Launch, type SandboxMode } from "./sandbox.ts";

/** A rewritten param() default: the new file text, and the literal before and after as written in the code. */
export type ParamEdit = { path: string; content: string; old: unknown; new: unknown; oldText: string; newText: string; line: number };

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

/** The file the server wrote, the copies in it (instance or spare names) and which plate, if any (null: the assembly as STEP). */
export type ExportResult = {
    path: string;
    parts: string[];
    bytes: number;
    plate: number | null;
    plates: number;
    /** Set when the 3MF is a Bambu Studio project: the system presets it opens with. */
    slicer_presets?: { printer: string; process: string; filament: string };
};

export class WorkerError extends Error {
    constructor(
        message: string,
        readonly detail?: unknown,
    ) {
        super(message);
    }
}

export type PoolOptions = {
    /** Workers that run at once, each one job at a time. */
    size: number;
    sandbox: SandboxMode;
    memoryMb: number;
};

/**
 * The Python geometry workers. Agent-written code only ever runs in there: this process sends files in and gets
 * results out. A pool, so one project's slow build doesn't hold up another's; each project goes back to the worker that
 * last ran it while that one is free, because a worker keeps its last build for the export, query or describe after it.
 */
export class GeometryWorker {
    private readonly options: PoolOptions;
    private readonly workers: WorkerProcess[];

    constructor(
        private readonly log: FastifyBaseLogger,
        options: Partial<PoolOptions> = {},
    ) {
        this.options = { size: config.workers, sandbox: config.sandbox, memoryMb: config.workerMemoryMb, ...options };
        this.workers = Array.from({ length: Math.max(1, this.options.size) }, (_, i) => new WorkerProcess(i + 1, this.options, log));
    }

    get description(): string {
        return `${this.workers.length} worker${this.workers.length === 1 ? "" : "s"}, sandbox ${this.options.sandbox}`;
    }

    /** Start every worker, so the first builds don't pay for interpreter + OCCT startup. */
    async warmUp(): Promise<void> {
        await Promise.all(this.workers.map((w) => w.start()));
    }

    /** Preview builds (slider drags) skip the slower printability checks. key: the project, for routing. */
    async build(
        key: string,
        files: Record<string, string>,
        overrides: Record<string, unknown>,
        profile: PrinterProfile,
        preview = false,
    ): Promise<WorkerBuildResult> {
        const raw = await this.run(key, "build", { files, overrides, profile, preview }, config.buildTimeoutMs);
        return WorkerBuildResultSchema.parse(raw);
    }

    /** Stable descriptions of picked entities. */
    async describe(
        key: string,
        files: Record<string, string>,
        overrides: Record<string, unknown>,
        profile: PrinterProfile,
        entities: EntityRef[],
    ): Promise<EntityDescriptor[]> {
        const raw = (await this.run(key, "describe", { files, overrides, profile, entities }, config.buildTimeoutMs)) as { entities: unknown };
        return z.array(EntityDescriptorSchema).parse(raw.entities);
    }

    /** Find described entities again in a (newer) build. */
    async match(
        key: string,
        files: Record<string, string>,
        overrides: Record<string, unknown>,
        profile: PrinterProfile,
        descriptors: EntityDescriptor[],
    ): Promise<EntityMatch[]> {
        const raw = (await this.run(key, "match", { files, overrides, profile, descriptors }, config.buildTimeoutMs)) as { matches: unknown };
        return z.array(EntityMatchSchema).parse(raw.matches);
    }

    /** Rewrite the default of param(name, …) in whichever project file declares it. Pure text; nothing is built. */
    setParamDefault(key: string, files: Record<string, string>, name: string, value: unknown): Promise<ParamEdit> {
        return this.run(key, "set_param_default", { files, name, value }, 30_000) as Promise<ParamEdit>;
    }

    /** The worker sends the file back; it is written to outPath here. */
    async export(
        key: string,
        files: Record<string, string>,
        overrides: Record<string, unknown>,
        profile: PrinterProfile,
        format: "3mf" | "stl" | "step",
        outPath: string,
        parts?: string[],
        plate?: number,
    ): Promise<ExportResult> {
        const { data, ...out } = (await this.run(key, "export", { files, overrides, profile, format, parts, plate }, config.buildTimeoutMs)) as Omit<
            ExportResult,
            "path" | "bytes"
        > & { data: string };
        const bytes = Buffer.from(data, "base64");
        fs.writeFileSync(outPath, bytes);
        return { ...out, path: outPath, bytes: bytes.length };
    }

    query(
        key: string,
        files: Record<string, string>,
        overrides: Record<string, unknown>,
        profile: PrinterProfile,
        code: string,
    ): Promise<{ stdout: string; result: string | null; durationMs: number }> {
        return this.run(key, "query", { files, overrides, profile, code }, 60_000) as Promise<{ stdout: string; result: string | null; durationMs: number }>;
    }

    stop(): void {
        for (const w of this.workers) w.stop();
    }

    private run(key: string, method: string, params: unknown, timeoutMs: number): Promise<unknown> {
        return this.pick(key).run(key, method, params, timeoutMs);
    }

    /** The free worker that last ran this project, else any free one, else the busy one with the shortest queue. */
    private pick(key: string): WorkerProcess {
        const warm = this.workers.find((w) => w.key === key);
        if (warm?.idle) return warm;
        const idle = this.workers.find((w) => w.idle && w.key === null) ?? this.workers.find((w) => w.idle);
        if (idle) return idle;
        return warm ?? this.workers.reduce((a, b) => (b.queued < a.queued ? b : a));
    }
}

/** One worker process, in its sandbox. It runs one job at a time; the rest wait in its queue. */
class WorkerProcess {
    /** The project it last ran a job for. */
    key: string | null = null;
    queued = 0;
    private queue: Promise<unknown> = Promise.resolve();
    private proc: ChildProcessWithoutNullStreams | null = null;
    private launched: Launch | null = null;
    private ready: Promise<void> | null = null;
    private pending = new Map<number, Pending>();
    private nextId = 1;
    private stderrTail: string[] = [];
    /** Why this side stopped the worker (its memory), for the jobs that fail with it. */
    private stopReason: string | null = null;

    constructor(
        private readonly index: number,
        private readonly options: PoolOptions,
        private readonly log: FastifyBaseLogger,
    ) {}

    get idle(): boolean {
        return this.queued === 0;
    }

    start(): Promise<void> {
        return this.ensure();
    }

    run(key: string, method: string, params: unknown, timeoutMs: number): Promise<unknown> {
        this.key = key;
        this.queued++;
        const job = () => this.call(method, params, timeoutMs);
        const result = this.queue.then(job, job);
        this.queue = result.catch(() => undefined);
        return result.finally(() => this.queued--);
    }

    stop(): void {
        this.kill();
    }

    private async call(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
        await this.ensure();
        const proc = this.proc!;
        const id = this.nextId++;
        const watch = this.launched?.watchMemory && proc.pid ? setInterval(() => this.checkMemory(proc, id), 250) : undefined;
        try {
            return await new Promise((resolve, reject) => {
                const timer = setTimeout(() => {
                    this.pending.delete(id);
                    reject(
                        new WorkerError(
                            `The build took longer than ${Math.round(timeoutMs / 1000)} s and was stopped. Simplify the model or check for very slow operations.`,
                        ),
                    );
                    this.kill();
                }, timeoutMs);
                this.pending.set(id, { resolve, reject, timer });
                proc.stdin.write(JSON.stringify({ id, method, params }) + "\n");
            });
        } finally {
            clearInterval(watch);
        }
    }

    /** Stops the worker when it holds more memory than allowed while job `id` runs (a container enforces its own limit). */
    private checkMemory(proc: ChildProcessWithoutNullStreams, id: number): void {
        execFile("ps", ["-o", "rss=", "-p", String(proc.pid)], (err, stdout) => {
            // The answer can come after the job: then it's no longer this job's memory.
            if (err || proc !== this.proc || !this.pending.has(id)) return;
            const mb = Number(stdout.trim()) / 1024;
            if (mb <= this.options.memoryMb) return;
            this.stopReason = this.memoryMessage();
            this.kill();
        });
    }

    private memoryMessage(): string {
        return `The model used more than ${this.options.memoryMb} MB of memory and was stopped. Use fewer or simpler shapes.`;
    }

    private ensure(): Promise<void> {
        if (this.ready) return this.ready;
        const ready = (async () => {
            const name = `infill-worker-${this.index}-${randomBytes(3).toString("hex")}`;
            const launched = await launch(this.options.sandbox, name, this.options.memoryMb);
            this.launched = launched;
            await new Promise<void>((resolve, reject) => {
                const proc = spawn(launched.command, launched.args, { cwd: config.workerDir, env: launched.env, stdio: ["pipe", "pipe", "pipe"] });
                this.proc = proc;
                let started = false;

                readline.createInterface({ input: proc.stdout }).on("line", (line) => {
                    let msg: { id: number | null; event?: string; result?: unknown; error?: { message: string; model?: unknown }; peak_mb?: number };
                    try {
                        msg = JSON.parse(line);
                    } catch {
                        this.log.warn(`[worker ${this.index}] non-protocol output: ${line}`);
                        return;
                    }
                    if (msg.event === "ready") {
                        started = true;
                        this.log.debug(`[worker ${this.index}] ready`);
                        resolve();
                        return;
                    }
                    if (msg.id == null) return;
                    const p = this.pending.get(msg.id);
                    if (!p) return;
                    this.pending.delete(msg.id);
                    clearTimeout(p.timer);
                    // Over the limit between two checks: the job fails all the same, and the worker, still holding
                    // that memory, restarts before the next one.
                    if ((msg.peak_mb ?? 0) > this.options.memoryMb) {
                        p.reject(new WorkerError(this.memoryMessage()));
                        this.kill();
                    } else if (msg.error) p.reject(new WorkerError(msg.error.message, msg.error.model ?? msg.error));
                    else p.resolve(msg.result);
                });

                readline.createInterface({ input: proc.stderr }).on("line", (line) => {
                    this.stderrTail.push(line);
                    if (this.stderrTail.length > 50) this.stderrTail.shift();
                    // Startup output shows; later output only with INFILL_DEBUG_WORKER.
                    if (process.env.INFILL_DEBUG_WORKER || !started) this.log.info(`[worker ${this.index}] ${line}`);
                });

                proc.on("error", (err) => {
                    this.ready = null;
                    reject(new WorkerError(`Could not start the geometry worker (${launched.command}): ${err.message}`));
                });

                proc.on("exit", (code, signal) => {
                    const tail = this.stderrTail.slice(-10).join("\n");
                    // A container stopped for its memory limit exits with 137 (SIGKILL inside it).
                    const reason = this.stopReason ?? (code === 137 && !launched.watchMemory ? this.memoryMessage() : null);
                    this.stopReason = null;
                    if (!started) reject(new WorkerError(`Geometry worker exited during startup (code ${code}).\n${tail}`));
                    for (const [, p] of this.pending) {
                        clearTimeout(p.timer);
                        p.reject(
                            new WorkerError(reason ?? `Geometry worker stopped unexpectedly (${signal ?? code}). It restarts on the next request.\n${tail}`),
                        );
                    }
                    this.pending.clear();
                    launched.cleanup();
                    if (this.proc === proc) {
                        this.proc = null;
                        this.ready = null;
                        this.key = null;
                    }
                });
            });
        })();
        this.ready = ready;
        ready.catch(() => {
            if (this.ready === ready) this.ready = null;
        });
        return ready;
    }

    private kill(): void {
        const proc = this.proc;
        this.proc = null;
        this.ready = null;
        this.key = null;
        proc?.kill("SIGKILL");
        // A container outlives its CLI; its cleanup removes it.
        if (proc && this.launched && !this.launched.watchMemory) this.launched.cleanup();
    }
}

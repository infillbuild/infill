import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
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

/** A rewritten param() default: the new file text, and the literal before and after as written in the code. */
export type ParamEdit = { path: string; content: string; old: unknown; new: unknown; oldText: string; newText: string; line: number };

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };

/** What the worker wrote: the copies (instance or spare names) and which plate, if any (null: the assembly as STEP). */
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

/**
 * Manages the Python geometry worker. Agent-written code only ever runs in there:
 * this process sends files in and gets results out.
 */
export class GeometryWorker {
    private proc: ChildProcessWithoutNullStreams | null = null;
    private ready: Promise<void> | null = null;
    private pending = new Map<number, Pending>();
    private nextId = 1;
    private stderrTail: string[] = [];
    private queue: Promise<unknown> = Promise.resolve();

    constructor(private readonly log: FastifyBaseLogger) {}

    /** Start eagerly so the first build doesn't pay for interpreter + OCCT startup. */
    warmUp(): Promise<void> {
        return this.ensure();
    }

    /** Preview builds (slider drags) skip the slower printability checks. */
    build(files: Record<string, string>, overrides: Record<string, unknown>, profile: PrinterProfile, preview = false): Promise<WorkerBuildResult> {
        return this.enqueue(async () => {
            const raw = await this.call("build", { files, overrides, profile, preview }, config.buildTimeoutMs);
            return WorkerBuildResultSchema.parse(raw);
        });
    }

    /** Stable descriptions of picked entities. */
    describe(files: Record<string, string>, overrides: Record<string, unknown>, profile: PrinterProfile, entities: EntityRef[]): Promise<EntityDescriptor[]> {
        return this.enqueue(async () => {
            const raw = (await this.call("describe", { files, overrides, profile, entities }, config.buildTimeoutMs)) as { entities: unknown };
            return z.array(EntityDescriptorSchema).parse(raw.entities);
        });
    }

    /** Find described entities again in a (newer) build. */
    match(files: Record<string, string>, overrides: Record<string, unknown>, profile: PrinterProfile, descriptors: EntityDescriptor[]): Promise<EntityMatch[]> {
        return this.enqueue(async () => {
            const raw = (await this.call("match", { files, overrides, profile, descriptors }, config.buildTimeoutMs)) as { matches: unknown };
            return z.array(EntityMatchSchema).parse(raw.matches);
        });
    }

    /** Rewrite the default of param(name, …) in whichever project file declares it. Pure text; nothing is built. */
    setParamDefault(files: Record<string, string>, name: string, value: unknown): Promise<ParamEdit> {
        return this.enqueue(() => this.call("set_param_default", { files, name, value }, 30_000) as Promise<ParamEdit>);
    }

    export(
        files: Record<string, string>,
        overrides: Record<string, unknown>,
        profile: PrinterProfile,
        format: "3mf" | "stl" | "step",
        outPath: string,
        parts?: string[],
        plate?: number,
    ): Promise<ExportResult> {
        return this.enqueue(
            () => this.call("export", { files, overrides, profile, format, path: outPath, parts, plate }, config.buildTimeoutMs) as Promise<ExportResult>,
        );
    }

    query(
        files: Record<string, string>,
        overrides: Record<string, unknown>,
        profile: PrinterProfile,
        code: string,
    ): Promise<{ stdout: string; result: string | null; durationMs: number }> {
        return this.enqueue(
            () => this.call("query", { files, overrides, profile, code }, 60_000) as Promise<{ stdout: string; result: string | null; durationMs: number }>,
        );
    }

    stop(): void {
        this.proc?.kill();
        this.proc = null;
        this.ready = null;
    }

    private enqueue<T>(fn: () => Promise<T>): Promise<T> {
        const run = this.queue.then(fn, fn);
        this.queue = run.catch(() => undefined);
        return run;
    }

    private async call(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
        await this.ensure();
        const proc = this.proc!;
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(
                    new WorkerError(
                        `The build took longer than ${Math.round(timeoutMs / 1000)} s and was stopped. Simplify the model or check for very slow operations.`,
                    ),
                );
                this.restart();
            }, timeoutMs);
            this.pending.set(id, { resolve, reject, timer });
            proc.stdin.write(JSON.stringify({ id, method, params }) + "\n");
        });
    }

    private ensure(): Promise<void> {
        if (this.ready) return this.ready;
        this.ready = new Promise<void>((resolve, reject) => {
            const env = { ...process.env, PYTHONPATH: path.join(config.workerDir, "src"), PYTHONUNBUFFERED: "1" };
            const proc = spawn(config.uv, ["run", "--project", config.workerDir, "--python", config.python, "python", "-m", "infill_worker"], {
                cwd: config.workerDir,
                env,
                stdio: ["pipe", "pipe", "pipe"],
            });
            this.proc = proc;
            let started = false;

            readline.createInterface({ input: proc.stdout }).on("line", (line) => {
                let msg: { id: number | null; event?: string; result?: unknown; error?: { message: string; model?: unknown } };
                try {
                    msg = JSON.parse(line);
                } catch {
                    this.log.warn(`[worker] non-protocol output: ${line}`);
                    return;
                }
                if (msg.event === "ready") {
                    started = true;
                    this.log.debug("[worker] ready");
                    resolve();
                    return;
                }
                if (msg.id == null) return;
                const p = this.pending.get(msg.id);
                if (!p) return;
                this.pending.delete(msg.id);
                clearTimeout(p.timer);
                if (msg.error) p.reject(new WorkerError(msg.error.message, msg.error.model ?? msg.error));
                else p.resolve(msg.result);
            });

            readline.createInterface({ input: proc.stderr }).on("line", (line) => {
                this.stderrTail.push(line);
                if (this.stderrTail.length > 50) this.stderrTail.shift();
                // Startup output (the first start downloads the Python stack) shows; later output only with INFILL_DEBUG_WORKER.
                if (process.env.INFILL_DEBUG_WORKER || !started) this.log.info(`[worker] ${line}`);
            });

            proc.on("error", (err) => {
                this.ready = null;
                reject(new WorkerError(`Could not start the geometry worker (${config.uv}): ${err.message}. Is uv installed?`));
            });

            proc.on("exit", (code, signal) => {
                const tail = this.stderrTail.slice(-10).join("\n");
                if (!started) reject(new WorkerError(`Geometry worker exited during startup (code ${code}).\n${tail}`));
                for (const [, p] of this.pending) {
                    clearTimeout(p.timer);
                    p.reject(new WorkerError(`Geometry worker stopped unexpectedly (${signal ?? code}). It restarts on the next request.\n${tail}`));
                }
                this.pending.clear();
                if (this.proc === proc) {
                    this.proc = null;
                    this.ready = null;
                }
            });
        });
        return this.ready;
    }

    private restart(): void {
        const proc = this.proc;
        this.proc = null;
        this.ready = null;
        proc?.kill("SIGKILL");
    }
}

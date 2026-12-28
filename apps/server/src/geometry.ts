import { execFile } from "node:child_process";
import type { FastifyBaseLogger } from "fastify";
import { z } from "zod";
import {
    RequirementSchema,
    EntityDescriptorSchema,
    EntityMatchSchema,
    PrintEstimateSchema,
    WorkerBuildResultSchema,
    type EntityDescriptor,
    type EntityMatch,
    type EntityRef,
    type MeshPayload,
    type PrintEstimate,
    type PrinterProfile,
    type WorkerBuildResult,
} from "@infill/schemas";
import { config } from "./config.ts";
import { WorkerLost, type SandboxProvider, type UsageMeter, type WorkerHandle } from "./provider.ts";
import { createProvider, type SandboxMode } from "./sandbox.ts";

/** A rewritten param() default: the new file text, and the literal before and after as written in the code. */
export type ParamEdit = { path: string; content: string; old: unknown; new: unknown; oldText: string; newText: string; line: number };

// A check job shares the preceding build's deadline, including time in the worker queue.
type Budget = number | { deadline: number };
const expired = () => new WorkerError("The build used all the time available for checks.");

/** What a build was doing when its time ran out, by the stage the worker last named, and what makes that faster. */
const STAGES = new Map([
    ["model", { doing: "running model.py", advice: "Simplify the model or check for very slow operations." }],
    ["parts", { doing: "meshing and checking the parts", advice: "Parts with fewer faces are faster to check." }],
    ["assembly", { doing: "checking how the parts fit together", advice: "Fewer instances and joints, or parts with fewer faces, are faster to check." }],
]);
type Stage = { name: string; at: number };

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout; stages: Stage[] };

/** How much of one stderr line is kept: a script can write as long a line as it likes. */
const MAX_STDERR_LINE_CHARS = 2000;

/** The exported file, the copies in it (instance or spare names) and which plate, if any (null: the assembly as STEP). */
export type ExportResult = {
    data: Buffer;
    parts: string[];
    bytes: number;
    plate: number | null;
    plates: number;
    /** Set when the 3MF is a Bambu Studio project: the system presets it opens with. */
    slicer_presets?: { printer: string; process: string; filament: string; changed: Record<string, string> };
};

export class WorkerError extends Error {
    constructor(
        message: string,
        readonly detail?: unknown,
    ) {
        super(message);
    }
}

export type WorkerOptions = {
    sandbox: SandboxMode;
    memoryMb: number;
    /**
     * Told what a project's worker was used for and for how long: a job by its method ("build", "preview" for a build
     * without checks, "export", …) once it ends, however it ends, and "sandbox" for the time a hosted sandbox ran.
     */
    onUsage?: UsageMeter;
    /** Who owns a project, for what a provider allows each user at a time (config.limits.sandboxes); null when nothing limits them. */
    ownerOf?: (project: string) => Promise<string | null>;
};

/**
 * The Python geometry workers, one per project. Agent-written code only ever runs in there: this process sends files in
 * and gets results out. A worker can hold on to whatever a script left in it, so it only ever serves one project: no
 * other project, and so no other user, sees it. It keeps its last build for the export, query or describe after it.
 */
export class GeometryWorker {
    private readonly options: WorkerOptions;
    private readonly provider: SandboxProvider;
    private readonly workers = new Map<string, WorkerProcess>();

    constructor(
        private readonly log: FastifyBaseLogger,
        options: Partial<WorkerOptions> = {},
    ) {
        this.options = { sandbox: config.sandbox, memoryMb: config.workerMemoryMb, ...options };
        this.provider = createProvider(this.options.sandbox, this.options.memoryMb, this.options.onUsage, this.options.ownerOf);
    }

    get description(): string {
        return this.provider.description;
    }

    /** Checks workers can start, so a problem shows when the server starts and not in someone's first build. */
    warmUp(): Promise<void> {
        return this.provider.prepare();
    }

    /**
     * key: the project, for routing.
     * preview: skip the slower printability checks (slider drags).
     * rebuilds: the digest of the saved version this builds again ("" if it has none), which decides how faces are numbered.
     * last: the digest of the version before, which comes back when the geometry is still the same.
     */
    async build(
        key: string,
        files: Record<string, string>,
        overrides: Record<string, unknown>,
        profile: PrinterProfile,
        { preview = false, rebuilds, last }: { preview?: boolean; rebuilds?: string; last?: string } = {},
    ): Promise<WorkerBuildResult> {
        const raw = await this.run(key, "build", { files, overrides, profile, preview, rebuilds, last }, config.buildTimeoutMs);
        return WorkerBuildResultSchema.parse(raw);
    }

    async checks(key: string, files: Record<string, string>, profile: PrinterProfile, geometryDigest: string, deadline: number) {
        const raw = await this.run(key, "checks", { files, profile, geometryDigest }, { deadline });
        return z.array(RequirementSchema).max(200).parse(raw);
    }

    /** Stable descriptions of picked entities. */
    async describe(
        key: string,
        files: Record<string, string>,
        overrides: Record<string, unknown>,
        profile: PrinterProfile,
        entities: EntityRef[],
        geometryDigest?: string,
    ): Promise<EntityDescriptor[]> {
        const raw = (await this.run(key, "describe", { files, overrides, profile, entities, geometryDigest }, config.buildTimeoutMs)) as { entities: unknown };
        return z.array(EntityDescriptorSchema).parse(raw.entities);
    }

    /** Find described entities again in a (newer) build. */
    async match(
        key: string,
        files: Record<string, string>,
        overrides: Record<string, unknown>,
        profile: PrinterProfile,
        descriptors: EntityDescriptor[],
        geometryDigest?: string,
    ): Promise<EntityMatch[]> {
        const raw = (await this.run(key, "match", { files, overrides, profile, descriptors, geometryDigest }, config.buildTimeoutMs)) as { matches: unknown };
        return z.array(EntityMatchSchema).parse(raw.matches);
    }

    /** Rewrite the default of param(name, …) in whichever project file declares it. Pure text; nothing is built. */
    setParamDefault(key: string, files: Record<string, string>, name: string, value: unknown): Promise<ParamEdit> {
        return this.run(key, "set_param_default", { files, name, value }, 30_000) as Promise<ParamEdit>;
    }

    /** The worker sends the file back (base64). */
    async export(
        key: string,
        files: Record<string, string>,
        overrides: Record<string, unknown>,
        profile: PrinterProfile,
        format: "3mf" | "stl" | "step",
        parts?: string[],
        plate?: number,
        geometryDigest?: string,
        savedPlates?: MeshPayload["plates"],
    ): Promise<ExportResult> {
        const { data, ...out } = (await this.run(
            key,
            "export",
            { files, overrides, profile, format, parts, plate, geometryDigest, savedPlates },
            config.buildTimeoutMs,
        )) as Omit<ExportResult, "data" | "bytes"> & { data: string };
        const bytes = Buffer.from(data, "base64");
        return { ...out, data: bytes, bytes: bytes.length };
    }

    /**
     * What a plate takes to print, sliced as `print` says. The version's own profile builds the parts. Null when it gave way
     * to another job (WorkerProcess.giveWay): ask again.
     */
    async estimate(
        key: string,
        files: Record<string, string>,
        overrides: Record<string, unknown>,
        profile: PrinterProfile,
        print: PrinterProfile,
        plate: number,
        geometryDigest?: string,
        savedPlates?: MeshPayload["plates"],
    ): Promise<PrintEstimate | null> {
        const params = { files, overrides, profile, printProfile: print, plate, geometryDigest, savedPlates };
        // The slicer stops by itself after 90 s (slicer.py); the parts may have to be built again first.
        const raw = await this.run(key, "estimate", params, config.buildTimeoutMs + 100_000);
        return (raw as { none?: string }).none === "interrupted" ? null : PrintEstimateSchema.parse(raw);
    }

    query(
        key: string,
        files: Record<string, string>,
        overrides: Record<string, unknown>,
        profile: PrinterProfile,
        code: string,
        geometryDigest?: string,
    ): Promise<{ stdout: string; result: string | null; durationMs: number }> {
        return this.run(key, "query", { files, overrides, profile, code, geometryDigest }, config.buildTimeoutMs + 60_000) as Promise<{
            stdout: string;
            result: string | null;
            durationMs: number;
        }>;
    }

    stop(): void {
        for (const w of this.workers.values()) w.stop();
        this.workers.clear();
        this.provider.close();
    }

    /** The project is gone: so is its worker, and whatever its scripts left there. */
    discard(key: string): void {
        this.workers.get(key)?.stop();
        this.workers.delete(key);
        this.provider.forget(key).catch((err: unknown) => this.log.warn(`[worker ${key}] couldn't remove its sandbox: ${errorText(err)}`));
    }

    private run(key: string, method: string, params: unknown, budget: Budget): Promise<unknown> {
        let worker = this.workers.get(key);
        if (!worker) {
            worker = new WorkerProcess(key, this.provider, this.options, this.log);
            this.workers.set(key, worker);
        }
        return worker.run(method, params, budget);
    }
}

/** One project's worker. It runs one job at a time; the rest wait in its queue, and an estimate makes way for any of them. */
class WorkerProcess {
    private queue: Promise<unknown> = Promise.resolve();
    private handle: WorkerHandle | null = null;
    private ready: Promise<void> | null = null;
    private pending = new Map<number, Pending>();
    private nextId = 1;
    private stderrTail: string[] = [];
    /** Why this side stopped the worker (its memory), for the jobs that fail with it. */
    private stopReason: string | null = null;
    /** Ending this worker on purpose to give its job to a new one: the job isn't over. */
    private replacing = false;
    /** Its project is gone, or the server is stopping: jobs still queued don't start another worker. */
    private stopped = false;
    /** Jobs in the queue that aren't estimates. */
    private waiting = 0;
    /** The estimate it's working on, by the job's id. */
    private estimating: number | null = null;

    constructor(
        private readonly project: string,
        private readonly provider: SandboxProvider,
        private readonly options: WorkerOptions,
        private readonly log: FastifyBaseLogger,
    ) {}

    run(method: string, params: unknown, budget: Budget): Promise<unknown> {
        const estimate = method === "estimate";
        const job = () => {
            if (!estimate) this.waiting--;
            else if (this.waiting) return Promise.resolve({ none: "interrupted" });
            return this.call(method, params, budget);
        };
        if (!estimate) {
            this.waiting++;
            this.giveWay();
        }
        const result = this.queue.then(job, job);
        this.queue = result.then(
            () => undefined,
            () => undefined,
        );
        if (typeof budget === "number") return result;
        // Never kill a different job just because this one expired in the queue.
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(expired()), budget.deadline - performance.now());
            result.finally(() => clearTimeout(timer)).then(resolve, reject);
        });
    }

    /** Stops the estimate that's running, so the job that just came in doesn't wait for it. The worker answers "interrupted". */
    private giveWay(): void {
        if (this.estimating === null || !this.pending.has(this.estimating)) return;
        this.handle?.send(JSON.stringify({ cancel: this.estimating }) + "\n").catch(() => undefined);
        this.estimating = null;
    }

    stop(): void {
        this.stopped = true;
        this.kill();
    }

    private async call(method: string, params: unknown, budget: Budget): Promise<unknown> {
        if (this.stopped) throw new WorkerError("The project's worker has stopped.");
        if (typeof budget !== "number" && budget.deadline <= performance.now()) throw expired();
        await this.ensure();
        const timeoutMs = typeof budget === "number" ? budget : budget.deadline - performance.now();
        if (timeoutMs <= 0) throw expired();
        let handle = this.handle!;
        const id = this.nextId++;
        const line = JSON.stringify({ id, method, params }) + "\n";
        const stages: Stage[] = [];
        const result = new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new WorkerError(timeoutMessage(method, timeoutMs, stages)));
                this.kill();
            }, timeoutMs);
            this.pending.set(id, { resolve, reject, timer, stages });
        });
        // It can fail while the line is still on its way; that's handled below, where it's awaited.
        result.catch(() => undefined);
        const watch = handle.pid ? setInterval(() => this.checkMemory(handle, handle.pid!, id), 250) : undefined;
        const startedAt = performance.now();
        try {
            try {
                await handle.send(line);
            } catch (err) {
                // Gone before it got the job (say a hosted sandbox that couldn't keep its memory): nothing ran, so a new
                // worker can have it.
                if (!(err instanceof WorkerLost)) throw err;
                this.log.info(`[worker ${this.project}] ${err.message}`);
                this.replace(handle);
                await this.ensure();
                handle = this.handle!;
                await handle.send(line);
            }
            if (method === "estimate") {
                this.estimating = id;
                if (this.waiting) this.giveWay();
            }
            return await result;
        } catch (err) {
            const p = this.pending.get(id);
            if (p) {
                this.pending.delete(id);
                clearTimeout(p.timer);
            }
            throw err instanceof WorkerError ? err : new WorkerError(`Could not reach the geometry worker: ${errorText(err)}`);
        } finally {
            clearInterval(watch);
            if (this.estimating === id) this.estimating = null;
            const preview = method === "build" && (params as { preview?: boolean }).preview;
            this.options.onUsage?.(this.project, preview ? "preview" : method, performance.now() - startedAt);
            if (this.handle === handle) handle.idle();
        }
    }

    /** Stops the worker when it holds more memory than allowed while job `id` runs (a container enforces its own limit). */
    private checkMemory(handle: WorkerHandle, pid: number, id: number): void {
        execFile("ps", ["-o", "rss=", "-p", String(pid)], (err, stdout) => {
            // The answer can come after the job: then it's no longer this job's memory.
            if (err || handle !== this.handle || !this.pending.has(id)) return;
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
        const ready = new Promise<void>((resolve, reject) => {
            let started = false;
            let handle: WorkerHandle | null = null;
            const begin = () => {
                started = true;
                resolve();
            };
            this.provider
                .start(this.project, {
                    line: (line) => this.onLine(line, begin),
                    stderr: (whole) => {
                        const line = whole.slice(0, MAX_STDERR_LINE_CHARS);
                        this.stderrTail.push(line);
                        if (this.stderrTail.length > 50) this.stderrTail.shift();
                        // Startup output shows; later output only with INFILL_DEBUG_WORKER.
                        if (config.debugWorker || !started) this.log.info(`[worker ${this.project}] ${line}`);
                    },
                    exit: (code, signal) => {
                        if (this.handle === handle) {
                            this.handle = null;
                            this.ready = null;
                        }
                        if (!started)
                            reject(
                                new WorkerError(
                                    `Geometry worker exited during startup (${signal ?? `code ${code}`}).\n${this.stderrTail.slice(-10).join("\n")}`,
                                ),
                            );
                        if (this.replacing) return;
                        const tail = this.stderrTail.slice(-10).join("\n");
                        // A container stopped for its memory limit exits with 137 (SIGKILL inside it).
                        const reason = this.stopReason ?? (code === 137 && !handle?.pid ? this.memoryMessage() : null);
                        this.stopReason = null;
                        for (const [, p] of this.pending) {
                            clearTimeout(p.timer);
                            p.reject(
                                new WorkerError(
                                    reason ?? `Geometry worker stopped unexpectedly (${signal ?? code}). It restarts on the next request.\n${tail}`,
                                ),
                            );
                        }
                        this.pending.clear();
                    },
                })
                .then(
                    (started_) => {
                        // Stopped while it started: `exit` follows, and ends the wait.
                        if (this.stopped) {
                            started_.stop();
                            return;
                        }
                        handle = started_;
                        this.handle = started_;
                        if (started_.ready) begin();
                    },
                    (err: unknown) => reject(new WorkerError(`Could not start the geometry worker: ${errorText(err)}`)),
                );
        });
        this.ready = ready;
        ready.catch(() => {
            if (this.ready === ready) this.ready = null;
        });
        return ready;
    }

    private onLine(line: string, begin: () => void): void {
        let msg: { id: number | null; event?: string; stage?: string; result?: unknown; error?: { message: string; model?: unknown }; peak_mb?: number };
        try {
            msg = JSON.parse(line);
        } catch {
            this.log.warn(`[worker ${this.project}] non-protocol output: ${line.slice(0, 200)}`);
            return;
        }
        if (msg.event === "ready") {
            this.log.debug(`[worker ${this.project}] ready`);
            begin();
            return;
        }
        if (msg.id == null) return;
        const p = this.pending.get(msg.id);
        if (!p) return;
        if (msg.event === "stage") {
            // Once each: a script can write to this stream too, as often as it likes.
            if (msg.stage && STAGES.has(msg.stage) && !p.stages.some((s) => s.name === msg.stage)) p.stages.push({ name: msg.stage, at: performance.now() });
            return;
        }
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        // Over the limit between two checks: the job fails all the same, and the worker, still holding
        // that memory, restarts before the next one.
        if ((msg.peak_mb ?? 0) > this.options.memoryMb) {
            p.reject(new WorkerError(this.memoryMessage()));
            this.kill();
        } else if (msg.error) p.reject(new WorkerError(msg.error.message, msg.error.model ?? msg.error));
        else p.resolve(msg.result);
    }

    /** Ends a worker that is already lost, with the job waiting for its result still waiting. */
    private replace(handle: WorkerHandle): void {
        if (this.handle === handle) {
            this.handle = null;
            this.ready = null;
        }
        this.replacing = true;
        handle.stop();
        this.replacing = false;
    }

    private kill(): void {
        const handle = this.handle;
        this.handle = null;
        this.ready = null;
        handle?.stop();
    }
}

function timeoutMessage(method: string, timeoutMs: number, stages: Stage[]): string {
    const what = method === "query" ? "query" : method === "checks" ? "check run" : method === "estimate" ? "estimate" : "build";
    const took = `The ${what} took longer than ${Math.round(timeoutMs / 1000)} s and was stopped`;
    const last = stages.at(-1);
    const stage = last && STAGES.get(last.name);
    if (!stage) return `${took}. Simplify the model or check for very slow operations.`;
    // The script isn't what's slow: say so, or the agent looks for the problem there.
    const model = stages.length > 1 ? ` model.py itself took ${((stages[1]!.at - stages[0]!.at) / 1000).toFixed(1)} s.` : "";
    return `${took} while ${stage.doing}.${model} ${stage.advice}`;
}

function errorText(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

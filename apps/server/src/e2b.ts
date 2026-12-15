// Geometry workers in E2B's sandboxes: a VM per project, with the internet blocked. A template holds the worker already
// running with its imports done (npm run sandbox:template), so a new sandbox starts warm. The sandbox holds nothing the
// server doesn't have, so it can go away at any time; all that costs is one rebuild.
//
// The server can't see an agent waiting for its user (MCP is stateless), so going idle stands in for that: after
// config.sandboxIdleMs without a job the sandbox pauses, keeping its memory, and the next job resumes it in a fraction of
// a second. Paused sandboxes cost no compute, and don't count against the plan's concurrency.
import type { CommandHandle, Sandbox } from "e2b";
import { config } from "./config.ts";
import { WorkerLost, WorkerOutput, type SandboxProvider, type UsageMeter, type WorkerEvents, type WorkerHandle } from "./provider.ts";

/** E2B pauses a sandbox itself after this long without a word from here, so a server that crashes leaves none running. */
const unattendedMs = () => config.buildTimeoutMs + 60_000;
/** How often an active sandbox gets told to keep going (a full `unattendedMs` ahead, so jobs of any length fit). */
const KEEP_RUNNING_EVERY_MS = 30_000;
/** A paused sandbox older than this is removed. E2B keeps them forever, and there's nothing in it worth keeping. */
const PAUSED_FOR_MS = 7 * 24 * 60 * 60_000;
const CLEAN_UP_EVERY_MS = 60 * 60_000;
/** How long a job waits for room among the running sandboxes before it gives up. */
const BUSY_WAIT_MS = 30_000;
/** Marks this server's sandboxes, since a team's sandboxes all sit together at E2B. */
const metadata = () => ({ app: "infill", server: new URL(config.publicUrl).hostname });

const sdk = () => import("e2b");

export class E2BProvider implements SandboxProvider {
    readonly description = `E2B sandboxes from template ${config.e2bTemplate}, one per project`;
    readonly isolated = true;
    private readonly running = new RunningSandboxes(config.maxSandboxes);
    private cleanUpTimer: NodeJS.Timeout | undefined;

    /** `onUsage` hears how long each project's sandbox ran ("sandbox"): E2B bills a running sandbox by the second, a paused one not at all. */
    constructor(private readonly onUsage?: UsageMeter) {}

    async prepare(): Promise<void> {
        this.cleanUpTimer = setInterval(() => void this.cleanUp().catch(() => undefined), CLEAN_UP_EVERY_MS).unref();
        if (!process.env.E2B_API_KEY) throw new Error("INFILL_SANDBOX=e2b needs E2B_API_KEY.");
        const { Template } = await sdk();
        if (!(await Template.exists(config.e2bTemplate))) throw new Error(`No E2B template ${config.e2bTemplate}. Build it with npm run sandbox:template.`);
        void this.cleanUp().catch(() => undefined);
    }

    async start(project: string, events: WorkerEvents): Promise<WorkerHandle> {
        const { Sandbox } = await sdk();
        await this.running.take();
        let sandbox: Sandbox;
        try {
            sandbox = await Sandbox.create(config.e2bTemplate, {
                allowInternetAccess: false,
                // The server reaches it through E2B's command API, so nothing needs a sandbox's public addresses.
                network: { allowPublicTraffic: false },
                timeoutMs: unattendedMs(),
                lifecycle: { onTimeout: "pause", autoResume: false },
                metadata: { ...metadata(), project },
            });
        } catch (err) {
            this.running.give();
            throw err;
        }
        const worker = new E2BWorker(sandbox, events, this.running, (ms) => this.onUsage?.(project, "sandbox", ms));
        try {
            await worker.attach();
        } catch (err) {
            this.running.give();
            await sandbox.kill().catch(() => undefined);
            throw err;
        }
        return worker;
    }

    async forget(project: string): Promise<void> {
        await this.killAll({ state: ["running", "paused"], metadata: { ...metadata(), project } });
    }

    close(): void {
        clearInterval(this.cleanUpTimer);
    }

    private async cleanUp(): Promise<void> {
        await this.killAll({ state: ["paused"], metadata: metadata() }, (startedAt) => Date.now() - startedAt.getTime() > PAUSED_FOR_MS);
    }

    private async killAll(
        query: { state: ("running" | "paused")[]; metadata: Record<string, string> },
        when: (startedAt: Date) => boolean = () => true,
    ): Promise<void> {
        const { Sandbox } = await sdk();
        const list = Sandbox.list({ query });
        while (list.hasNext) {
            for (const info of await list.nextItems()) {
                if (when(info.startedAt)) await Sandbox.kill(info.sandboxId);
            }
        }
    }
}

/**
 * Room among the running sandboxes (config.maxSandboxes, under the plan's limit), so that one busy project or user can't
 * make E2B refuse everyone else's. A sandbox with no job gives its place up early to one that needs it; a job that finds
 * none waits a while.
 */
class RunningSandboxes {
    private used = 0;
    private waiting: (() => void)[] = [];
    /** Running with no job, longest first. */
    private readonly idle = new Set<E2BWorker>();

    constructor(private readonly max: number) {}

    async take(): Promise<void> {
        if (this.used < this.max) {
            this.used++;
            return;
        }
        await new Promise<void>((resolve, reject) => {
            const wake = () => {
                clearTimeout(timer);
                resolve();
            };
            const timer = setTimeout(() => {
                this.waiting = this.waiting.filter((w) => w !== wake);
                reject(new Error("Infill is very busy right now. Try again in a minute."));
            }, BUSY_WAIT_MS);
            this.waiting.push(wake);
            const [longest] = this.idle;
            longest?.pause();
        });
    }

    /** A place is free: the first job waiting has it. */
    give(): void {
        const next = this.waiting.shift();
        if (next) next();
        else this.used--;
    }

    /** Says whether a job is waiting for its place right now. */
    markIdle(worker: E2BWorker): boolean {
        this.idle.add(worker);
        return this.waiting.length > 0;
    }

    markBusy(worker: E2BWorker): void {
        this.idle.delete(worker);
    }
}

class E2BWorker implements WorkerHandle {
    readonly ready = true;
    private command: CommandHandle | null = null;
    private input: ReturnType<Sandbox["commands"]["streamInput"]> | null = null;
    private output: WorkerOutput | null = null;
    /** Bumped whenever the stream is let go of on purpose, so its end isn't taken for the worker's. */
    private attachment = 0;
    private idleTimer: NodeJS.Timeout | undefined;
    private lastKeepRunning = Date.now();
    private pausing: Promise<void> | null = null;
    private paused = false;
    private ended = false;
    /** Between send and idle: a job is running, or about to. */
    private working = false;
    /** Counted among the running sandboxes. */
    private hasPlace = true;
    /** When it started running, or resumed: null while it's paused, and once it has ended. */
    private runningSince: number | null = performance.now();

    constructor(
        private sandbox: Sandbox,
        private readonly events: WorkerEvents,
        private readonly running: RunningSandboxes,
        private readonly onRan: (ms: number) => void,
    ) {}

    /** Finds the worker in the sandbox and takes hold of its stdin and stdout. */
    async attach(): Promise<void> {
        const worker = (await this.sandbox.commands.list()).find((p) => [p.cmd, ...p.args].join(" ").includes("infill_worker"));
        if (!worker) throw new WorkerLost("The sandbox has no running worker.");
        const attachment = ++this.attachment;
        this.output?.close();
        const output = new WorkerOutput(this.events.line, () => this.stop("it sent more output than a result can be"));
        this.output = output;
        this.command = await this.sandbox.commands.connect(worker.pid, {
            timeoutMs: 0,
            onStdout: (data) => output.push(data),
            onStderr: (data) => {
                for (const line of data.split("\n")) if (line) this.events.stderr(line);
            },
        });
        this.input = this.sandbox.commands.streamInput(worker.pid, { timeoutMs: 0 });
        this.command.wait().then(
            () => this.onWorkerEnded(attachment, 0),
            (err: { exitCode?: number }) => this.onWorkerEnded(attachment, err.exitCode ?? null),
        );
    }

    async send(line: string): Promise<void> {
        this.working = true;
        this.running.markBusy(this);
        clearTimeout(this.idleTimer);
        await this.pausing;
        if (this.paused) await this.resume();
        if (Date.now() - this.lastKeepRunning > KEEP_RUNNING_EVERY_MS) {
            this.lastKeepRunning = Date.now();
            void this.sandbox.setTimeout(unattendedMs()).catch(() => undefined);
        }
        try {
            await this.input!.send(line);
        } catch (err) {
            throw new WorkerLost(`The sandbox stream broke: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    idle(): void {
        this.working = false;
        clearTimeout(this.idleTimer);
        if (this.ended || this.paused) return;
        if (this.running.markIdle(this)) this.pause();
        else this.waitToPause();
    }

    stop(reason = "stopped"): void {
        clearTimeout(this.idleTimer);
        this.attachment++;
        void this.sandbox.kill().catch(() => undefined);
        this.end(null, reason);
    }

    /** Pauses it, unless it's already on its way. Only for a sandbox with no job. */
    pause(): void {
        if (this.pausing || this.paused || this.ended) return;
        clearTimeout(this.idleTimer);
        this.running.markBusy(this);
        const attachment = this.attachment;
        // The stream ends with the pause; that isn't the worker ending. If E2B refuses (it can be busy), the worker is still
        // attached and keeps running until the next idle, or until E2B pauses it itself.
        this.attachment++;
        this.pausing = this.sandbox
            .pause()
            .then(() => {
                this.paused = true;
                this.command = null;
                this.input = null;
                this.ran();
                this.givePlace();
            })
            .catch(() => {
                this.attachment = attachment;
                // A job can have come in while it tried: that job's sandbox has to keep running.
                if (this.working || this.ended) return;
                this.running.markIdle(this);
                this.waitToPause();
            })
            .finally(() => {
                this.pausing = null;
            });
    }

    private waitToPause(): void {
        this.idleTimer = setTimeout(() => this.pause(), config.sandboxIdleMs).unref();
    }

    private async resume(): Promise<void> {
        const { Sandbox } = await sdk();
        await this.running.take();
        this.hasPlace = true;
        // Stopped while it waited for its place.
        if (this.ended) {
            this.givePlace();
            throw new WorkerLost("The sandbox was stopped.");
        }
        try {
            this.sandbox = await Sandbox.connect(this.sandbox.sandboxId, { timeoutMs: unattendedMs() });
            this.lastKeepRunning = Date.now();
            this.paused = false;
            this.runningSince = performance.now();
            await this.attach();
        } catch (err) {
            // Removed since, or E2B could only keep its disk (it does when pausing fails for long), so the worker is gone.
            throw new WorkerLost(`The paused sandbox can't be used: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    private onWorkerEnded(attachment: number, code: number | null): void {
        if (attachment !== this.attachment) return;
        void this.sandbox.kill().catch(() => undefined);
        // E2B reports a process killed by a signal as -1, which here means the kernel, out of memory.
        this.end(code === -1 ? 137 : code, null);
    }

    private end(code: number | null, signal: string | null): void {
        if (this.ended) return;
        this.ended = true;
        clearTimeout(this.idleTimer);
        this.output?.close();
        this.running.markBusy(this);
        this.ran();
        this.givePlace();
        this.events.exit(code, signal);
    }

    /** It stopped running (paused or ended): reports for how long it ran. */
    private ran(): void {
        if (this.runningSince === null) return;
        this.onRan(performance.now() - this.runningSince);
        this.runningSince = null;
    }

    private givePlace(): void {
        if (!this.hasPlace) return;
        this.hasPlace = false;
        this.running.give();
    }
}

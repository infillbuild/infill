// Geometry workers in E2B's sandboxes: a VM per project, with the internet blocked. A template holds the worker already
// running with its imports done (npm run sandbox:template), so a new sandbox starts warm. The sandbox holds nothing the
// server doesn't have, so it can go away at any time; all that costs is one rebuild.
//
// The server can't see an agent waiting for its user (MCP is stateless), so going idle stands in for that: after
// config.sandboxIdleMs without a job the sandbox pauses, keeping its memory, and the next job resumes it in a fraction of
// a second. Paused sandboxes cost no compute, and don't count against the plan's concurrency.
import type { CommandHandle, Sandbox } from "e2b";
import { config } from "./config.ts";
import { WorkerLost, type SandboxProvider, type WorkerEvents, type WorkerHandle } from "./provider.ts";

/** E2B pauses a sandbox itself after this long without a word from here, so a server that crashes leaves none running. */
const unattendedMs = () => config.buildTimeoutMs + 60_000;
/** How often an active sandbox gets told to keep going (a full `unattendedMs` ahead, so jobs of any length fit). */
const KEEP_RUNNING_EVERY_MS = 30_000;
/** A paused sandbox older than this is removed. E2B keeps them forever, and there's nothing in it worth keeping. */
const PAUSED_FOR_MS = 7 * 24 * 60 * 60_000;
const CLEAN_UP_EVERY_MS = 60 * 60_000;
/** Marks this server's sandboxes, since a team's sandboxes all sit together at E2B. */
const metadata = () => ({ app: "infill", server: new URL(config.publicUrl).hostname });

const sdk = () => import("e2b");

export class E2BProvider implements SandboxProvider {
    readonly description = `E2B sandboxes from template ${config.e2bTemplate}, one per project`;
    readonly isolated = true;
    private cleanUpTimer: NodeJS.Timeout | undefined;

    async prepare(): Promise<void> {
        if (!process.env.E2B_API_KEY) throw new Error("INFILL_SANDBOX=e2b needs E2B_API_KEY.");
        const { Template } = await sdk();
        if (!(await Template.exists(config.e2bTemplate))) throw new Error(`No E2B template ${config.e2bTemplate}. Build it with npm run sandbox:template.`);
        this.cleanUpTimer = setInterval(() => void this.cleanUp().catch(() => undefined), CLEAN_UP_EVERY_MS).unref();
        void this.cleanUp().catch(() => undefined);
    }

    async start(project: string, events: WorkerEvents): Promise<WorkerHandle> {
        const { Sandbox } = await sdk();
        const sandbox = await Sandbox.create(config.e2bTemplate, {
            allowInternetAccess: false,
            timeoutMs: unattendedMs(),
            lifecycle: { onTimeout: "pause", autoResume: false },
            metadata: { ...metadata(), project },
        });
        const worker = new E2BWorker(sandbox, events);
        try {
            await worker.attach();
        } catch (err) {
            await sandbox.kill().catch(() => undefined);
            throw err;
        }
        return worker;
    }

    close(): void {
        clearInterval(this.cleanUpTimer);
    }

    private async cleanUp(): Promise<void> {
        const { Sandbox } = await sdk();
        const list = Sandbox.list({ query: { state: ["paused"], metadata: metadata() } });
        while (list.hasNext) {
            for (const info of await list.nextItems()) {
                if (Date.now() - info.startedAt.getTime() > PAUSED_FOR_MS) await Sandbox.kill(info.sandboxId);
            }
        }
    }
}

class E2BWorker implements WorkerHandle {
    readonly ready = true;
    private command: CommandHandle | null = null;
    private input: ReturnType<Sandbox["commands"]["streamInput"]> | null = null;
    private stdout = "";
    /** Bumped whenever the stream is let go of on purpose, so its end isn't taken for the worker's. */
    private attachment = 0;
    private idleTimer: NodeJS.Timeout | undefined;
    private lastKeepRunning = Date.now();
    private pausing: Promise<void> | null = null;
    private paused = false;
    private ended = false;

    constructor(
        private sandbox: Sandbox,
        private readonly events: WorkerEvents,
    ) {}

    /** Finds the worker in the sandbox and takes hold of its stdin and stdout. */
    async attach(): Promise<void> {
        const worker = (await this.sandbox.commands.list()).find((p) => [p.cmd, ...p.args].join(" ").includes("infill_worker"));
        if (!worker) throw new WorkerLost("The sandbox has no running worker.");
        const attachment = ++this.attachment;
        this.stdout = "";
        this.command = await this.sandbox.commands.connect(worker.pid, {
            timeoutMs: 0,
            onStdout: (data) => this.onStdout(data),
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
        clearTimeout(this.idleTimer);
        if (!this.ended) this.idleTimer = setTimeout(() => this.pause(), config.sandboxIdleMs).unref();
    }

    stop(): void {
        clearTimeout(this.idleTimer);
        this.attachment++;
        void this.sandbox.kill().catch(() => undefined);
        this.end(null, "stopped");
    }

    private pause(): void {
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
            })
            .catch(() => {
                this.attachment = attachment;
                this.idle();
            })
            .finally(() => {
                this.pausing = null;
            });
    }

    private async resume(): Promise<void> {
        const { Sandbox } = await sdk();
        try {
            this.sandbox = await Sandbox.connect(this.sandbox.sandboxId, { timeoutMs: unattendedMs() });
            this.lastKeepRunning = Date.now();
            this.paused = false;
            await this.attach();
        } catch (err) {
            // Removed since, or E2B could only keep its disk (it does when pausing fails for long), so the worker is gone.
            throw new WorkerLost(`The paused sandbox can't be used: ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    private onStdout(data: string): void {
        this.stdout += data;
        let end: number;
        while ((end = this.stdout.indexOf("\n")) >= 0) {
            const line = this.stdout.slice(0, end);
            this.stdout = this.stdout.slice(end + 1);
            if (line) this.events.line(line);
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
        this.events.exit(code, signal);
    }
}

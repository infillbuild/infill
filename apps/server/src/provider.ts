// Where a geometry worker runs, as the rest of the server sees it. sandbox.ts and e2b.ts are the providers.

/** What a running worker reports: protocol lines from its stdout, its stderr, and that it ended. */
export type WorkerEvents = {
    line: (line: string) => void;
    stderr: (line: string) => void;
    exit: (code: number | null, signal: string | null) => void;
};

/** A running worker, however it was started. Each project has its own, so no two users ever share one. */
export type WorkerHandle = {
    /** The process to watch for memory, when this side has to (a container or a hosted sandbox enforces its own limit). */
    readonly pid?: number;
    /** Already running with its imports done, so there is no "ready" line to wait for. */
    readonly ready: boolean;
    /** Writes a line to its stdin. Rejects with WorkerLost if the worker turned out to be gone, before it got the line. */
    send: (line: string) => Promise<void>;
    /** Its job is done and no other is running: from here it may stop using resources. */
    idle: () => void;
    /** Throws it away. `exit` follows. */
    stop: () => void;
};

/** Where workers run. Everything else about a worker (the protocol, what it does) is the same in every one. */
export interface SandboxProvider {
    readonly description: string;
    /** Can it run code from people we don't know? */
    readonly isolated: boolean;
    /** Checks it can work, when the server starts, so a problem shows there and not in someone's first build. */
    prepare: () => Promise<void>;
    start: (project: string, events: WorkerEvents) => Promise<WorkerHandle>;
    /** The project is gone: removes whatever of it is left here, including what an earlier run of this server left. */
    forget: (project: string) => Promise<void>;
    close: () => void;
}

/** Takes note of what a project used, and for how long (store.ts, recordUsage). It must not throw. */
export type UsageMeter = (project: string, kind: string, ms: number) => void;

/** The worker was gone before it received a job, so the job can simply go to a new one. */
export class WorkerLost extends Error {}

/** The longest line a worker may send: a result, with about 100 MB of file in base64. */
const MAX_LINE_CHARS = 140 * 1024 * 1024;
/** What this server holds of unfinished lines from all workers, so that together they can't run it out of memory. */
const MAX_HELD_CHARS = 280 * 1024 * 1024;
let heldByAll = 0;

/**
 * A worker's stdout, split into lines. Scripts run in the worker and can write anything to it, so this holds a limited
 * amount: past that it calls `onTooMuch`, and the caller stops the worker.
 */
export class WorkerOutput {
    private parts: string[] = [];
    private held = 0;
    private closed = false;

    constructor(
        private readonly onLine: (line: string) => void,
        private readonly onTooMuch: () => void,
    ) {}

    push(data: string): void {
        let start = 0;
        let end: number;
        while (!this.closed && (end = data.indexOf("\n", start)) >= 0) {
            const line = this.parts.join("") + data.slice(start, end);
            this.release();
            start = end + 1;
            if (line) this.onLine(line);
        }
        if (this.closed || start === data.length) return;
        this.parts.push(start ? data.slice(start) : data);
        this.held += data.length - start;
        heldByAll += data.length - start;
        if (this.held > MAX_LINE_CHARS || heldByAll > MAX_HELD_CHARS) {
            this.close();
            this.onTooMuch();
        }
    }

    /** Lets go of what it holds, and takes no more. */
    close(): void {
        this.closed = true;
        this.release();
    }

    private release(): void {
        heldByAll -= this.held;
        this.held = 0;
        this.parts = [];
    }
}

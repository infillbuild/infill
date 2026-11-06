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
    close: () => void;
}

/** The worker was gone before it received a job, so the job can simply go to a new one. */
export class WorkerLost extends Error {}

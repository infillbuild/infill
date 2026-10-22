import { EventEmitter } from "node:events";
import type { ServerEvent } from "@infill/schemas";

/** In-process event bus. Every workspace change goes through here to reach the browser. */
class EventBus {
    private emitter = new EventEmitter();

    constructor() {
        this.emitter.setMaxListeners(100);
    }

    emit(event: ServerEvent): void {
        this.emitter.emit("event", event);
    }

    subscribe(listener: (event: ServerEvent) => void): () => void {
        this.emitter.on("event", listener);
        return () => this.emitter.off("event", listener);
    }

    activity(projectId: string | null, tool: string, detail: string): void {
        this.emit({ type: "activity", projectId, tool, detail, at: new Date().toISOString() });
    }
}

export const events = new EventBus();

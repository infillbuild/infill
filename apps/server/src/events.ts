import type { ServerEvent } from "@infill/schemas";

type Listener = (event: ServerEvent) => void;

/**
 * In-process event bus. Every workspace change goes through here to reach the browser, addressed to the users who may
 * see it; a browser's socket subscribes as its user.
 */
class EventBus {
    private listeners = new Map<string, Set<Listener>>();

    emit(event: ServerEvent, to: readonly string[]): void {
        for (const userId of new Set(to)) for (const listener of this.listeners.get(userId) ?? []) listener(event);
    }

    subscribe(userId: string, listener: Listener): () => void {
        const set = this.listeners.get(userId) ?? new Set();
        set.add(listener);
        this.listeners.set(userId, set);
        return () => {
            set.delete(listener);
            if (set.size === 0) this.listeners.delete(userId);
        };
    }
}

export const events = new EventBus();
